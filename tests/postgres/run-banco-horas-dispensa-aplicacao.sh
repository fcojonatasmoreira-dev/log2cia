#!/usr/bin/env bash
set -euo pipefail

container_name="${1:-log2cia-areas-pg17}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
image="$(podman inspect --format '{{.Config.Image}}' "$container_name")"
network="$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$container_name")"
ports="$(podman port "$container_name" 5432/tcp 2>/dev/null || true)"
version="$(podman exec "$container_name" psql -U postgres -d postgres -Atqc "select current_setting('server_version_num')::integer")"
[[ "$image" == *"postgres:17.6" && "$network" == "none" && -z "$ports" && "$version" == "170006" ]] || {
  printf 'PG_TEST_ABORT|status=FAIL|condition=isolated_postgresql_17_6_required\n' >&2
  exit 2
}

database="log2cia_dispensa_aplicacao_$(date -u +%Y%m%d%H%M%S)"
podman exec "$container_name" createdb -U postgres "$database"
cleanup() { podman exec "$container_name" dropdb -U postgres --if-exists "$database" >/dev/null 2>&1 || true; }
trap cleanup EXIT
psql_test() { podman exec -i "$container_name" psql -U postgres -d "$database" -X -v ON_ERROR_STOP=1 "$@"; }

psql_test < "$root/tests/postgres/fixture-banco-horas-dispensa-aplicacao.sql"
psql_test < "$root/supabase/manual/20261221_banco_horas_dispensa_aplicacao_escala.sql"
psql_test < "$root/tests/postgres/assert-banco-horas-dispensa-aplicacao.sql"

psql_test -Atqc "set role service_role; update public.banco_horas_solicitacoes set aplicacao_escala_status='APLICADA_NA_ESCALA',aplicacao_escala_por='10000000-0000-4000-8000-000000000002',aplicacao_escala_em=pg_catalog.clock_timestamp() where id='20000000-0000-4000-8000-000000000004' and tipo='dispensa' and status='deferida' and aplicacao_escala_status='PENDENTE_NA_ESCALA';"
resultado_integridade="$(podman exec "$container_name" psql -U postgres -d "$database" -Atqc "select aplicacao_escala_status || '|' || aplicacao_escala_por::text || '|' || (aplicacao_escala_em is not null)::text || '|' || (analisada_por='10000000-0000-4000-8000-000000000001'::uuid)::text || '|' || (analisada_em='2026-12-20 14:00:00+00'::timestamptz)::text || '|' || (parecer='Outra autorização sintética')::text || '|' || (saldo_horas=12)::text || '|' || (saldo_folgas=2)::text from public.banco_horas_solicitacoes where id='20000000-0000-4000-8000-000000000004'")"
[[ "$resultado_integridade" == "APLICADA_NA_ESCALA|10000000-0000-4000-8000-000000000002|true|true|true|true|true|true" ]] || {
  printf 'PG_TEST_ASSERT|status=FAIL|condition=application_or_authorization_integrity\n' >&2
  exit 1
}

linhas="$(psql_test -Atqc "set role service_role; update public.banco_horas_solicitacoes set aplicacao_escala_status='APLICADA_NA_ESCALA',aplicacao_escala_por='10000000-0000-4000-8000-000000000003',aplicacao_escala_em=pg_catalog.clock_timestamp() where id='20000000-0000-4000-8000-000000000004' and tipo='dispensa' and status='deferida' and aplicacao_escala_status='PENDENTE_NA_ESCALA' returning id;")"
[[ -z "$linhas" ]] || { printf 'PG_TEST_ASSERT|status=FAIL|condition=duplicate_confirmation\n' >&2; exit 1; }

saida_a="$(mktemp)"
saida_b="$(mktemp)"
trap 'rm -f "$saida_a" "$saida_b"; cleanup' EXIT
podman exec "$container_name" psql -U postgres -d "$database" -X -v ON_ERROR_STOP=1 -Atqc \
  "set role service_role; begin; update public.banco_horas_solicitacoes set aplicacao_escala_status='APLICADA_NA_ESCALA',aplicacao_escala_por='10000000-0000-4000-8000-000000000002',aplicacao_escala_em=pg_catalog.clock_timestamp() where id='20000000-0000-4000-8000-000000000005' and aplicacao_escala_status='PENDENTE_NA_ESCALA' returning id; select pg_catalog.pg_sleep(1); commit;" >"$saida_a" 2>&1 & pid_a=$!
sleep 0.15
podman exec "$container_name" psql -U postgres -d "$database" -X -v ON_ERROR_STOP=1 -Atqc \
  "set role service_role; update public.banco_horas_solicitacoes set aplicacao_escala_status='APLICADA_NA_ESCALA',aplicacao_escala_por='10000000-0000-4000-8000-000000000003',aplicacao_escala_em=pg_catalog.clock_timestamp() where id='20000000-0000-4000-8000-000000000005' and aplicacao_escala_status='PENDENTE_NA_ESCALA' returning id;" >"$saida_b" 2>&1 & pid_b=$!
wait "$pid_a"
wait "$pid_b"
linhas_a="$(rg -c '^20000000-0000-4000-8000-000000000005$' "$saida_a" || true)"
linhas_b="$(rg -c '^20000000-0000-4000-8000-000000000005$' "$saida_b" || true)"
[[ "${linhas_a:-0}" == 1 && "${linhas_b:-0}" == 0 ]] || { printf 'PG_TEST_ASSERT|status=FAIL|condition=concurrent_duplicate_confirmation\n' >&2; exit 1; }

printf 'DISPENSA_ESCALA_PG_TEST|status=PASS|postgresql=17.6|network=none|rollback=pass|concurrency=one_confirmation|authorization_preserved=pass|acl_rls=pass\n'
