{ pkgs, self }:
let
  inherit (pkgs) lib;
  inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) server cy;
  domain = "cy.example.test";
  address = "100.64.0.1";
  repository = "/var/lib/restic";
  password = "/run/restic-password";
  settings = {
    enable = true;
    inherit domain;
    tailscaleAddress = address;
    cloudflareTokenFile = "/run/unused";
    resticRepository = repository;
    resticPasswordFile = password;
  };
  # The VM uses an internal CA. Check the real ACME wiring separately without issuing a certificate.
  production =
    (pkgs.nixos {
      imports = [ self.nixosModules.default ];
      system.stateVersion = "26.05";
      services.cy = settings;
    }).config;
  cert = production.security.acme.certs.${domain};
  # The incoming release cannot back up the old schema. Both pending statements must roll back.
  broken = pkgs.runCommand "cy-failing-migration" { passthru.nodejs = server.nodejs; } ''
    mkdir -p "$out"
    ln -s ${server}/node_modules "$out/node_modules"
    cp -rL ${server}/dist "$out/dist"
    chmod -R u+w "$out/dist/migrations"
    cd "$out/dist/migrations"
    mkdir 20990101000000_next 20990102000000_failure
    echo 'CREATE TABLE probe (id int);' > 20990101000000_next/migration.sql
    echo 'SELECT 1 / 0;' > 20990102000000_failure/migration.sql
  '';
  echoHeaders = pkgs.writeText "echo-headers.mjs" ''
    import { createServer } from 'node:http';
    createServer((request, response) => response.end(JSON.stringify(request.headers)))
      .listen(3000, '127.0.0.1');
  '';
in
assert production.services.caddy.virtualHosts.${domain}.useACMEHost == domain;
assert cert.group == production.services.caddy.group;
assert builtins.elem "caddy.service" cert.reloadServices;
assert
  cert.dnsProvider == "cloudflare"
  && cert.credentialFiles.CF_DNS_API_TOKEN_FILE == settings.cloudflareTokenFile;
