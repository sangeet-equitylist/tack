#!/usr/bin/env bash
#
# Prepare the cairn VM to also run tackserver. Additions only:
#
#   - a `tack` system user (no shell, no password)
#   - a `tack` Postgres role and database, beside cairn's, plus ONE pg_hba line
#     (backed up first; Postgres is reloaded, never restarted)
#   - ONE nftables rule admitting the load balancer to :8089
#     (backed up first; checked with `nft -c` before it is applied atomically)
#   - /etc/tack/ and the tackserver systemd unit (enabled by deploy.sh)
#
# Cairn's user, config, unit and database are not touched. Re-running is safe:
# every step checks before it acts.
#
#   ./02-host.sh            apply
#   DRY_RUN=1 ./02-host.sh  print the remote script and the current state only
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

UNIT_B64="$(base64 < "$HERE/systemd/tackserver.service" | tr -d '\n')"

# The remote script. ${PORT}, ${LB_RANGES} and ${UNIT_B64} expand here; \$ stays remote.
REMOTE=$(cat <<SCRIPT
set -euo pipefail
echo "== tack user"
if id tack >/dev/null 2>&1; then echo "  ✓ exists"; else
  useradd --system --home-dir /var/lib/tack --shell /usr/sbin/nologin tack && echo "  + created"; fi

echo "== postgres role and database"
sudo -u postgres psql -tAc "select 1 from pg_roles where rolname='tack'" | grep -q 1 \
  && echo "  ✓ role exists" || { sudo -u postgres createuser tack && echo "  + role"; }
sudo -u postgres psql -tAc "select 1 from pg_database where datname='tack'" | grep -q 1 \
  && echo "  ✓ database exists" || { sudo -u postgres createdb --owner=tack tack && echo "  + database"; }

echo "== pg_hba: peer auth for tack"
HBA="\$(sudo -u postgres psql -tAc 'show hba_file')"
if grep -qE '^local[[:space:]]+tack[[:space:]]+tack[[:space:]]+peer' "\$HBA"; then echo "  ✓ line present"; else
  cp -a "\$HBA" "\$HBA.pre-tack"
  echo 'local   tack      tack               peer' >> "\$HBA"
  systemctl reload postgresql
  echo "  + appended to \$HBA (backup \$HBA.pre-tack), postgres reloaded"
fi

echo "== nftables: load balancer → :${PORT}"
NFT=/etc/nftables.conf
if grep -q 'tcp dport ${PORT} accept' "\$NFT"; then echo "  ✓ rule present"; else
  grep -q 'tcp dport 8088 accept' "\$NFT" || { echo "  ✗ cairn's 8088 rule not found in \$NFT — stopping"; exit 1; }
  sed '/tcp dport 8088 accept/a\    ip saddr { ${LB_RANGES//,/, } } tcp dport ${PORT} accept' "\$NFT" > /tmp/nftables.tack
  nft -c -f /tmp/nftables.tack
  cp -a "\$NFT" "\$NFT.pre-tack"
  install -m 0644 /tmp/nftables.tack "\$NFT"
  nft -f "\$NFT"
  echo "  + rule added (backup \$NFT.pre-tack)"
fi
nft list ruleset | grep -q 'tcp dport 22 accept' && nft list ruleset | grep -q 'tcp dport 8088 accept' \
  && echo "  ✓ cairn's 22 and 8088 rules still in place" || { echo "  ✗ cairn rules missing!"; exit 1; }

echo "== /etc/tack and the unit"
install -d -m 0755 -o root -g root /etc/tack
echo "${UNIT_B64}" | base64 -d > /tmp/tackserver.service
if [ -f /etc/systemd/system/tackserver.service ] && cmp -s /tmp/tackserver.service /etc/systemd/system/tackserver.service; then
  echo "  ✓ unit unchanged"
else
  install -m 0644 /tmp/tackserver.service /etc/systemd/system/tackserver.service
  systemctl daemon-reload
  echo "  + unit installed (not started; deploy.sh starts it)"
fi
echo "== cairn still running: \$(systemctl is-active cairnserver)"
SCRIPT
)

if [ "${DRY_RUN:-}" = 1 ]; then
  say "current state on $VM (read-only)"
  ssh_ --command="sudo -n bash -c 'id tack 2>&1; sudo -u postgres psql -tAc \"select datname from pg_database\"; cat \"\$(sudo -u postgres psql -tAc \"show hba_file\")\" | grep -v \"^#\" | grep -v \"^\$\"; grep -n \"dport\" /etc/nftables.conf; ls -la /etc/tack /etc/systemd/system/tackserver.service 2>&1; true'" < /dev/null || true
  say "remote script that ./02-host.sh would run as root on $VM"
  echo "$REMOTE"
  exit 0
fi

say "preparing $VM for tackserver"
ssh_ --command="sudo -n bash -s" <<<"$REMOTE"
say "done — next: ./03-loadbalancer.sh"
