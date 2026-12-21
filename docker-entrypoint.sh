#!/bin/sh
set -eu

cd /app

echo "Preparing the StaFlow database role and database..."
node scripts/setupDb.js

echo "Running database migrations..."
NODE_ENV=production yarn migrate

exec "$@"
