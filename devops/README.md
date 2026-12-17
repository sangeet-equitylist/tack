# Deploying Tack

Tack runs **beside cairn**: same VM (`cairn`, project `equitylist-preview`), same Postgres (database `tack`), same preview load balancer (`preview-urlmap`, 136.68.135.120), on port 8089.

```
browsers ──► preview LB (preview-fr 136.68.135.120, cert map preview-map)
               └─ host tack.equitylist.co → matcher tack
                    ├─ default                  → tack-be         (IAP on, group:tack@equitylist.co)
                    └─ /api/*, /overlay.js      → tack-public-be  (IAP off: project key + origins)
                         both over tack-neg → cairn VM 10.30.0.13:8089 → tackserver → Postgres db "tack"
```

| Script | Adds |
|---|---|
| `env.sh` | every name; `run`/`exists` helpers; `DRY_RUN=1` support |
| `01-network.sh` | firewall `tack-allow-lb`: LB ranges → tcp 8089 on tag `internal-app` |
| `02-host.sh` | on the VM: user `tack`, Postgres role/db `tack`, one `pg_hba` line (reload only), one nftables rule (checked, atomic), `/etc/tack`, `tackserver.service` |
| `03-loadbalancer.sh` | `tack-neg`, `tack-hc`, `tack-be` (IAP) + `tack-public-be`, IAP binding, `auth-tack`/`cert-tack`/`entry-tack`, a new host + matcher in `preview-urlmap` (backed up to `backups/`, diff printed), DNS A + CNAME in `equity-list` |
| `deploy.sh` | build linux/amd64, copy over IAP, write `/etc/tack/tackserver.env` (IAP audience), validate, migrate, restart **tackserver only**, health check |

**Additions only.** Every step is describe-or-create, re-running is safe, and there's no teardown script. The only shared resources touched are additive: one firewall rule, one url-map host/matcher, two DNS records, one `pg_hba` line and one nftables rule (backups `*.pre-tack` on the VM). Cairn is never restarted.

```sh
DRY_RUN=1 ./01-network.sh && ./01-network.sh
DRY_RUN=1 ./02-host.sh    && ./02-host.sh
DRY_RUN=1 ./03-loadbalancer.sh && ./03-loadbalancer.sh
./deploy.sh                       # later deploys: just this
```

**Operate:**
- `sudo systemctl status tackserver` and `journalctl -u tackserver` (on the VM)
- `sudo -u tack tackserver -c /etc/tack/tackserver.yaml project pause TACK-EQL-PREVIEWS` refuses page traffic within 10 s
- `sudo systemctl disable --now tackserver` stops Tack without removing anything
