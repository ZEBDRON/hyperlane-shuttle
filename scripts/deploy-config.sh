#!/usr/bin/env bash

# Load trusted, machine-local settings. The profile can inspect DEPLOY_ENVIRONMENT.
load_deploy_config() {
  local DEPLOY_ENVIRONMENT="$1"
  local config_dir
  config_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  if [[ -f "$config_dir/deploy.local.sh" ]]; then
    source "$config_dir/deploy.local.sh"
  fi
}
