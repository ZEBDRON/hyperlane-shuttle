# Copy to scripts/deploy.local.sh and fill in your hosting settings.
# Keep real credentials in your SSH agent or CI secrets, never in this file.
# The defaults below preserve values supplied by the calling environment.
case "$DEPLOY_ENVIRONMENT" in
  staging)
    DEPLOY_SSH_SERVER="${DEPLOY_SSH_SERVER:-hosting-user@example.com}"
    DEPLOY_SSH_PORT="${DEPLOY_SSH_PORT:-22}"
    DEPLOY_FRONTEND_ROOT="${DEPLOY_FRONTEND_ROOT:-/home/hosting-user/domains}"
    DEPLOY_HYPER_CORE_ROOT="${DEPLOY_HYPER_CORE_ROOT:-/opt/hyper-core/staging}"
    ;;
  production)
    DEPLOY_SSH_SERVER="${DEPLOY_SSH_SERVER:-deploy@example.com}"
    DEPLOY_SSH_PORT="${DEPLOY_SSH_PORT:-22}"
    DEPLOY_HYPER_CORE_ROOT="${DEPLOY_HYPER_CORE_ROOT:-/opt/hyper-core/production}"
    # Set DEPLOY_REMOTE_DIR for the app's actual production document root.
    ;;
esac
