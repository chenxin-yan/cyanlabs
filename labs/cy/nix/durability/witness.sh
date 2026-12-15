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
    if ((n % 100 == 0)); then echo "Durable: $ack"; fi
  else
    IFS= read -r row <&3 && [[ $row == "$ack" ]] || die "Missing acknowledged commit: $ack"
  fi
done
((n > 0)) || die 'No complete acknowledgements'
if [[ $1 == record ]]; then
  # A broken connection can leave a fragment, not a complete acknowledgement.
  [[ $2:$((n+1)) == "$ack"* ]] || die 'Unexpected trailing output'
  echo "Recorded $n in $log"
else
  [[ -z $ack ]] || die 'Truncated witness log'
  echo "Matched $n acknowledgements; extra recovered rows: $(wc -l <&3)"
fi
