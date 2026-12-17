#!/usr/bin/env bash
#
# Attach Tack to the preview load balancer, the way cairn is attached:
#
#   tack-neg ──┬── tack-be         IAP ON   default for tack.equitylist.co (inbox, /, everything)
#              └── tack-public-be  IAP OFF  /api/* and /overlay.js only (cross-origin calls
#                                           from app pages; IAP would break their preflight)
#
# Additions only. Every resource is describe-or-create. The one shared resource
# that changes, preview-urlmap, gets a NEW host + path matcher via
# add-path-matcher; it is exported before and after, and the diff is printed so
# you can see nothing else moved. DNS records are created only when absent.
#
#   ./03-loadbalancer.sh            apply
#   DRY_RUN=1 ./03-loadbalancer.sh  print every change instead
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say "network endpoint group ${NAME}-neg → ${VM_IP}:${PORT}"
exists compute network-endpoint-groups describe "${NAME}-neg" --zone="$ZONE" && echo "  ✓ exists" || \
  gcloud_ compute network-endpoint-groups create "${NAME}-neg" --zone="$ZONE" \
    --network=preview-vpc --subnet="$(gcloud --project="$PROJECT" compute instances describe "$VM" --zone="$ZONE" --format='value(networkInterfaces[0].subnetwork.basename())')" \
    --network-endpoint-type=gce-vm-ip-port --default-port="$PORT"
if gcloud --project="$PROJECT" compute network-endpoint-groups list-network-endpoints "${NAME}-neg" --zone="$ZONE" \
     --format='value(networkEndpoint.port)' 2>/dev/null | grep -qx "$PORT"; then
  echo "  ✓ endpoint present"
else
  gcloud_ compute network-endpoint-groups update "${NAME}-neg" --zone="$ZONE" \
    --add-endpoint="instance=${VM},ip=${VM_IP},port=${PORT}"
fi

say "health check ${NAME}-hc (HTTP ${PORT} /api/health, as cairn-hc)"
exists compute health-checks describe "${NAME}-hc" && echo "  ✓ exists" || \
  gcloud_ compute health-checks create http "${NAME}-hc" --port="$PORT" --request-path=/api/health \
    --check-interval=10s --timeout=5s --healthy-threshold=2 --unhealthy-threshold=3

backend() { # name iap description
  say "backend service $1 (IAP $2)"
  if exists compute backend-services describe "$1" --global; then echo "  ✓ exists"; else
    gcloud_ compute backend-services create "$1" --global --load-balancing-scheme=EXTERNAL \
      --protocol=HTTP --port-name=http --health-checks="${NAME}-hc" --timeout=30s \
      --enable-logging --logging-sample-rate=1.0 --iap="$2" --description="$3"
  fi
  if gcloud --project="$PROJECT" compute backend-services describe "$1" --global \
       --format='value(backends[].group)' 2>/dev/null | grep -q "${NAME}-neg"; then
    echo "  ✓ ${NAME}-neg attached"
  else
    gcloud_ compute backend-services add-backend "$1" --global \
      --network-endpoint-group="${NAME}-neg" --network-endpoint-group-zone="$ZONE" \
      --balancing-mode=RATE --max-rate-per-endpoint=100000
  fi
}
backend "${NAME}-be" enabled "Tack inbox and everything not public; IAP for group:tack@equitylist.co"
backend "${NAME}-public-be" disabled "Tack public paths only: /api/* and /overlay.js (project key + origin allowlist)"

say "IAP access on ${NAME}-be: group:${IAP_GROUP} only"
if gcloud --project="$PROJECT" iap web get-iam-policy --resource-type=backend-services --service="${NAME}-be" \
     --format=json 2>/dev/null | grep -q "\"group:${IAP_GROUP}\""; then
  echo "  ✓ binding present"
else
  gcloud_ iap web add-iam-policy-binding --resource-type=backend-services --service="${NAME}-be" \
    --member="group:${IAP_GROUP}" --role=roles/iap.httpsResourceAccessor --condition=None
fi

say "certificate for ${DOMAIN} in ${CERT_MAP} (DNS-authorized, like cert-cairn)"
exists certificate-manager dns-authorizations describe "auth-${NAME}" && echo "  ✓ auth-${NAME} exists" || \
  gcloud_ certificate-manager dns-authorizations create "auth-${NAME}" --domain="$DOMAIN"
