#!/bin/bash
# ssh into the throwaway VM as admin with the scratch key; host keys go to a scratch known_hosts.
W=/tmp/os-nix-desktop-tart
exec ssh -i $W/key -o StrictHostKeyChecking=no -o UserKnownHostsFile=$W/known_hosts -o LogLevel=ERROR \
  -o ConnectTimeout=10 -o ServerAliveInterval=15 admin@"$(cat $W/ip)" "$@"
