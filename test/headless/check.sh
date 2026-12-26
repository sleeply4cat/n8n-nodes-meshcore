#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
pkg=../..
./build.sh
(cd "$pkg" && npm run lint && npm test)
node matrix.mjs
./features.sh
node contracts.mjs
node catalog.mjs --check
node test.mjs
python3 integration.py
(cd "$pkg" && SKIP_BUILD=1 N8N_TEST_PORT=16582 npm run test:integration)