exists certificate-manager certificates describe "cert-${NAME}" && echo "  ✓ cert-${NAME} exists" || \
  gcloud_ certificate-manager certificates create "cert-${NAME}" --domains="$DOMAIN" --dns-authorizations="auth-${NAME}"
exists certificate-manager maps entries describe "entry-${NAME}" --map="$CERT_MAP" && echo "  ✓ entry-${NAME} exists" || \
  gcloud_ certificate-manager maps entries create "entry-${NAME}" --map="$CERT_MAP" \
    --certificates="cert-${NAME}" --hostname="$DOMAIN"

say "url map ${URLMAP}: add host ${DOMAIN} → matcher ${NAME} (nothing else changes)"
if gcloud --project="$PROJECT" compute url-maps describe "$URLMAP" --format='value(hostRules[].hosts)' \
     | tr ';,' '\n\n' | grep -qx "$DOMAIN"; then
  echo "  ✓ ${DOMAIN} already routed"
else
  STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  BEFORE="$HERE/backups/${URLMAP}-${STAMP}-before.yaml"
  if [ "${DRY_RUN:-}" != 1 ]; then
    gcloud --project="$PROJECT" compute url-maps describe "$URLMAP" --format=yaml > "$BEFORE"
    echo "  backup: $BEFORE"
  fi
  gcloud_ compute url-maps add-path-matcher "$URLMAP" --path-matcher-name="$NAME" \
    --new-hosts="$DOMAIN" --default-service="${NAME}-be" \
    --path-rules="/api/*=${NAME}-public-be,/overlay.js=${NAME}-public-be"
  if [ "${DRY_RUN:-}" != 1 ]; then
    AFTER="$HERE/backups/${URLMAP}-${STAMP}-after.yaml"
    gcloud --project="$PROJECT" compute url-maps describe "$URLMAP" --format=yaml > "$AFTER"
    echo "  diff (only tack lines, fingerprint and timestamps should differ):"
    diff "$BEFORE" "$AFTER" | sed 's/^/    /' || true
  fi
fi

say "DNS in ${DNS_ZONE} (${DNS_PROJECT}) — created only if absent"
if gcloud --project="$DNS_PROJECT" dns record-sets list --zone="$DNS_ZONE" --name="${DOMAIN}." --type=A \
     --format='value(name)' | grep -q .; then
  echo "  ✓ A record exists (not touched)"
else
  run gcloud --project="$DNS_PROJECT" dns record-sets create "${DOMAIN}." --zone="$DNS_ZONE" \
    --type=A --ttl=300 --rrdatas="$LB_IP"
fi
if exists certificate-manager dns-authorizations describe "auth-${NAME}"; then
  CNAME_NAME="$(gcloud --project="$PROJECT" certificate-manager dns-authorizations describe "auth-${NAME}" --format='value(dnsResourceRecord.name)')"
  CNAME_DATA="$(gcloud --project="$PROJECT" certificate-manager dns-authorizations describe "auth-${NAME}" --format='value(dnsResourceRecord.data)')"
  if gcloud --project="$DNS_PROJECT" dns record-sets list --zone="$DNS_ZONE" --name="$CNAME_NAME" --type=CNAME \
       --format='value(name)' | grep -q .; then
    echo "  ✓ authorization CNAME exists"
  else
    run gcloud --project="$DNS_PROJECT" dns record-sets create "$CNAME_NAME" --zone="$DNS_ZONE" \
      --type=CNAME --ttl=300 --rrdatas="$CNAME_DATA"
  fi
else
  echo "  [dry-run] authorization CNAME is created once auth-${NAME} exists (its name comes from Google)"
fi

say "IAP audience for tackserver (deploy.sh writes it into /etc/tack/tackserver.env)"
ID="$(gcloud --project="$PROJECT" compute backend-services describe "${NAME}-be" --global --format='value(id)' 2>/dev/null || true)"
echo "  /projects/${PROJECT_NUMBER}/global/backendServices/${ID:-<created on the real run>}"
say "done — certificate goes ACTIVE once the CNAME resolves (minutes); next: ./deploy.sh"
