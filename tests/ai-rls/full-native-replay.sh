#!/usr/bin/env bash
set -euo pipefail
LAB="${AI_RLS_NATIVE_LAB:?Use uma pasta temporária descartável com os artefactos nativos.}"
ROOT="${AI_RLS_REPO:?Indique a cópia do repositório com as migrações.}"
[[ "${AI_RLS_OFFLINE_NAMESPACE:-}" == "yes" ]] || { echo "Use unshare numa rede isolada."; exit 1; }
cd "$LAB"
python3 "$ROOT/tests/ai-rls/offline-loopback.py"
mkdir -p prep/supabase/migrations
cp "$ROOT"/supabase/migrations/*.sql prep/supabase/migrations/
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
export HOME="$PWD/home"
export PATH="$(dirname "$(realpath "$(find home -name psql -type f|head -1)")"):$PATH"
P="$(cd "$(dirname "$(dirname "$(command -v psql)")")" && pwd)"
R="$(find "$HOME" -name postgrest -type f|head -1)"
export PGDATA="$(mktemp -d "$PWD/disposable-pg.XXXXXX")"
export POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=54322 POSTGRES_DB=postgres POSTGRES_USER=supabase_admin
export POSTGRES_PASSWORD="$(python3 -c 'import secrets;print(secrets.token_hex(18))')"
export PGHOST=127.0.0.1 PGPORT=54322 PGUSER=supabase_admin PGDATABASE=postgres PGPASSWORD="$POSTGRES_PASSWORD"
export PGOPTIONS="-c statement_timeout=20000"
cleanup(){ for p in ${gateway:-} ${rest:-} ${auth:-} ${pg:-}; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT
test ! -e "$PGDATA/PG_VERSION"
bash "$P/share/supabase-cli/bin/supabase-postgres-init.sh" -h 127.0.0.1 -p 54322 -c unix_socket_directories='' -c cron.launch_active_jobs=off >full-postgres.log 2>&1 & pg=$!
for i in {1..40}; do if psql -Atc 'select 1' >/dev/null 2>&1; then break; fi; if ! kill -0 "$pg" 2>/dev/null; then tail -12 full-postgres.log; exit 1; fi; sleep .3; done
psql -Atc 'select version()'
sh "$P/share/supabase-cli/migrations/migrate.sh" >full-system.log 2>&1 || { tail -18 full-system.log; exit 1; }
printf 'Supabase official PostgreSQL platform migrations applied.\n'
psql -X -v ON_ERROR_STOP=1 -v pw="$POSTGRES_PASSWORD" <<'SQL'
ALTER ROLE authenticator WITH LOGIN PASSWORD :'pw';
ALTER ROLE supabase_auth_admin WITH LOGIN PASSWORD :'pw';
SQL
export GOTRUE_API_HOST=127.0.0.1 GOTRUE_API_PORT=9999 API_EXTERNAL_URL=http://127.0.0.1:54321/auth/v1 GOTRUE_SITE_URL=http://127.0.0.1:54321 GOTRUE_DB_NAMESPACE=auth GOTRUE_DB_DRIVER=postgres GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:$POSTGRES_PASSWORD@127.0.0.1:54322/postgres?sslmode=disable" GOTRUE_DB_MIGRATIONS_PATH="$PWD/auth-release/migrations" GOTRUE_JWT_SECRET="$(python3 -c 'import secrets;print(secrets.token_hex(32))')" GOTRUE_JWT_EXP=3600 GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_MAILER_AUTOCONFIRM=true GOTRUE_DISABLE_SIGNUP=false GOTRUE_JWT_ISSUER=http://127.0.0.1:54321/auth/v1
./auth-release/auth >full-auth.log 2>&1 & auth=$!
for i in {1..35}; do if curl -fsS http://127.0.0.1:9999/health >/dev/null 2>&1; then break; fi; if ! kill -0 "$auth" 2>/dev/null; then tail -4 full-auth.log |cut -c1-480; exit 1; fi; sleep .3; done
curl -fsS http://127.0.0.1:9999/health
S="$(find "$HOME" -path '*/storage/*/bin/prepare' -type f|head -1)"
export DATABASE_URL="postgres://supabase_admin:$POSTGRES_PASSWORD@127.0.0.1:54322/postgres?sslmode=disable"
export DATABASE_POOL_URL="$DATABASE_URL"
export JWT_SECRET="$GOTRUE_JWT_SECRET" PGRST_JWT_SECRET="$GOTRUE_JWT_SECRET" DB_INSTALL_ROLES=false DB_SUPER_USER=supabase_admin TENANT_ID=stub REGION=local GLOBAL_S3_BUCKET=stub STORAGE_BACKEND=file FILE_STORAGE_BACKEND_PATH="$PWD/files" IS_MULTITENANT=false
mkdir -p "$FILE_STORAGE_BACKEND_PATH"
SUPABASE_NODE="$(command -v node)" sh "$S" > full-storage.log 2>&1 || { tail -8 full-storage.log |cut -c1-300; exit 1; }
psql -Atc "select to_regclass('storage.buckets')"|grep '^storage.buckets$'
: >full-app-done.log
for f in prep/supabase/migrations/*.sql; do
 if [[ "${f##*/}" == 20260907095218_profiles_user_id_foreign_key.sql ]]; then
  # Replay the documented historical removal, only for the four synthetic profiles
  # and eight reviews seeded in this disposable database by 20260308195045.
  psql -X -v ON_ERROR_STOP=1 -1 <<'SQL'
