#!/usr/bin/env bash
# Starts the production image with Postgres and an S3 stand-in on this machine, for CI.
set -euo pipefail
docker build -f apps/api/Dockerfile -t api .
docker compose up -d --wait postgres
docker compose up -d s3
sed "s/^SIGNUP_CODE=.*/SIGNUP_CODE=$SIGNUP_CODE/" apps/api/.env.example > /tmp/env
docker run --rm --network host --env-file /tmp/env api node dist/migrate.js
docker run -d --name api --network host --env-file /tmp/env api
curl --retry 30 --retry-delay 1 --retry-all-errors -fsS localhost:3000/health
curl --retry 30 --retry-delay 1 --retry-all-errors -fsS localhost:9090 > /dev/null
# What the 3D body loads has to be in the image too.
body=$(curl -fsS --compressed localhost:3000/body/ | sed -n 's/.*<base href="\([^"]*\)".*/\1/p')
for file in page.js live.js three.core.js female.bin organs.bin; do
  curl -fsS "localhost:3000$body$file" > /dev/null
done
