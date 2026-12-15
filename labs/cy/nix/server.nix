{ self }:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  inherit (lib) mkOption types;
  cfg = config.services.cy;
  server = cfg.package;
  node = "${server.nodejs}/bin/node";
  postgres = config.services.postgresql.package;
  interface = config.services.tailscale.interfaceName;
  port = "3000";
  environment = {
    CY_POSTGRES_SOCKET = "/run/postgresql";
    CY_STATE_DIR = "/var/lib/cy/server";
  };
  schedules = {
    backup = "*-*-* 00,06,12,18:00:00 UTC";
    weekly = "Sun *-*-* 02:00:00 UTC";
    monthly = "*-*-01 04:00:00 UTC";
  };
  backup = pkgs.writeShellScript "cy-backup" ''
    exec ${node} ${server}/dist/backup.mjs "$@"
  '';
  job = {
    path = [
      postgres
      pkgs.restic
      pkgs.util-linux
    ];
    environment = environment // {
      RESTIC_REPOSITORY = cfg.resticRepository;
    };
    serviceConfig = {
      Type = "oneshot";
      User = "cy";
      StateDirectory = "cy/server";
      StateDirectoryMode = "0700";
      PrivateTmp = true;
      UMask = "0077";
      LoadCredential = [
        "password:${cfg.resticPasswordFile}"
      ]
      ++ lib.optional (cfg.awsCredentialsFile != null) "aws:${cfg.awsCredentialsFile}";
      Environment = [
        "RESTIC_PASSWORD_FILE=%d/password"
      ]
      ++ lib.optional (cfg.awsCredentialsFile != null) "AWS_SHARED_CREDENTIALS_FILE=%d/aws";
    };
  };
