#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ ${SKIP_BUILD:-0} != 1 ]]; then npm run build; fi
versions=(2.50.20 3.7.6)
if [[ -n ${N8N_VERSION:-} ]]; then versions=("$N8N_VERSION"); fi
for version in "${versions[@]}"; do
  echo "Testing n8n $version"
  N8N_VERSION=$version SKIP_BUILD=1 scripts/dev-n8n.sh "${N8N_TEST_PORT:-5678}" --smoke
done
