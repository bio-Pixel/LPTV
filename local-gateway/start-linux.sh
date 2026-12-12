#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ ! -f .env ]]; then
  echo "[ERROR] Please copy .env.example to .env and set LOCAL_LIBRETV_PASSWORD first."
  exit 1
fi
exec node local-gateway.js
