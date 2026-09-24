#!/usr/bin/env bash
set -euo pipefail
export HOME=/tmp/os-obsidian-link-probe/home
export XDG_CONFIG_HOME=/tmp/os-obsidian-link-probe/config
export XDG_DATA_HOME=/tmp/os-obsidian-link-probe/data
export XDG_CACHE_HOME=/tmp/os-obsidian-link-probe/cache
export XDG_RUNTIME_DIR=/tmp/os-obsidian-link-probe/runtime
exec /nix/store/5p6sffnrasbn2dr6wlqsrfg3qzcqwpkk-xvfb-run-1+g87f6705/bin/xvfb-run -a /nix/store/3pf0za4fyj3x6nf3fgsq9naixzv3d8y5-obsidian-1.13.7/bin/obsidian --user-data-dir=/tmp/os-obsidian-link-probe/profile --remote-debugging-address=127.0.0.1 --remote-debugging-port=19233 --disable-gpu
