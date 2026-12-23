#!/usr/bin/env bash
# Restores the database from a backup made by deploy/backup.sh.
# EVERYTHING currently in the database is replaced.
#
#   deploy/restore.sh --list                                          # backups in the bucket
#   deploy/restore.sh familytree/familytree-20261223T034512Z.dump     # object in the bucket
#   deploy/restore.sh /var/backups/familytree/familytree-20261223T034512Z.dump   # local file
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"
# shellcheck source=deploy/oci-settings.sh
. "$PROJECT_DIR/deploy/oci-settings.sh"

COMPOSE=(docker compose -f docker-compose.prod.yml)

if [[ "${1:-}" == "--list" ]]; then
  : "${BACKUP_BUCKET:?Set BACKUP_BUCKET in .env}"
  oci_cli os object list "${OCI_OBJECT_ARGS[@]}" --prefix "$BACKUP_PREFIX/" --all \
    --query 'data[].name' --output table
  exit 0
fi

source="${1:?Usage: deploy/restore.sh <backup file or bucket object name> | --list}"

if [[ -f "$source" ]]; then
  dump="$source"
else
  : "${BACKUP_BUCKET:?Set BACKUP_BUCKET in .env}"
  umask 077
  mkdir -p "$BACKUP_DIR"
  dump="$BACKUP_DIR/restore-$(basename "$source")"
  echo "Downloading $source from bucket $BACKUP_BUCKET..."
  oci_cli os object get "${OCI_OBJECT_ARGS[@]}" --name "$source" --file "$dump"
  # Older backups may have no checksum; it's checked when there is one.
  if oci_cli os object get "${OCI_OBJECT_ARGS[@]}" --name "$source.sha256" --file "$dump.sha256" 2>/dev/null; then
    sed -i "s|  .*$|  $(basename "$dump")|" "$dump.sha256"
  else
    rm -f "$dump.sha256"
  fi
fi

if [[ -f "$dump.sha256" ]]; then
  echo "Checking checksum..."
  (cd "$(dirname "$dump")" && sha256sum --check --quiet "$(basename "$dump").sha256")
fi

echo "Checking that the dump can be read..."
"${COMPOSE[@]}" exec -T db pg_restore --list < "$dump" > /dev/null

read -r -p "This replaces ALL data in database '$POSTGRES_DB' with $dump. Type 'restore' to continue: " answer
[[ "$answer" == "restore" ]] || { echo "Cancelled."; exit 1; }

echo "Stopping the app..."
"${COMPOSE[@]}" stop app

echo "Restoring..."
"${COMPOSE[@]}" exec -T db pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --clean --if-exists --no-owner --single-transaction < "$dump"

echo "Starting the app..."
"${COMPOSE[@]}" start app
echo "Restore done."
