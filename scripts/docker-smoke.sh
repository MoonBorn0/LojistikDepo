#!/usr/bin/env bash
# Tüm sistemi Docker'da boş bir veritabanıyla açar; giriş, yapay zekâ servisi ve soketi arayüz adresinden dener.
set -euo pipefail
cd "$(dirname "$0")/.."

random() { node -e "console.log(require('crypto').randomBytes(18).toString('hex'))"; }
export TEST_DB_PASSWORD="Aa1$(random)" JWT_SECRET="$(random)" ADMIN_PASSWORD="$(random)"
export DATABASE_URL="sqlserver://db:1433;database=LojistikDeneme;user=sa;password=$TEST_DB_PASSWORD;trustServerCertificate=true;"
compose() { docker compose -p lojistik_deneme -f docker-compose.yml -f docker-compose.test.yml "$@"; }
finish() {
  code=$?
  [ "$code" -eq 0 ] || compose logs --tail 40 || true
  compose down -v >/dev/null 2>&1 || true
  exit "$code"
}
trap finish EXIT

compose build
compose up -d --wait db ai_service
compose run --rm backend npx prisma db push --skip-generate
compose run --rm backend node prisma/seed.js
compose up -d

login() {
  curl -fsS -X POST http://localhost/api/login -H 'Content-Type: application/json' \
    -d "{\"username\":\"admin\",\"password\":\"$ADMIN_PASSWORD\"}" 2>/dev/null
}
body=""
for _ in $(seq 30); do body="$(login)" && break; sleep 2; done
token="$(node -p 'JSON.parse(process.argv[1]).token' "$body")"
echo "Giriş: tamam"
curl -fsS http://localhost/ | grep -q '<div id="root"' && echo "Arayüz: tamam"
curl -fsS http://localhost/api/optimization/wlp -H "Authorization: Bearer $token" >/dev/null && echo "Yapay zekâ servisi: tamam"
curl -fsS 'http://localhost/socket.io/?EIO=4&transport=polling' | grep -q '"sid"' && echo "Soket: tamam"