pkgs.testers.runNixOSTest {
  name = "cy-server";
  nodes.machine = {
    imports = [ self.nixosModules.default ];
    virtualisation.memorySize = 3072;
    virtualisation.diskSize = 4096;
    environment.systemPackages = [ pkgs.restic ];
    services.cy = settings;
    specialisation.broken.configuration.services.cy.package = lib.mkForce broken;

    # No tailnet, public ACME, DNS provider or R2 access in the test network.
    networking.hosts.${address} = [ domain ];
    security.acme.certs = lib.mkForce { };
    # Trust the test CA only in the clients below, not system-wide.
    services.caddy.globalConfig = "skip_install_trust";
    services.caddy.virtualHosts.${domain} = {
      useACMEHost = lib.mkForce null;
      extraConfig = "tls internal";
    };
    systemd.services.cy-fixture = {
      requiredBy = [
        "caddy.service"
        "cy-migrate.service"
      ];
      before = [
        "caddy.service"
        "cy-migrate.service"
      ];
      serviceConfig = {
        Type = "oneshot";
        RemainAfterExit = true;
      };
      path = [ pkgs.iproute2 ];
      script = ''
        ip link add tailscale0 type dummy
        ip address add ${address}/32 dev tailscale0
        ip link set tailscale0 up
        install -d -m 0700 -o cy ${repository}
        umask 077
        echo vm-only > ${password}
        chown cy ${password}
      '';
    };
  };

  testScript = ''
    import json
    from datetime import timedelta
    from shlex import quote

    origin = "https://${domain}"
    ca = "/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt"
    curl = f"curl -sS --cacert {ca}"
    cli = f"NODE_EXTRA_CA_CERTS={ca} ${cy}/bin/cy status --server {origin}"
    as_cy = "runuser -u cy -- env RESTIC_REPOSITORY=${repository} RESTIC_PASSWORD_FILE=/run/restore-password"
    restic = f"{as_cy} restic --no-cache"
    restore = f"{as_cy} CY_POSTGRES_SOCKET=/run/postgresql ${server.nodejs}/bin/node ${server}/dist/backup.mjs restore"
    dump = "runuser -u cy -- pg_dump -w -s --restrict-key=fixture cy"
    deadline = timedelta(seconds=60)

    def healthy():
        machine.wait_for_open_port(3000, timeout=deadline)
        return json.loads(machine.succeed(cli + " --json"))

    def tag(release):
        machine.succeed(f"{restic} tag --set {quote('release:' + release)} --set {quote('schema:' + schema)} latest")

    with subtest("Bootstrap without a repository; Postgres and Node are private"):
        machine.start()
        machine.wait_for_unit("multi-user.target")
        machine.wait_for_unit("cy-migrate.service")
        machine.wait_for_unit("cy-api.service")
        machine.wait_for_unit("caddy.service")
        machine.wait_for_open_port(3000)
        machine.succeed("ss -lnt | grep -F '127.0.0.1:3000'")
        machine.fail("ss -lnt | grep -E ':5432 |:80 '", "psql -w -U cy -d cy -c 'SELECT 1'")
        machine.succeed("install -o cy -m 0400 ${password} /run/restore-password", restic + " init")

    with subtest("Fire each real timer and read its result through Caddy"):
        for kind in ("backup", "weekly", "monthly"):
            timer = f"cy-{kind}.timer"
            machine.wait_for_unit(timer)
            machine.succeed(f"systemctl stop {timer}",
                            f"mkdir -p /run/systemd/system/{timer}.d",
                            f"printf '[Timer]\\nOnActiveSec=1s\\nAccuracySec=1s\\n' > /run/systemd/system/{timer}.d/test.conf",
                            "systemctl daemon-reload", f"systemctl start {timer}")
            machine.wait_until_succeeds(f"{cli} --json | ${pkgs.jq}/bin/jq -e '.backup.latestRun | .kind == \"{kind}\" and .succeeded'", timeout=deadline)
            machine.succeed(f"systemctl stop {timer}", f"rm /run/systemd/system/{timer}.d/test.conf")
        before = healthy()
        schema = before["database"]["schemaVersion"]
        release = before["release"]
        assert before["database"]["available"]
        assert before["clientRelease"] == release == "${cy.version}"
        machine.succeed(cli)

    with subtest("Reject a forged authority and non-API paths; inspect the actual upstream request"):
        browser = "-H 'X-Cy-Request: 1' -H 'Sec-Fetch-Site: same-origin' -H 'Sec-Fetch-Mode: cors' -H 'Sec-Fetch-Dest: empty'"
        for source, code in [(origin, "200"), ("https://other.example.test", "403")]:
            assert machine.succeed(f"{curl} {browser} -H 'Origin: {source}' -o /dev/null -w '%{{http_code}}' {origin}/api/status") == code
        for path, host, code in [("/api/status", "wrong.test", "421"), ("/api/status", "${domain}:8080", "404"), ("/", "${domain}", "404")]:
            assert machine.succeed(f"{curl} -o /dev/null -w '%{{http_code}}' -H 'Host: {host}' {origin}{path}") == code
        machine.succeed("systemctl stop cy-api", "systemctl show cy-api -p Result | grep '^Result=success$'",
                        "systemd-run --unit=echo-headers ${server.nodejs}/bin/node ${echoHeaders}")
        machine.wait_for_open_port(3000)
        forged = ["Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto", "X-Forwarded-Port",
                  "X-Real-IP", "CF-Connecting-IP", "True-Client-IP", "Tailscale-User-Login", "X-Remote-User",
                  "X-Auth-Request-Email", "X-Authenticated-User"]
        headers = " ".join(f"-H '{name}: forged'" for name in forged)
        upstream = json.loads(machine.succeed(f"{curl} -f {headers} -H 'X-Cy-Request: 1' {origin}/api/status"))
        assert "forged" not in str(upstream)
        assert upstream["x-forwarded-host"] == "${domain}"
        assert upstream["x-forwarded-proto"] == "https"
        assert upstream["x-forwarded-for"] == "${address}"
        assert upstream["x-cy-request"] == "1"
        machine.succeed("systemctl stop echo-headers", "systemctl start cy-api")
        assert healthy()["backup"]["latestRun"] == before["backup"]["latestRun"]

    with subtest("A failed deployment made a backup with the previous release and rolled back both migrations"):
        original = machine.succeed(dump)
        snapshots = json.loads(machine.succeed(restic + " snapshots --json"))
        machine.fail("/run/booted-system/specialisation/broken/bin/switch-to-configuration test")
        machine.succeed("systemctl is-failed cy-migrate", "journalctl -u cy-migrate -b | grep -F 'SELECT 1 / 0'")
        machine.fail("systemctl is-active cy-api", "ss -lnt | grep ':3000 '")
        assert machine.succeed(dump) == original
        assert len(json.loads(machine.succeed(restic + " snapshots --json"))) == len(snapshots) + 1
        latest = json.loads(machine.succeed(restic + " snapshots --json --latest 1"))[0]
        assert set(latest["tags"]) == {"release:" + release, "schema:" + schema}
        machine.succeed("/run/booted-system/bin/switch-to-configuration test")
        rolled_back = healthy()
        assert rolled_back["release"] == release
        assert rolled_back["backup"]["latestRun"]["kind"] == "backup"

    with subtest("Refuse a newer backup, then restore the exact pre-migration history into an empty database"):
        machine.succeed("systemctl stop cy-{backup,weekly,monthly}.{timer,service} cy-api cy-migrate",
                        "runuser -u cy -- dropdb cy", "runuser -u cy -- createdb -T template0 cy")
        tag("newer-" + release)
        assert "Release mismatch" in machine.fail(restore + " 2>&1")
        tag(release)
        machine.succeed(restore, "systemctl start cy-api")
        assert healthy()["backup"]["latestRun"] == before["backup"]["latestRun"]

    with subtest("Restored history survives a cold reboot"):
        machine.shutdown()
        machine.start()
        machine.wait_for_unit("multi-user.target")
        assert healthy()["backup"]["latestRun"] == before["backup"]["latestRun"]

    with subtest("A committed schema repairs a stale release marker without needing backup credentials"):
        marker = "/var/lib/cy/server/previous"
        current = machine.succeed(f"readlink {marker}")
        machine.succeed("systemctl stop cy-api cy-migrate", f"ln -sfn ${pkgs.coreutils}/bin/false {marker}",
                        "mv ${password} /run/held-password", "systemctl start cy-api")
        assert healthy()["backup"]["latestRun"] == before["backup"]["latestRun"]
        assert machine.succeed(f"readlink {marker}") == current

    with subtest("Credentials arriving after startup are private to the backup job"):
        pid = machine.succeed("systemctl show cy-api -p MainPID --value").strip()
        machine.succeed("install -o cy -m 0400 /run/held-password ${password}")
        as_api = f"nsenter -t {pid} -m -- runuser -u $(stat -c %U /proc/{pid}) --"
        assert machine.succeed(f"{as_api} id -un").strip() == "cy-api"
        machine.fail(f"{as_api} test -r ${password}", f"{as_api} test -w /var/lib/cy/server")
        permissions = "SELECT has_table_privilege('backup_runs', 'SELECT'), has_table_privilege('backup_runs', 'INSERT')"
        assert machine.succeed(f"{as_api} psql -XwAt -d cy -c {quote(permissions)}").strip() == "t|f"
        machine.succeed("systemctl start cy-backup")
        assert healthy()["backup"]["latestRun"]["kind"] == "backup"
        assert machine.succeed("systemctl show cy-api -p MainPID --value").strip() == pid

    with subtest("A populated database without local release state still requires a successful backup"):
        machine.succeed("systemctl stop cy-api cy-migrate", "mv /var/lib/cy/server /var/lib/cy/saved",
                        "echo wrong > ${password}", "chown cy ${password}")
        machine.fail("systemctl start cy-api", "systemctl is-active cy-api")
        machine.succeed("systemctl is-failed cy-migrate", "journalctl -b -u cy-migrate | grep -F 'restic backup failed'")
        assert machine.succeed(dump) == original
  '';
}
