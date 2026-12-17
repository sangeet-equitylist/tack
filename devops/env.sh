# shellcheck shell=bash
# Every name this deployment uses, in one place. Sourced by the scripts here.
#
# Tack lives beside cairn: same VM, same Postgres (a new database), same
# preview load balancer. Discovered live on 2026-12-17 — cairn runs in
# equitylist-preview, not where cairn's own devops/ scripts say.
#
# These scripts only ever ADD. Every gcloud call is describe-or-create; nothing
# is updated in place or deleted, and there is deliberately no teardown.
# DRY_RUN=1 prints every change instead of making it (describes still run).

export PROJECT="${PROJECT:-equitylist-preview}"
export PROJECT_NUMBER="${PROJECT_NUMBER:-1028028551037}"
export ZONE="${ZONE:-asia-south1-a}"

export VM="${VM:-cairn}"                       # shared with cairn
export VM_IP="${VM_IP:-10.30.0.13}"
export VM_TAG="${VM_TAG:-internal-app}"         # what the firewall rule targets

export NAME="${NAME:-tack}"
export DOMAIN="${DOMAIN:-tack.equitylist.co}"
export PORT="${PORT:-8089}"                     # cairn has 8088

export URLMAP="${URLMAP:-preview-urlmap}"       # shared preview load balancer
export CERT_MAP="${CERT_MAP:-preview-map}"
export LB_IP="${LB_IP:-136.68.135.120}"         # preview-fr

export DNS_PROJECT="${DNS_PROJECT:-angellist-india-production}"
export DNS_ZONE="${DNS_ZONE:-equity-list}"      # equitylist.co

export IAP_GROUP="${IAP_GROUP:-tack@equitylist.co}"   # only this Google group can open the inbox
export LB_RANGES="35.191.0.0/16,130.211.0.0/22" # Google front ends + health checkers

say() { printf '\033[36m%s\033[0m\n' "$*"; }

# run executes a change, or prints it under DRY_RUN=1.
run() {
  if [ "${DRY_RUN:-}" = 1 ]; then
    printf '  [dry-run]'; printf ' %q' "$@"; echo
  else
    "$@"
  fi
}
gcloud_() { run gcloud --project="$PROJECT" "$@"; }
# exists is always real: dry runs need to know what is already there.
exists() { gcloud --project="$PROJECT" "$@" >/dev/null 2>&1; }
ssh_() { gcloud --project="$PROJECT" compute ssh "$VM" --zone="$ZONE" --tunnel-through-iap --quiet "$@"; }
