#!/bin/sh
# Container entrypoint for hosted deployments (Railway, Render, Fly, any Docker host).
# Needs only MIGRATION_DATABASE_URL (the database's owner/admin connection string).
# On first start it generates the encryption key and the restricted database role's
# password and keeps them in the storage volume, so the same values survive redeploys.
set -e
cd /app

: "${MIGRATION_DATABASE_URL:?Set MIGRATION_DATABASE_URL to your PostgreSQL connection string}"

STORE="${STORAGE_DIR:-/app/storage}"
mkdir -p "$STORE/uploads"
export UPLOAD_DIR="${UPLOAD_DIR:-$STORE/uploads}"

secret_from_file() { # $1 = file name; prints a stored or newly generated 64-hex secret
  f="$STORE/$1"
  if [ ! -s "$f" ]; then
    node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))' > "$f"
    chmod 600 "$f"
    echo "[start] generated $1 in $STORE (keep this volume; back it up)" >&2
  fi
  cat "$f"
}

if [ -z "$ENCRYPTION_KEY" ]; then ENCRYPTION_KEY="$(secret_from_file .encryption-key)"; export ENCRYPTION_KEY; fi
# Validate the key before anything uses it. An unusable ENCRYPTION_KEY variable (wrong length,
# not hex/base64) can never have encrypted anything, so ignoring it loses no data: the key kept
# in the volume is used instead and uploads work. The log says exactly what was wrong.
if ! ./node_modules/.bin/tsx scripts/check-encryption-key.ts; then
  echo "[start] ERROR: the ENCRYPTION_KEY variable above is ignored; using the key stored in $STORE/.encryption-key instead." >&2
  echo "[start]        Fix it in Railway → Variables (or delete the variable) to silence this message." >&2
  ENCRYPTION_KEY="$(secret_from_file .encryption-key)"; export ENCRYPTION_KEY
  ./node_modules/.bin/tsx scripts/check-encryption-key.ts || { echo "[start] FATAL: no usable encryption key" >&2; exit 1; }
fi
if [ -z "$APP_DB_PASSWORD" ]; then APP_DB_PASSWORD="$(secret_from_file .app-db-password)"; export APP_DB_PASSWORD; fi
export APP_DB_ROLE="${APP_DB_ROLE:-nexora_app}"

# The app itself connects as the restricted role (row-level security always applies).
if [ -z "$DATABASE_URL" ]; then
  DATABASE_URL="$(node -e 'const u=new URL(process.env.MIGRATION_DATABASE_URL);u.username=process.env.APP_DB_ROLE;u.password=process.env.APP_DB_PASSWORD;process.stdout.write(u.toString())')"
  export DATABASE_URL
fi

if [ -z "$APP_URL" ] && [ -n "$RAILWAY_PUBLIC_DOMAIN" ]; then export APP_URL="https://$RAILWAY_PUBLIC_DOMAIN"; fi
[ -n "$APP_URL" ] || echo "[start] WARNING: APP_URL is not set; sign-in will fail from your real address" >&2

echo "[start] migrating database" >&2
npm run --silent db:migrate
npm run --silent db:seed
if [ -n "$NEXORA_ADMIN_EMAIL" ]; then npm run --silent create-admin -- "$NEXORA_ADMIN_EMAIL"; fi

echo "[start] starting server on port ${PORT:-3000}" >&2
exec node -r /app/scripts/ip-guard.cjs /app/.next/standalone/server.js
