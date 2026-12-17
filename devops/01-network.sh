#!/usr/bin/env bash
#
# One firewall rule: Google's load-balancer ranges to tackserver's port on the
# internal-app VMs. The existing internal-apps-allow-lb (80, 8088) is left
# exactly as it is; this adds a sibling rather than editing a shared rule.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

say "firewall: load balancer → :$PORT on tag $VM_TAG"
if exists compute firewall-rules describe "${NAME}-allow-lb"; then
  echo "  ✓ ${NAME}-allow-lb already exists"
else
  gcloud_ compute firewall-rules create "${NAME}-allow-lb" \
    --network=preview-vpc --direction=INGRESS --action=ALLOW \
    --rules="tcp:${PORT}" --source-ranges="$LB_RANGES" \
    --target-tags="$VM_TAG" --priority=900 \
    --description="Google front ends and health checkers to tackserver (Tack, beside cairn)"
fi
say "done"
