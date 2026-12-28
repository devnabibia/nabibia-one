#!/bin/bash
# Runs the jsdom UI tests, each on a fresh database. Needs a PostgreSQL superuser, psql and `npm i jsdom@24`.
# Usage: DATABASE_URL=postgres://postgres:pw@localhost/erp bash tests/ui.sh [name...]   (drops that database!)
cd "$(dirname "$0")/.." || exit 1
: "${DATABASE_URL:?set DATABASE_URL to a throwaway database}"
export ADMIN_PASSWORD=adminpass123 PLATFORM_OWNER_PASSWORD='OwnerPass#2026x'; unset MPESA_SHORTCODE
admin="${DATABASE_URL%/*}/postgres"; db="${DATABASE_URL##*/}"; fail=0
cargo build -q || exit 1
B=localhost:3000; J='content-type: application/json'
post(){ curl -s -H "Authorization: Bearer $AT" -H "$J" -d "$2" "$B$1"; }
stock(){ post /inventory/adjust "{\"product_id\":$1,\"qty\":$2}"; }
seed(){
  [ "$1" = audit ] && { bash tests/seed_audit.sh; return; }
  case $1 in reports|flow|mpesa*|owner) bash tests/seed.sh; return;; esac
  AT=$(curl -s -H "$J" -d '{"username":"admin","password":"adminpass123"}' $B/login | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
  case $1 in
    till) post /users '{"username":"c1","password":"cashierpass1","role":"cashier"}'; post /users '{"username":"mgr1","password":"managerpass1","role":"manager"}'
      post /products '{"sku":"COLA","name":"Cola","price_cents":150}'; stock 1 100;;
    run) post /products '{"sku":"COLA","name":"Cola <b>330</b>","price_cents":150,"reorder_level":5}'; stock 1 10; post /suppliers '{"name":"Fresh Wholesale"}';;
    scan) post /products '{"sku":"COLA","name":"Cola","price_cents":150,"barcode":"5449000000996"}'; post /products '{"sku":"CHIP","name":"Chips","price_cents":250}'; stock 1 10; stock 2 10;;
    contacts) post /products '{"sku":"COLA","name":"Cola","price_cents":150}'; stock 1 10;;
  esac
}
for t in ${@:-run scan till users contacts reports audit flow mpesa mpesa_cashier owner}; do
  psql -qc "drop database if exists $db with (force)" -c "create database $db" "$admin" >/dev/null 2>&1
  unset MPESA_SHORTCODE
  case $t in mpesa*) export MPESA_BASE_URL=http://127.0.0.1:3999 MPESA_CONSUMER_KEY=a MPESA_CONSUMER_SECRET=b MPESA_SHORTCODE=174379 MPESA_PASSKEY=p MPESA_CALLBACK_URL=https://example.com/mpesa/callback;; esac
  ./target/debug/erp migrate >/dev/null 2>&1; TRUST_PROXY=1 ./target/debug/erp >/tmp/erp-ui.log 2>&1 & pid=$!; sleep 2
  seed "$t" >/dev/null 2>&1
  echo "== $t"; out=$(timeout 90 node -r ./tests/stubs.js tests/$t.js 2>&1) || fail=1
  echo "$out" | grep -v '^PASS'; echo "$out" | grep -q '^FAIL' && fail=1
  kill $pid; wait $pid 2>/dev/null
done
exit $fail
