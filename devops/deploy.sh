#!/usr/bin/env bash
#
# Build here, copy through IAP, migrate, (re)start tackserver, check. Adapted
# from cairn's deploy.sh. Never touches cairnserver.
#
#   ./deploy.sh              build, copy, configure, migrate, restart, check
#   ./deploy.sh --no-build   reuse bin/tackserver-linux-amd64
#   DRY_RUN=1 ./deploy.sh    build and show what would be installed, change nothing remote
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

[ "${1:-}" = "--no-build" ] || ( cd "$ROOT" && make build-for-linux LINUX_ARCH=amd64 )
BIN="$ROOT/bin/tackserver-linux-amd64"
[ -f "$BIN" ] || { echo "no $BIN — run without --no-build" >&2; exit 1; }
SUM="$(shasum -a 256 "$BIN" | cut -d' ' -f1)"
CONFIG_SUM="$(shasum -a 256 "$HERE/tackserver.yaml" | cut -d' ' -f1)"

ID="$(gcloud --project="$PROJECT" compute backend-services describe "${NAME}-be" --global --format='value(id)')"
[ -n "$ID" ] || { echo "${NAME}-be does not exist yet — run ./03-loadbalancer.sh first" >&2; exit 1; }
AUDIENCE="/projects/${PROJECT_NUMBER}/global/backendServices/${ID}"

say "deploying $("$ROOT/bin/tackserver" version 2>/dev/null | cut -d' ' -f2- || echo build) to ${VM} (audience ${AUDIENCE})"
if [ "${DRY_RUN:-}" = 1 ]; then
  echo "  [dry-run] copy $BIN ($SUM) and tackserver.yaml to ${VM}"
  echo "  [dry-run] write /etc/tack/tackserver.env: DATABASE_URL=postgres:///tack?host=/var/run/postgresql, TACK_IAP_AUDIENCE=${AUDIENCE}"
  echo "  [dry-run] validate config as tack, migrate, systemctl enable + restart tackserver, curl :${PORT}/api/health"
  exit 0
fi

gcloud --project="$PROJECT" compute scp "$BIN" "${VM}:/tmp/tackserver.new" --zone="$ZONE" --tunnel-through-iap --quiet
gcloud --project="$PROJECT" compute scp "$HERE/tackserver.yaml" "${VM}:/tmp/tackserver.yaml.new" --zone="$ZONE" --tunnel-through-iap --quiet

# shellcheck disable=SC2087 # expands here on purpose: these are this side's values
ssh_ --command="sudo -n bash -euo pipefail -s" <<REMOTE
  echo "${SUM}  /tmp/tackserver.new" | sha256sum -c - >/dev/null || { echo "binary checksum mismatch"; exit 1; }
  echo "${CONFIG_SUM}  /tmp/tackserver.yaml.new" | sha256sum -c - >/dev/null || { echo "config checksum mismatch"; exit 1; }
  install -o root -g root -m 0755 /tmp/tackserver.new /usr/local/bin/tackserver
  [ -f /etc/tack/tackserver.yaml ] && cp -a /etc/tack/tackserver.yaml /etc/tack/tackserver.yaml.prev
  install -o root -g tack -m 0640 /tmp/tackserver.yaml.new /etc/tack/tackserver.yaml
  rm -f /tmp/tackserver.new /tmp/tackserver.yaml.new
  printf 'DATABASE_URL=postgres:///tack?host=/var/run/postgresql\nTACK_IAP_AUDIENCE=${AUDIENCE}\n' > /etc/tack/tackserver.env.new
  install -o root -g root -m 0600 /etc/tack/tackserver.env.new /etc/tack/tackserver.env && rm -f /etc/tack/tackserver.env.new

  set -a; . /etc/tack/tackserver.env; set +a
  if ! sudo -u tack --preserve-env=DATABASE_URL,TACK_IAP_AUDIENCE /usr/local/bin/tackserver -c /etc/tack/tackserver.yaml config >/dev/null; then
    [ -f /etc/tack/tackserver.yaml.prev ] && mv /etc/tack/tackserver.yaml.prev /etc/tack/tackserver.yaml
    echo "the new config does not load"; exit 1
  fi
  sudo -u tack --preserve-env=DATABASE_URL,TACK_IAP_AUDIENCE /usr/local/bin/tackserver -c /etc/tack/tackserver.yaml migrate
  systemctl enable tackserver >/dev/null 2>&1
  systemctl restart tackserver
  sleep 3
  curl -fsS "http://127.0.0.1:${PORT}/api/health" || { journalctl -u tackserver -n 30 --no-pager; exit 1; }
  echo
  echo "cairn still: \$(systemctl is-active cairnserver)"
REMOTE

say "deployed — load balancer health within ~30s:"
echo "  gcloud compute backend-services get-health ${NAME}-be --global --project=${PROJECT}"
