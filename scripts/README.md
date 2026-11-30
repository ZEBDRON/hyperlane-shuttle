# Deployment scripts

Run from the repository root. Each app has its own staging and production command; no `APP` variable is needed.

| App | Staging | Production |
| --- | --- | --- |
| Admin | `./scripts/staging/deploy-admin.sh` | `./scripts/prod/deploy-admin.sh` |
| Booking | `./scripts/staging/deploy-booking.sh` | `./scripts/prod/deploy-booking.sh` |
| Driver | `./scripts/staging/deploy-driver.sh` | `./scripts/prod/deploy-driver.sh` |
| Hyper Core | `./scripts/staging/deploy-hyper-core.sh` | `./scripts/prod/deploy-hyper-core.sh` |

The frontend scripts build the selected app and upload its compiled files and Angular routing rules. They reuse `scripts/deploy.sh`.

Preview an Admin staging upload:

```bash
./scripts/staging/deploy-admin.sh --dry-run
```

`--dry-run` builds the frontend and checks SSH connectivity and the remote document root, but does not upload files.

Staging defaults:

| App | Hostname |
| --- | --- |
| Admin | `admin-staging.hyperlane.ca` |
| Booking | `staging.hyperlane.ca` |
| Driver | `driver.staging.hyperlane.ca` |

Configure a new checkout once:

```bash
cp scripts/deploy.config.example.sh scripts/deploy.local.sh
chmod 600 scripts/deploy.local.sh
```

Edit `scripts/deploy.local.sh` with the actual SSH target, port, and hosting directories. This file is ignored by Git. `DEPLOY_ENVIRONMENT` selects staging or production settings. The example preserves overrides from the calling environment. Your existing checkout already has its staging settings migrated to this local file.

Frontend staging uses `DEPLOY_FRONTEND_ROOT/HOSTNAME/public_html`. Set `DEPLOY_REMOTE_DIR` if hPanel shows a different document root. `DEPLOY_SSH_SERVER` and `DEPLOY_SSH_PORT` configure the SSH connection. Without a local file, supply these settings through environment variables; scripts do not contain real hosting account details.

Frontend production requires explicit destinations:

```bash
DEPLOY_SSH_SERVER=user@host \
DEPLOY_REMOTE_DIR=/home/user/domains/admin.hyperlane.ca/public_html \
./scripts/prod/deploy-admin.sh --dry-run
```

Use the actual production SSH account and document root. Remove `--dry-run` to upload. Hyper Core uses its separate backend deployment settings; consult `scripts/deploy-hyper-core.sh` and the Hyper Core README.

The Hyper Core script targets a Linux VPS with systemd services; use the managed Node.js deployment instructions in the Hyper Core README for Hostinger managed hosting. `DEPLOY_HYPER_CORE_ROOT` configures the VPS release directory. The frontend `public_html` directory is not a backend release directory.

Commit the scripts and example settings. Keep SSH private keys, passwords, tokens, application `.env` files, and local deployment configuration out of Git. For GitHub Actions, supply credentials through environment-specific Actions secrets and hosting configuration through variables.

Verify script behavior without contacting a server:

```bash
node --test scripts/tests/deploy.test.cjs
```