in
{
  options.services.cy = {
    enable = lib.mkEnableOption "the Cy server";
    package = mkOption {
      type = types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.server;
      description = "Cy server release, including its Node runtime and migration history.";
    };
    domain = mkOption {
      type = types.strMatching "[a-z0-9-]+(\\.[a-z0-9-]+)+";
      description = "DNS name of the private HTTPS origin.";
    };
    tailscaleAddress = mkOption {
      type = types.strMatching "100\\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\\.[0-9]{1,3}\\.[0-9]{1,3}";
      description = "This machine's Tailscale IPv4 address.";
    };
    cloudflareTokenFile = mkOption {
      type = types.externalPath;
      description = "Runtime path to the Cloudflare DNS API token for ACME.";
    };
    resticRepository = mkOption {
      type = types.strMatching "(s3:|/).+";
      description = "Initialized restic repository (s3: URL or absolute local path).";
    };
    resticPasswordFile = mkOption {
      type = types.externalPath;
      description = "Runtime path to the restic password.";
    };
    awsCredentialsFile = mkOption {
      type = types.nullOr types.externalPath;
      default = null;
      description = "Runtime path to the AWS-format R2 backup credentials (default profile).";
    };
  };

  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion = lib.hasPrefix "s3:" cfg.resticRepository -> cfg.awsCredentialsFile != null;
        message = "services.cy.awsCredentialsFile is required for S3 repositories.";
      }
    ];

    users.groups.cy = { };
    users.users.cy = {
      isSystemUser = true;
      group = "cy";
    };
    services.postgresql = {
      enable = true;
      package = pkgs.postgresql_18;
      dataDir = "/var/lib/cy/postgresql/${postgres.psqlSchema}";
      settings.listen_addresses = lib.mkForce "";
      authentication = "local all cy peer";
      ensureDatabases = [ "cy" ];
      ensureUsers = [
        {
          name = "cy";
          ensureDBOwnership = true;
          ensureClauses.createdb = true;
        }
      ];
    };
    systemd.services = {
      postgresql.serviceConfig = {
        StateDirectory = "cy/postgresql/${postgres.psqlSchema}";
        StateDirectoryMode = "0700";
      };

      cy-migrate = lib.mkMerge [
        job
        {
          requires = [ "postgresql.target" ];
          after = [
            "postgresql.target"
            "network-online.target"
          ];
          wants = [ "network-online.target" ];
          serviceConfig = {
            RemainAfterExit = true;
            # A matching database can boot without credentials. Reject these empty defaults before backup.
            SetCredential = [ "password:" ] ++ lib.optional (cfg.awsCredentialsFile != null) "aws:";
          };
          script = ''
            set -euo pipefail
            cd "$CY_STATE_DIR"
            exec 9>jobs.lock
            flock 9
            # A crash can leave the marker behind the committed SQL. Trust the journal, not the link.
            if [[ ! -L previous ]] || ! ${node} ${server}/dist/migrate.mjs --check; then
              export PGHOST="$CY_POSTGRES_SOCKET"
              objects=$(pg_dump -w -Fc --schema-only cy | pg_restore --list)
              blobs=$(psql -XwAt -v ON_ERROR_STOP=1 cy -c 'SELECT 1 FROM pg_largeobject_metadata LIMIT 1')
              if [[ "$objects" =~ (^|$'\n')[0-9]+\; || -n "$blobs" ]]; then
                if [[ ! -s "$RESTIC_PASSWORD_FILE" || ( -n ''${AWS_SHARED_CREDENTIALS_FILE:-} && ! -s "$AWS_SHARED_CREDENTIALS_FILE" ) ]]; then
                  echo 'Backup credentials required before migration' >&2
                  exit 1
                fi
                if [[ -L previous ]]; then
                  ./previous backup
                else
                  ${backup} backup
                fi
              fi
              ${node} ${server}/dist/migrate.mjs
            fi
            # Publish the matching backup executable only after the transaction commits.
            ln -sfn ${backup} next
            mv -Tf next previous
          '';
        }
      ];

      cy-api = {
        wantedBy = [ "multi-user.target" ];
        requires = [ "cy-migrate.service" ];
        after = [ "cy-migrate.service" ];
        environment = environment // {
          PORT = port;
          CY_ORIGIN = "https://${cfg.domain}";
        };
        serviceConfig = {
          User = "cy";
          ExecStart = "${node} ${server}/dist/main.mjs";
          SuccessExitStatus = "130";
          Restart = "on-failure";
          RestartSec = "5s";
        };
      };

      caddy = {
        after = [
          "tailscaled.service"
          "tailscaled-autoconnect.service"
        ];
        preStart = ''
          until ${pkgs.iproute2}/bin/ip -4 -o address show dev ${lib.escapeShellArg interface} | grep -Fq ' ${cfg.tailscaleAddress}/'; do
            sleep 1
          done
        '';
      };
    }
    // lib.mapAttrs' (
      kind: _:
      lib.nameValuePair "cy-${kind}" (
        lib.mkMerge [
          job
          {
            after = [ "cy-migrate.service" ];
            unitConfig.Requisite = "cy-migrate.service";
            serviceConfig.ExecStart = "${pkgs.util-linux}/bin/flock ${environment.CY_STATE_DIR}/jobs.lock ${backup} ${kind}";
          }
        ]
      )
    ) schedules;
    systemd.timers = lib.mapAttrs' (
      kind: calendar:
      lib.nameValuePair "cy-${kind}" {
        wantedBy = [ "timers.target" ];
        timerConfig = {
          OnCalendar = calendar;
          Persistent = true;
        };
      }
    ) schedules;

    security.acme.certs.${cfg.domain} = {
      dnsProvider = "cloudflare";
      credentialFiles.CF_DNS_API_TOKEN_FILE = cfg.cloudflareTokenFile;
    };
    networking.firewall.interfaces.${interface}.allowedTCPPorts = [ 443 ];
    services.caddy = {
      enable = true;
      globalConfig = ''
        auto_https disable_redirects
        servers {
          strict_sni_host on
        }
      '';
      virtualHosts.${cfg.domain} = {
        useACMEHost = cfg.domain;
        listenAddresses = [ cfg.tailscaleAddress ];
        extraConfig = ''
          @api {
            path /api/*
            header Host ${cfg.domain}
            header Host ${cfg.domain}:443
          }
          handle @api {
            request_header -Forwarded
            request_header -X-Forwarded-*
            request_header -X-Real-IP
            request_header -CF-Connecting-IP
            request_header -True-Client-IP
            request_header -X-Remote-*
            request_header -X-Auth-Request-*
            request_header -X-Authenticated-*
            request_header -Tailscale-*
            reverse_proxy 127.0.0.1:${port}
          }
          handle {
            respond "not found" 404
          }
        '';
      };
    };
  };
}
