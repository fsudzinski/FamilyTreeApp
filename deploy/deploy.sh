#!/usr/bin/env bash
# Deploys the latest commit of the deploy branch (default master):
#   backup -> fast-forward the code -> rebuild and restart -> health check.
# If the new version doesn't become healthy, the previous commit is built and started again.
#
# Started by familytree-deploy.service (after a GitHub push, via the webhook listener),
# or by hand:  deploy/deploy.sh
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

set -a
# shellcheck disable=SC1091
. ./.env
set +a

BRANCH="${DEPLOY_BRANCH:-master}"
APP_PORT="${APP_PORT:-8081}"
HEALTH_URL="http://127.0.0.1:$APP_PORT/api/health"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-120}"
COMPOSE=(docker compose -f docker-compose.prod.yml)

log() { echo "[$(date -u +%FT%TZ)] $*"; }
# Any unexpected error stops the deployment; say so clearly in the log.
set -o errtrace
trap 'log "ERROR: deployment stopped at line $LINENO (see the messages above)."' ERR

# One deployment at a time, also when started by hand while the service runs.
exec 9> "$PROJECT_DIR/.deploy.lock"
if ! flock -n 9; then
  log "Another deployment is running; it picks up the newest commit when it finishes."
  exit 0
fi

wait_until_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT_SECONDS))
  while (( SECONDS < deadline )); do
    if curl -fsS --max-time 5 "$HEALTH_URL" 2>/dev/null | grep -q '"ok"'; then
      return 0
    fi
    sleep 3
  done
  return 1
}

build_and_start() {
  # 9>&-: nothing started from here may keep holding the deploy lock.
  "${COMPOSE[@]}" up -d --build --remove-orphans 9>&-
}

# Sets DEPLOYED=1 when a new version was deployed, 0 when there was nothing to do.
# Called plainly (not in "if" or "||"), so that set -e stops the script on any error inside.
deploy_once() {
  local current target
  DEPLOYED=0
  git fetch --quiet origin "$BRANCH"
  current="$(git rev-parse HEAD)"
  target="$(git rev-parse "origin/$BRANCH")"

  if [[ "$current" == "$target" ]]; then
    log "Already at $BRANCH ${target:0:12}. Nothing to deploy."
    return 0
  fi

  if ! git merge-base --is-ancestor "$current" "$target"; then
    log "ERROR: the local code (${current:0:12}) is not an ancestor of origin/$BRANCH (${target:0:12})."
    log "Someone changed the code on the server, or history was rewritten. Fix it by hand; nothing was changed."
    exit 1
  fi
  if ! git diff --quiet || ! git diff --cached --quiet; then
    log "ERROR: there are uncommitted changes in $PROJECT_DIR. Nothing was changed."
    git status --short
    exit 1
  fi

  log "Deploying ${current:0:12} -> ${target:0:12}:"
  git log --oneline --no-decorate "$current..$target" | sed 's/^/    /'

  log "Backing up the database first..."
  "$PROJECT_DIR/deploy/backup.sh" 9>&-

  git merge --quiet --ff-only "$target"

  log "Building and restarting..."
  if build_and_start && wait_until_healthy; then
    log "Deployed ${target:0:12}; the app is healthy."
    docker image prune -f > /dev/null
    DEPLOYED=1
    return 0
  fi

  log "ERROR: ${target:0:12} did not become healthy. Recent app logs:"
  "${COMPOSE[@]}" logs --tail 40 app || true

  log "Rolling back to ${current:0:12}..."
  git reset --quiet --hard "$current"
  if build_and_start && wait_until_healthy; then
    log "Rolled back; ${current:0:12} is running again."
    log "If the failed version changed the database (migrations), restore the backup made above if needed: deploy/restore.sh --list"
  else
    log "ERROR: the rollback did not become healthy either. Check: ${COMPOSE[*]} logs app"
  fi
  exit 1
}

# Deploy again if a new push arrived while the previous deployment was running.
for _ in 1 2 3; do
  deploy_once
  [[ "$DEPLOYED" == 1 ]] || break
done
