#!/usr/bin/env bash
# Dumps the database and uploads it, with a SHA-256 checksum, to Oracle Object Storage.
# Runs daily from deploy/systemd/familytree-backup.timer; can also be run by hand.
#
# Settings come from .env in the project folder (see .env.example).
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"
# shellcheck source=deploy/oci-settings.sh
. "$PROJECT_DIR/deploy/oci-settings.sh"

: "${BACKUP_BUCKET:?Set BACKUP_BUCKET in .env}"
BACKUP_KEEP_LOCAL_DAYS="${BACKUP_KEEP_LOCAL_DAYS:-14}"

COMPOSE=(docker compose -f docker-compose.prod.yml)
umask 077
mkdir -p "$BACKUP_DIR"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
file_name="familytree-$timestamp.dump"
file_path="$BACKUP_DIR/$file_name"

echo "Dumping database..."
# Custom format: compressed, and restorable with pg_restore (see deploy/restore.sh).
"${COMPOSE[@]}" exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom > "$file_path"

echo "Verifying dump..."
# A dump that pg_restore can't read is not a backup.
if ! "${COMPOSE[@]}" exec -T db pg_restore --list < "$file_path" > /dev/null; then
  echo "Backup file is not a valid dump: $file_path" >&2
  exit 1
fi
(cd "$BACKUP_DIR" && sha256sum "$file_name" > "$file_name.sha256")

echo "Uploading dump to Oracle Object Storage..."
oci_cli os object put "${OCI_OBJECT_ARGS[@]}" \
  --name "$BACKUP_PREFIX/$file_name" \
  --file "$file_path" \
  --no-overwrite

echo "Uploading checksum..."
oci_cli os object put "${OCI_OBJECT_ARGS[@]}" \
  --name "$BACKUP_PREFIX/$file_name.sha256" \
  --file "$file_path.sha256" \
  --no-overwrite

echo "Removing local backups older than $BACKUP_KEEP_LOCAL_DAYS days..."
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'familytree-*.dump*' -mtime +"$BACKUP_KEEP_LOCAL_DAYS" -delete

echo "Backup completed successfully (local + Oracle Object Storage):"
ls -lh "$file_path" "$file_path.sha256"
