#!/usr/bin/env bash
set -euo pipefail

die() { printf '%s\n' "$*" >&2; exit 1; }
usage() {
  printf 'Usage: %s staging|production [--dry-run]\n' "$0" >&2
  exit 2
}

environment="${1:-}"
case "$environment" in
  staging) api_origin=https://api-staging.hyperlane.ca ;;
  production) api_origin=https://api.hyperlane.ca ;;
  *) usage ;;
esac
shift

dry_run=false
if [[ "${1:-}" == --dry-run ]]; then
  dry_run=true
  shift
fi
(( $# == 0 )) || usage

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/deploy-config.sh"
load_deploy_config "$environment"

server="${DEPLOY_SSH_SERVER:-}"
port="${DEPLOY_SSH_PORT:-22}"
remote_dir="${DEPLOY_REMOTE_DIR:-${DEPLOY_HYPER_CORE_ROOT:-/opt/hyper-core/$environment}}"
health_url="${DEPLOY_HEALTH_URL:-$api_origin/api/v1/health/ready}"
[[ "$server" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] ||
  die 'Set DEPLOY_SSH_SERVER to the VPS SSH user@host.'
[[ "$port" =~ ^[0-9]{1,5}$ ]] && (( 10#$port >= 1 && 10#$port <= 65535 )) ||
  die 'DEPLOY_SSH_PORT must be between 1 and 65535.'
[[ "$remote_dir" =~ ^(/[a-zA-Z0-9_.-]+)+$ && "$remote_dir/" != */../* && "$remote_dir/" != */./* &&
   "$remote_dir/" != */public_html/* ]] ||
  die 'DEPLOY_REMOTE_DIR must be an absolute path outside public_html.'
[[ "$health_url" =~ ^https://[a-zA-Z0-9][a-zA-Z0-9.-]*(:[0-9]+)?/[a-zA-Z0-9_./-]+$ ]] ||
  die 'DEPLOY_HEALTH_URL must be an HTTPS readiness URL.'

api_unit="hyper-core-api@$environment.service"
worker_unit="hyper-core-worker@$environment.service"
printf 'Hyper Core (%s) → %s:%s\n' "$environment" "$server" "$remote_dir"
printf 'SSH: ssh -p %s %s\n' "$port" "$server"
printf 'Services: %s and %s\nReadiness: %s\n' "$api_unit" "$worker_unit" "$health_url"
if "$dry_run"; then exit 0; fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."
ssh_cmd=(ssh -o BatchMode=yes -p "$port" "$server")
revision="$(git rev-parse --short HEAD)"
release="$(date -u +%Y%m%d%H%M%S)-$revision-$$"
release_dir="$remote_dir/releases/$release"

"${ssh_cmd[@]}" bash -s -- "$remote_dir" "$environment" "$api_unit" "$worker_unit" <<'REMOTE'
set -euo pipefail
root=$1
environment=$2
for executable in node npm rsync curl flock; do
  command -v "$executable" >/dev/null
done
test -w "$root/releases"
test -r "$root/config/.env.$environment"
for unit in "$3" "$4"; do
  test "$(systemctl show -p LoadState --value "$unit")" = loaded
  sudo -n -l /usr/bin/systemctl restart "$unit" >/dev/null
  sudo -n -l /usr/bin/systemctl stop "$unit" >/dev/null
done
REMOTE

node apps/hyper-core/scripts/run.cjs build "$environment"
output_dir=dist
for file in main.js worker.js package.json package-lock.json database/schema.sql assets/receipt-logo.png; do
  [[ -f "$output_dir/$file" ]] || die "Missing build output $output_dir/$file"
done

"${ssh_cmd[@]}" mkdir -- "$release_dir"
rsync -az -e "ssh -o BatchMode=yes -p $port" \
  --include='/main.js*' --include='/worker.js*' \
  --include='/package.json' --include='/package-lock.json' \
  --include='/assets/***' --include='/database/***' --exclude='*' \
  "$output_dir/" "$server:$release_dir/"

"${ssh_cmd[@]}" bash -s -- "$remote_dir" "$release" "$api_unit" "$worker_unit" "$health_url" <<'REMOTE'
set -euo pipefail
root=$1
release=$2
api_unit=$3
worker_unit=$4
health_url=$5
cd "$root/releases/$release"
npm ci --omit=dev --no-audit --no-fund
cd "$root"

exec 9>"$root/.deploy.lock"
flock -n 9 || { echo 'Another Hyper Core release is being activated.' >&2; exit 1; }
if [[ -e current && ! -L current ]]; then
  echo 'The current release path must be a symlink.' >&2
  exit 1
fi
previous="$(readlink current || true)"
switch_release() {
  ln -s -- "$1" ".current-$release"
  node -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' ".current-$release" current
}
healthy() {
  local attempt
  for ((attempt=1; attempt<=15; attempt++)); do
    if curl -fsS --max-time 3 "$health_url" >/dev/null 2>&1 &&
       systemctl is-active --quiet "$api_unit" && systemctl is-active --quiet "$worker_unit"; then
      return 0
    fi
    sleep 2
  done
  return 1
}

switch_release "releases/$release"
if sudo -n /usr/bin/systemctl restart "$api_unit" &&
   sudo -n /usr/bin/systemctl restart "$worker_unit" && healthy; then
  printf 'Activated Hyper Core release %s.\n' "$release"
  exit 0
fi

echo 'Release failed to start or pass readiness checks.' >&2
if [[ -n "$previous" ]]; then
  switch_release "$previous"
  api_restored=0
  worker_restored=0
  sudo -n /usr/bin/systemctl restart "$api_unit" || api_restored=$?
  sudo -n /usr/bin/systemctl restart "$worker_unit" || worker_restored=$?
  if (( api_restored == 0 && worker_restored == 0 )) && healthy; then
    echo 'Previous release restored and ready.' >&2
  else
    echo 'Previous release selected. Check the API and worker service logs.' >&2
  fi
else
  sudo -n /usr/bin/systemctl stop "$worker_unit" || true
  sudo -n /usr/bin/systemctl stop "$api_unit" || true
  rm -- current
  echo 'First release failed. Check the API and worker service logs.' >&2
fi
exit 1
REMOTE
