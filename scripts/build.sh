#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/assemble.mjs
mkdir -p dist/server
cp worker/index.js dist/server/index.js
cp -R drizzle dist/
echo 'Local demo build complete.'
