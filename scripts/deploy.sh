#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf 'Usage: APP=<booking|admin|driver> %s <staging|production> [--dry-run]\n' "$0" >&2
}

configuration="${1:-}"
case "$configuration" in
  staging|production) ;;
  *) usage; exit 2 ;;
esac
shift

app="${APP:-}"
if [[ -n "${1:-}" && "$1" != -* ]]; then
  app="$1"
  shift
fi

case "$app" in
  booking) staging_domain=staging.hyperlane.ca ;;
  admin) staging_domain=admin-staging.hyperlane.ca ;;
  driver) staging_domain=driver.staging.hyperlane.ca ;;
  *) usage; exit 2 ;;
esac

rsync_options=(-az)
if [[ "${1:-}" == --dry-run ]]; then
  rsync_options+=(--dry-run --itemize-changes)
  shift
fi
if (( $# != 0 )); then
  usage
  exit 2
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/deploy-config.sh"
load_deploy_config "$configuration"

remote_dir="${DEPLOY_REMOTE_DIR:-}"
ssh_server="${DEPLOY_SSH_SERVER:-}"
ssh_port="${DEPLOY_SSH_PORT:-}"
if [[ "$app" == booking ]]; then
  remote_dir="${remote_dir:-${BOOKING_REMOTE_DIR:-}}"
  ssh_server="${ssh_server:-${BOOKING_SSH_SERVER:-}}"
  ssh_port="${ssh_port:-${BOOKING_SSH_PORT:-}}"
fi
if [[ "$configuration" == staging ]]; then
  if [[ -z "$remote_dir" && -n "${DEPLOY_FRONTEND_ROOT:-}" ]]; then
    remote_dir="${DEPLOY_FRONTEND_ROOT%/}/$staging_domain/public_html"
  fi
fi

: "${remote_dir:?Set DEPLOY_REMOTE_DIR, or DEPLOY_FRONTEND_ROOT for staging, in scripts/deploy.local.sh or your environment}"
: "${ssh_server:?Set DEPLOY_SSH_SERVER to the Hostinger SSH user@host}"
ssh_port="${ssh_port:-22}"
if [[ ! "$remote_dir" =~ ^(/[a-zA-Z0-9_.-]+)+/?$ ||
      "$remote_dir/" == */../* || "$remote_dir/" == */./* ]]; then
  printf 'DEPLOY_REMOTE_DIR must be an absolute document root without spaces or relative components.\n' >&2
  exit 2
fi
if [[ ! "$ssh_server" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$ ||
      ! "$ssh_port" =~ ^[0-9]{1,5}$ ]] || (( 10#$ssh_port < 1 || 10#$ssh_port > 65535 )); then
  printf 'Set DEPLOY_SSH_SERVER to user@host and DEPLOY_SSH_PORT to a valid SSH port.\n' >&2
  exit 2
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."
npx nx build "$app" --configuration="$configuration"
output_dir="dist/apps/$app/browser"
if [[ ! -f "$output_dir/index.html" ]]; then
  printf 'Missing Angular build output at %s/index.html\n' "$output_dir" >&2
  exit 1
fi

if [[ ! -f "$output_dir/.htaccess" ]]; then
  cat > "$output_dir/.htaccess" <<'RULES'
RewriteEngine On
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^ index.html [L]
RULES
fi

printf 'Deploying %s (%s) to %s:%s\n' "$app" "$configuration" "$ssh_server" "$remote_dir"
if ! ssh -p "$ssh_port" "$ssh_server" \
  "test -d '$remote_dir' && (test ! -e '$remote_dir/.htaccess' || cmp -s - '$remote_dir/.htaccess')" \
  < "$output_dir/.htaccess"; then
  printf 'Could not verify the remote document root or its .htaccess rules.\n' >&2
  exit 1
fi

rsync "${rsync_options[@]}" -e "ssh -p $ssh_port" "$output_dir/" "$ssh_server:${remote_dir%/}/"
