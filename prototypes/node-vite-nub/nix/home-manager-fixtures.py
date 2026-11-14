# Issue #35 probe: inspects the rendered fixture generations (see home-manager-fixtures.nix) and
# runs the packaged `os` on their generated settings. Prints one PASS line per check.
import json
import os
import plistlib
import re
import shlex
import subprocess
from pathlib import Path

env = os.environ
pkg, platform, home, token_file = env['os'], env['platform'], env['homeDir'], env['tokenFile']
generations = {name: Path(path) for name, path in json.loads(env['generations']).items()}


def check(ok, message):
    if not ok:
        raise SystemExit(f'FAIL {message}')
    print(f'PASS {message}')


def settings_of(gen):
    link = gen / 'home-files/.config/os/sync.json'
    return (link.resolve(), json.loads(link.read_text())) if link.exists() else (None, None)


def unit_of(gen):
    file = gen / 'home-files/.config/systemd/user/os-sync.service'
    if not file.exists():
        return None, None
    text = file.read_text()
    fields, section = {}, None
    for line in text.splitlines():
        if line.startswith('['):
            section = line.strip('[]')
        elif '=' in line:
            key, value = line.split('=', 1)
            fields[f'{section}.{key}'] = value
    return text, fields


def plist_of(gen, label):
    file = gen / 'LaunchAgents' / f'{label}.plist'
    return plistlib.loads(file.read_bytes()) if file.exists() else None


def core(settings_file):
    # The packaged CLI loads and validates the generated file; no token or state exists in the sandbox.
    result = subprocess.run([f'{pkg}/bin/os', 'sync', 'run', '--config', str(settings_file)],
                            capture_output=True, text=True, env={'HOME': env['TMPDIR'], 'PATH': ''}, timeout=60)
    return result.returncode, result.stderr.strip()


for name, gen in generations.items():
    check((gen / 'home-path/bin/os').resolve() == Path(pkg, 'bin/os').resolve(), f'{name}: home-path/bin/os is the selected package')
    skill_links = [p for p in (gen / 'home-files').rglob('*') if 'skill' in p.name.lower()]
    check(not skill_links, f'{name}: no skill is linked into any agent configuration')

cli_settings, _ = settings_of(generations['cli-only'])
check(cli_settings is None, 'cli-only: no settings file')
for name in ['cli-only', 'sync-disabled']:
    if platform == 'linux':
        check(unit_of(generations[name])[0] is None, f'{name}: no systemd user unit')
    else:
        check(plist_of(generations[name], 'dev.os.sync') is None, f'{name}: no LaunchAgent')

settings_file, settings = settings_of(generations['sync-enabled'])
check(settings == {
    'format': 'os-sync-settings/provisional-1',
    'root': f'{home}/Atlas',
    'state': f'{home}/.local/state/os/sync',
    'hub': {'url': 'http://127.0.0.1:8787', 'tokenFile': token_file},
    'service': {'systemdUnit': 'os-sync.service', 'launchdLabel': 'dev.os.sync',
                'launchdPlist': f'{home}/Library/LaunchAgents/dev.os.sync.plist'},
}, f'sync-enabled settings: common values, host hub.url, secret as a path string: {json.dumps(settings)}')
check(settings_of(generations['sync-disabled'])[1]['hub']['url'] == 'http://hub.invalid:8787',
      'sync-disabled keeps the common hub.url default')
run = [f'{pkg}/bin/os', 'sync', 'run', '--config', str(settings_file)]

if platform == 'linux':
    text, unit = unit_of(generations['sync-enabled'])
    print(text)
    expected = {
        'Service.ExecStart': shlex.join(run),
        'Service.Restart': 'on-failure',
        'Service.RestartSec': '5',
        'Service.SuccessExitStatus': '130',
        'Service.RestartPreventExitStatus': '78',
        'Service.KillMode': 'mixed',
        'Service.TimeoutStopSec': '10',
        'Service.UMask': '0077',
        'Unit.StartLimitIntervalSec': '300',
        'Unit.StartLimitBurst': '5',
        'Install.WantedBy': 'default.target',
    }
    for key, value in expected.items():
        check(unit.get(key) == value, f'unit {key}={value}')
    check('network' not in text and 'Environment' not in text, 'unit has no network ordering and no environment')
    wants = generations['sync-enabled'] / 'home-files/.config/systemd/user/default.target.wants/os-sync.service'
    check(wants.exists(), 'unit is wanted by default.target')
else:
    agent = plist_of(generations['sync-enabled'], 'dev.os.sync')
    print(json.dumps(agent, indent=2))
    check(agent['ProgramArguments'] == ['/bin/sh', '-c', f'/bin/wait4path /nix/store && exec {shlex.join(run)}'],
          'agent runs the same package\'s os sync run with the generated settings')
    log = f'{home}/Library/Logs/os/sync.log'
    for key, value in {'Label': 'dev.os.sync', 'RunAtLoad': True, 'KeepAlive': True,
                       'LimitLoadToSessionType': 'Aqua', 'ProcessType': 'Background', 'ThrottleInterval': 10,
                       'ExitTimeOut': 10, 'Umask': 0o077, 'StandardOutPath': log, 'StandardErrorPath': log}.items():
        check(agent.get(key) == value, f'agent {key}={value!r}')
    check('EnvironmentVariables' not in agent, 'agent has no environment')
    retention = plist_of(generations['sync-enabled'], 'dev.os.sync.log-retention')
    print(json.dumps(retention, indent=2))
    args = shlex.split(retention['ProgramArguments'][2].split(' && exec ', 1)[1])
    check(args[1:] == [f'{home}/Library/Logs/os', log, '1048576'] and args[0].startswith('/nix/store/'),
          'retention agent runs the store script on sync.log with the 1 MiB limit')
    check(retention['StartInterval'] == 600 and retention['LimitLoadToSessionType'] == 'Aqua',
          'retention agent every 600 s in the gui session')
    activate = (generations['sync-enabled'] / 'activate').read_text()
    check(re.search(r"mkdir -p '?/Users/alice/Library/Logs/os", activate) is not None, 'activation creates the log directory')

status, stderr = core(settings_file)
# 78: the CLI's refusal exit status (SYNC_REFUSAL_EXIT), which the unit's RestartPreventExitStatus names.
check(status == 78 and re.search(r'secret file .* is missing|replica state directory .* is missing', stderr) is not None,
      f'os accepts the generated settings and stops at the absent runtime secret/state: {stderr}')
status, stderr = core(settings_of(generations['unknown-key'])[0])
check(status == 78 and 'excess property' in stderr, f'os, not Nix, refuses an unknown key: {stderr.splitlines()[0]}')
