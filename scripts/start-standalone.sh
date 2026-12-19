#!/usr/bin/env sh
# Runs the production build produced by `next build` (output: "standalone").
# Copies static assets next to the standalone server, as Next.js requires.
set -e
cd "$(dirname "$0")/.."
cp -r public .next/standalone/ 2>/dev/null || true
mkdir -p .next/standalone/.next
cp -r .next/static .next/standalone/.next/
# ip-guard makes client IPs unspoofable (see scripts/ip-guard.cjs).
exec node -r "$(pwd)/scripts/ip-guard.cjs" .next/standalone/server.js
