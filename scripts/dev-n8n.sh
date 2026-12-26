#!/usr/bin/env bash
# Usage: N8N_VERSION=3.7.6 scripts/dev-n8n.sh [port] [--smoke]
set -euo pipefail
cd "$(dirname "$0")/.."
version=${N8N_VERSION:-2.50.20}
port=${1:-5678}
[[ $version =~ ^[23]\.[0-9]+\.[0-9]+$ && $port =~ ^[0-9]+$ ]] || exit 2
local_bin="$PWD/../node-v$(cat .nvmrc)-linux-x64/bin"
if [[ -n ${NODE_BIN:-} ]]; then
  export PATH="$NODE_BIN:$PATH"
elif [[ -x "$local_bin/node" ]]; then
  export PATH="$local_bin:$PATH"
fi
if [[ ${SKIP_BUILD:-0} != 1 ]]; then npm run build; fi
name=meshcore-dev-$version-$$
base=http://127.0.0.1:$port
email=test@meshcore.local
password=Meshcore123
if python3 -c 'import bcrypt' 2>/dev/null; then
  hash=$(python3 -c 'import bcrypt,sys; print(bcrypt.hashpw(sys.argv[1].encode(), bcrypt.gensalt(10)).decode())' "$password")
else
  command -v htpasswd >/dev/null || { echo "Install python3-bcrypt or htpasswd" >&2; exit 1; }
  hash=$(htpasswd -bnBC 10 "" "$password" | tr -d ':\n' | sed 's/^\$2y/\$2b/')
fi
mounts=()
if [[ ${2:-} != --smoke ]]; then
  mounts+=(-v "meshcore-dev-$version:/home/node/.n8n")
else
  mounts+=(-v "$PWD/test/integration/companion.cjs:/tmp/companion.cjs:ro")
  if [[ ${MESHCORE_TEST_MUX:-0} == 1 && ! -f ../bridges/muxproxy/meshcore_muxproxy.py ]]; then
    echo "Local mux script missing" >&2
    exit 1
  fi
fi
# A rebuild replaces dist/. Give the container an immutable copy of the npm payload.
stage=$(mktemp -d)
trap 'rm -r -- "$stage"' EXIT
mkdir "$stage/nodes"
archive=$(npm pack --ignore-scripts --silent --pack-destination "$stage")
# The host supplies n8n-workflow. Keep the installed package free of a second copy.
echo '{"private":true}' > "$stage/nodes/package.json"
npm install --prefix "$stage/nodes" --offline --ignore-scripts --legacy-peer-deps \
  --no-audit --no-fund "$stage/$archive"
docker run -d --rm --name "$name" -p "127.0.0.1:$port:5678" "${mounts[@]}" \
  -v "$stage/nodes:/home/node/.n8n/nodes:ro" \
  -e NODE_PATH=/usr/local/lib/node_modules/n8n/node_modules \
  -e N8N_DIAGNOSTICS_ENABLED=false -e N8N_VERSION_NOTIFICATIONS_ENABLED=false \
  -e N8N_PERSONALIZATION_ENABLED=false -e N8N_SECURE_COOKIE=false \
  -e N8N_INSTANCE_OWNER_MANAGED_BY_ENV=true -e N8N_INSTANCE_OWNER_EMAIL="$email" \
  -e N8N_INSTANCE_OWNER_FIRST_NAME=Test -e N8N_INSTANCE_OWNER_LAST_NAME=MeshCore \
  -e N8N_INSTANCE_OWNER_PASSWORD_HASH="$hash" "n8nio/n8n:$version"
cleanup() {
  if [[ ${MESHCORE_TEST_MUX:-0} == 1 ]]; then docker stop -t 2 "$name-mux" >/dev/null 2>&1 || true; fi
  docker stop -t 5 "$name" >/dev/null 2>&1 || true
  rm -r -- "$stage"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
for i in {1..150}; do
  if curl --max-time 5 -fs "$base/healthz/readiness" >/dev/null && curl --max-time 5 -fs "$base/rest/settings" >/dev/null; then
    echo "n8n $version — $base — $email / $password"
    if [[ ${2:-} == --smoke ]]; then
      node test/integration/smoke-n8n.mjs "$base" "$name"
    else
      docker logs --tail 15 -f "$name"
    fi
    exit 0
  fi
  docker inspect "$name" >/dev/null || exit 1
  sleep 2
done
docker logs --tail 50 "$name"
exit 1