DO $$
DECLARE ids uuid[]:=ARRAY['b2c3d4e5-2222-4bbb-cccc-000000000001','b2c3d4e5-2222-4bbb-cccc-000000000002','b2c3d4e5-2222-4bbb-cccc-000000000003','b2c3d4e5-2222-4bbb-cccc-000000000004']::uuid[];
BEGIN
 IF EXISTS(SELECT 1 FROM auth.users) OR (SELECT count(*) FROM public.profiles WHERE id=ANY(ids))<>4 OR
    (SELECT count(*) FROM public.reviews WHERE provider_id=ANY(ids) AND user_id::text LIKE 'a1b2c3d4-aaaa-4aaa-aaaa-00000000000%')<>8
 THEN RAISE EXCEPTION 'Expected original synthetic fixtures only'; END IF;
 DELETE FROM public.reviews WHERE provider_id=ANY(ids) AND user_id::text LIKE 'a1b2c3d4-aaaa-4aaa-aaaa-00000000000%';
 DELETE FROM public.profiles WHERE id=ANY(ids);
END $$;
SQL
  echo 'Reproduced historical synthetic fixture cleanup in staging only (4 profiles, 8 reviews).'
 fi
 if [[ "${f##*/}" == 20260914192238_limpeza_dados_teste_pre_fase6.sql ]]; then
  # Historical data-only cleanup: skips no DDL, and its fixed test dataset is absent.
  if [[ "$(psql -Atc 'SELECT count(*) FROM public.orders;')" != 0 ]] || [[ "$(psql -Atc "SELECT count(*) FROM auth.users WHERE email LIKE 'rlstest-%@deliveryapp.test';")" != 0 ]]; then echo 'Historical cleanup does not match fresh staging'; exit 1; fi
  echo 'Historical data-only cleanup not applicable: 0 orders and 0 of its original synthetic accounts.'
  echo "${f##*/}" >full-data-only-not-applicable.log
  continue
 fi
 if [[ "${f##*/}" == 20260925180000_remover_chat_links.sql ]]; then
  [[ "$(psql -Atc 'SELECT count(*) FROM public.messages;')" == 0 ]]
  psql -X -v ON_ERROR_STOP=1 -c "INSERT INTO public.messages(sender_id,receiver_id,content) SELECT 'deadbeef-0000-4000-8000-000000000001','deadbeef-0000-4000-8000-000000000002','Synthetic offline snapshot #'||x FROM generate_series(1,6) x;"
  echo 'Seeded 6 synthetic messages to satisfy immutable legacy fixture counts; the original later migration drops the whole table.'
 fi
 if ! psql -X -q -v ON_ERROR_STOP=1 -1 -f "$f" >full-current-migration.log 2>&1; then
  echo "Migration failed: $(basename "$f")"; tail -14 full-current-migration.log |cut -c1-300
  exit 1
 fi
 basename "$f" >>full-app-done.log
done
printf 'Application migrations completed: '; wc -l <full-app-done.log
export PGRST_DB_URI="postgres://authenticator:$POSTGRES_PASSWORD@127.0.0.1:54322/postgres?sslmode=disable" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET="$GOTRUE_JWT_SECRET" PGRST_SERVER_HOST=127.0.0.1 PGRST_SERVER_PORT=3009
"$R" >full-rest.log 2>&1 & rest=$!
python3 "$ROOT/tests/ai-rls/loopback-gateway.py" >full-gateway.log 2>&1 & gateway=$!
export AI_RLS_API_URL=http://127.0.0.1:54321 AI_RLS_DB_URL="postgresql://supabase_admin@127.0.0.1:54322/postgres" AI_RLS_ISOLATED=yes AI_RLS_FULL_SCHEMA=yes
export AI_RLS_ANON_KEY="$(python3 - <<'PY'
import base64,hmac,hashlib,json,os
part=lambda x:base64.urlsafe_b64encode(json.dumps(x,separators=(',',':')).encode()).decode().rstrip('=')
text=part({'alg':'HS256','typ':'JWT'})+'.'+part({'role':'anon'})
print(text+'.'+base64.urlsafe_b64encode(hmac.new(os.environ['GOTRUE_JWT_SECRET'].encode(),text.encode(),hashlib.sha256).digest()).decode().rstrip('='))
PY
)"
sleep 1
cd "$ROOT"
node scripts/ai-phase1-rls-http.mjs
