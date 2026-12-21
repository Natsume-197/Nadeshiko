#!/usr/bin/env bash
# Usage: scripts/grant-es-vector-index.sh <search alias>     e.g. nadedb_prod, nadedb_dev
#
# Adds `<alias>_media_vectors` (the similar-titles vector index, app/services/media/similarity/vectorStore.ts) to every
# Elasticsearch role that already grants `<alias>`, so the app user can use it. The release's data-sync job runs it
# before `data:sync`; `setupElasticsearchUser` grants the same index to a role it creates. Idempotent: a role that
# already has the index is left alone. Runs as the `elastic` superuser inside the Elasticsearch container, so the admin
# password never leaves it. Needs SSH to the `nadeshiko` host (as the workflow's kamal-deploy-setup provides) and jq.
set -euo pipefail

alias_name="${1:?usage: $0 <search alias>}"
[[ "$alias_name" =~ ^[a-z0-9_]+$ ]] || { echo "error: unexpected alias '$alias_name'" >&2; exit 1; }
container="nadeshiko-backend-prod-elasticsearch"

# Runs curl inside the Elasticsearch container with its own admin password. Extra arguments go to curl; a request body,
# if any, comes on stdin.
es() {
  ssh nadeshiko "docker exec -i $container bash -c 'curl --fail --silent --show-error --user \"elastic:\$ELASTICSEARCH_ADMIN_PASSWORD\" -H \"Content-Type: application/json\" $*'"
}

roles=$(es http://localhost:9200/_security/role)
updates=$(jq -c --arg alias "$alias_name" --arg want "${alias_name}_media_vectors" -f "$(dirname "$0")/grant-es-vector-index.jq" <<<"$roles")

granting=$(jq --arg alias "$alias_name" '[.[] | select(any(.indices[]?; (.names | index($alias)) != null))] | length' <<<"$roles")
if [[ "$granting" == 0 ]]; then
  echo "::warning::No Elasticsearch role grants '$alias_name'; similar titles rank without the embedding signal until one does."
  exit 0
fi

if [[ -z "$updates" ]]; then
  echo "Every role that grants '$alias_name' already grants '${alias_name}_media_vectors'."
  exit 0
fi

while IFS= read -r update; do
  name=$(jq -r '.name' <<<"$update")
  [[ "$name" =~ ^[A-Za-z0-9_.-]+$ ]] || { echo "error: unexpected role name '$name'" >&2; exit 1; }
  jq -c '.body' <<<"$update" | es -X PUT "http://localhost:9200/_security/role/$name" --data-binary @- >/dev/null
  echo "Granted '${alias_name}_media_vectors' to role '$name'."
done <<<"$updates"
