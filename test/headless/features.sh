#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
pids=()
for version in 1.16.0 1.17.1 1.18.0 1.19.0; do
  node features.mjs ../.. "$version" "$version" >"build/$version.log" 2>&1 &
  pids+=("$!")
done
result=0
for pid in "${pids[@]}"; do wait "$pid" || result=1; done
for version in 1.16.0 1.17.1 1.18.0 1.19.0; do
  echo "$version"
  cat "build/$version.log"
done
exit "$result"
