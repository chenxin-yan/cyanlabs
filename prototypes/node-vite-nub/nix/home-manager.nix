# Issue #35 probe: homeManagerModules.default. Installs the selected package, generates the
# non-secret settings file and, when Sync is enabled, supervises `os sync run` with the native user
# manager (systemd user service on Linux, gui-domain LaunchAgent on macOS). It never touches
# lingering or global Home Manager settings.
{ self }:
{ config, lib, pkgs, ... }:
let
  cfg = config.programs.os;
  inherit (pkgs.stdenv.hostPlatform) isDarwin isLinux system;
  home = config.home.homeDirectory;
  unit = "os-sync";
  label = "dev.os.sync";
  logDir = "${home}/Library/Logs/os";
  log = "${logDir}/sync.log";

  # Secret values stay in user-provisioned files referenced by absolute path strings. A Nix path
  # would be copied into the store by toJSON, and an interpolated one already was; refuse both
  # before generating anything.
  leaves = value:
    if builtins.isAttrs value then lib.concatMap leaves (builtins.attrValues value)
    else if builtins.isList value then lib.concatMap leaves value
    else [ value ];
  storeReferences = builtins.filter
    (value: builtins.isPath value || (builtins.isString value && builtins.hasContext value))
    (leaves cfg.settings);
  # No Nix copy of the settings schema: `os` validates this file (provisional format) when it loads it.
  settingsFile =
    if storeReferences != [ ] then
      throw "programs.os.settings must not hold Nix paths or store references (secret files are referenced by absolute path strings, never copied): ${toString (map (value: if builtins.isPath value then "<path>" else value) storeReferences)}"
    else
      pkgs.writeText "os-sync-settings.json" (builtins.toJSON (lib.recursiveUpdate {
        format = "os-sync-settings/provisional-1";
        service = {
          systemdUnit = "${unit}.service";
          launchdLabel = label;
          launchdPlist = "${home}/Library/LaunchAgents/${label}.plist";
        };
      } cfg.settings));
  run = [ (lib.getExe' cfg.package "os") "sync" "run" "--config" "${settingsFile}" ];

  # macOS log retention (owner-accepted), copytruncate: launchd keeps its own descriptor on sync.log,
  # so the file is copied to sync.log.1 and truncated in place. Lines written between the copy and
  # the truncate are lost. Rejected: newsyslog (renames, so a running agent keeps writing to the
  # rotated file) and unified logging (not user-private files).
  logRetention = pkgs.writeShellScript "os-sync-log-retention" ''
    set -eu
    export PATH=${lib.makeBinPath [ pkgs.coreutils ]}
    umask 077
    mkdir -p "$1" && chmod 700 "$1"
    [ -f "$2" ] || exit 0
    chmod 600 "$2"
    if [ "$(wc -c <"$2")" -gt "$3" ]; then
      cp "$2" "$2.1"
      : >"$2"
    fi
  '';
in
{
  options.programs.os = {
    enable = lib.mkEnableOption "the os CLI and its generated skills (skills are not linked into any agent)";
    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${system}.os;
      defaultText = lib.literalExpression "self.packages.\${system}.os";
      description = "The OS release to install. The Sync service runs this same package.";
    };
    settings = lib.mkOption {
      type = (pkgs.formats.json { }).type;
      default = { };
      description = ''
        Non-secret settings written to {file}`$XDG_CONFIG_HOME/os/sync.json` (provisional format,
        validated by `os`, not here). Put common values in a shared module and per-host values in
        the host's configuration. Secret files are absolute path strings, e.g. `hub.tokenFile`.
      '';
    };
    sync = {
      enable = lib.mkEnableOption "the supervised Sync replica (`os sync run`)";
      macosLog = {
        maxBytes = lib.mkOption {
          type = lib.types.ints.positive;
          default = 1048576;
          description = "Size above which the retention agent copies sync.log to sync.log.1 and truncates it.";
        };
        checkInterval = lib.mkOption {
          type = lib.types.ints.positive;
          default = 600;
          description = "Seconds between retention checks of sync.log.";
        };
      };
    };
  };

  config = lib.mkIf cfg.enable (lib.mkMerge [
    {
      home.packages = [ cfg.package ];
      xdg.configFile."os/sync.json" = lib.mkIf (cfg.settings != { }) { source = settingsFile; };
    }

    (lib.mkIf (cfg.sync.enable && isLinux) {
      systemd.user.services.${unit} = {
        # No network-online ordering: Sync keeps local bookkeeping offline and reconnects itself.
        Unit = {
          Description = "OS Sync replica (os sync run)";
          StartLimitIntervalSec = 300;
          StartLimitBurst = 5;
        };
        Service = {
          ExecStart = lib.escapeShellArgs run;
          Restart = "on-failure";
          RestartSec = 5;
          # `sync run` exits 130 after SIGTERM.
          SuccessExitStatus = 130;
          # 78: an actionable refusal (settings, enrollment, lost or newer state, root identity,
          # duplicate writer); restarting cannot fix it. launchd has no equivalent and retries every 10 s.
          RestartPreventExitStatus = 78;
          # SIGTERM to the main process only (it finishes its synchronous tick, like launchd's stop);
          # SIGKILL to the whole group at the deadline.
          KillMode = "mixed";
          TimeoutStopSec = 10;
          UMask = "0077";
        };
        Install.WantedBy = [ "default.target" ];
      };
    })

    (lib.mkIf (cfg.sync.enable && isDarwin) {
      # launchd opens the log files but does not create their directory.
      home.activation.osSyncLogDir = lib.hm.dag.entryBefore [ "setupLaunchAgents" ] ''
        run mkdir -p ${lib.escapeShellArg logDir}
        run chmod 700 ${lib.escapeShellArg logDir}
      '';
      launchd.agents.${unit} = {
        enable = true;
        config = {
          Label = label;
          ProgramArguments = run;
          RunAtLoad = true;
          KeepAlive = true;
          LimitLoadToSessionType = "Aqua";
          ProcessType = "Background";
          ThrottleInterval = 10;
          ExitTimeOut = 10;
          Umask = 63; # 0077
          StandardOutPath = log;
          StandardErrorPath = log;
        };
      };
      launchd.agents."${unit}-log-retention" = {
        enable = true;
        config = {
          Label = "${label}.log-retention";
          ProgramArguments = [ "${logRetention}" logDir log (toString cfg.sync.macosLog.maxBytes) ];
          RunAtLoad = true;
          StartInterval = cfg.sync.macosLog.checkInterval;
          LimitLoadToSessionType = "Aqua";
          ProcessType = "Background";
          Umask = 63;
        };
      };
    })
  ]);
}
