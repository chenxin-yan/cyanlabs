#!/usr/bin/env bash
set -euo pipefail
umask 077

die() { echo "$*" >&2; exit 1; }
[[ $# == 2 && $2 =~ ^cy-durability\.[a-zA-Z0-9]{8}$ ]] || die 'Usage: witness.sh record|verify TRIAL_BASENAME'
log=$2.acks
case $1 in
  record)
    [[ ! -e $log && ! -L $log ]] || die "Refusing to reuse $log"
    set -C
    exec 3> "$log"
    sync "$log" .
    ;;
  verify)
    [[ -s $log && -f $log ]] || die "Missing or empty $log"
    exec 3<&0 < "$log"
    ;;
  *) die 'Expected record or verify' ;;
esac

n=0
while IFS= read -r ack; do
  ((++n))
  [[ $ack == "$2:$n" ]] || die "Invalid acknowledgement at line $n"
  if [[ $1 == record ]]; then
    printf '%s\n' "$ack" >&3
    sync -d "$log"
    # At the cut the return pipe may close after the final ID is already durable.
    trap 'closed=1' PIPE
    if ! printf '%s\n' "$ack" 2>/dev/null; then
      [[ ${closed:-} == 1 ]] || die 'Failed to send receipt'
      if IFS= read -r ack || [[ -n $ack ]]; then die 'Unexpected input after disconnect'; fi
      break
    fi
    trap - PIPE
    if ((n % 100 == 0)); then echo "Durable: $ack" >&2; fi
  else
    IFS= read -r row <&3 && [[ $row == "$ack" ]] || die "Missing acknowledged commit: $ack"
  fi
done
((n > 0)) || die 'No complete acknowledgements'
if [[ $1 == record ]]; then
  # A broken connection can leave a fragment, not a complete acknowledgement.
  [[ $2:$((n+1)) == "$ack"* ]] || die 'Unexpected trailing output'
  echo "Recorded $n in $log" >&2
else
  [[ -z $ack ]] || die 'Truncated witness log'
  extra=0
  if IFS= read -r row <&3; then
    [[ $row == "$2:$((n+1))" ]] || die 'Unexpected recovered ID after the witnessed prefix'
    extra=1
    if IFS= read -r row <&3; then die 'More than one unwitnessed commit'; fi
  fi
  [[ -z $row ]] || die 'Truncated recovered row'
  echo "Matched $n acknowledgements; extra recovered rows: $extra"
fi
