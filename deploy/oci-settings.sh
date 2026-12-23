# Shared by backup.sh and restore.sh: loads .env and builds the OCI CLI arguments.
# shellcheck shell=bash

set -a
# shellcheck disable=SC1091
. "$PROJECT_DIR/.env"
set +a

POSTGRES_USER="${POSTGRES_USER:-familytree}"
POSTGRES_DB="${POSTGRES_DB:-familytree}"
BACKUP_PREFIX="${BACKUP_PREFIX:-familytree}"
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
OCI_BIN="${OCI_BIN:-oci}"

# Global options for every oci call, e.g. --auth instance_principal --region eu-frankfurt-1.
OCI_GLOBAL_ARGS=()
if [[ -n "${OCI_AUTH:-}" ]]; then OCI_GLOBAL_ARGS+=(--auth "$OCI_AUTH"); fi
if [[ -n "${OCI_REGION:-}" ]]; then OCI_GLOBAL_ARGS+=(--region "$OCI_REGION"); fi

# Options for "oci os object ..." commands: the bucket, and the namespace when it's set.
OCI_OBJECT_ARGS=(--bucket-name "${BACKUP_BUCKET:-}")
if [[ -n "${BACKUP_NAMESPACE:-}" ]]; then OCI_OBJECT_ARGS+=(--namespace "$BACKUP_NAMESPACE"); fi

# Usage: oci_cli os object put <options...>
oci_cli() {
  local service="$1" resource="$2" action="$3"
  shift 3
  "$OCI_BIN" "$service" "$resource" "$action" "${OCI_GLOBAL_ARGS[@]}" "$@"
}
