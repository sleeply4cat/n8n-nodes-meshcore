#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ $# == 0 ]]; then set -- 1.16.0 1.17.1 1.18.0 1.19.0; fi
exec python3 compile.py "$@"
