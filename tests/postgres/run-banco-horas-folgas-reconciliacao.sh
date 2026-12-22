#!/usr/bin/env bash
set -euo pipefail
umask 077

root="$(cd "$(dirname "$0")/../.." && pwd)"
container="log2cia-bh-folga-reconciliation-$RANDOM-$$"
if ! command -v podman >/dev/null 2>&1; then
  echo 'BH_FOLGA_RECONCILIATION_TEST_FAILED|condition=podman_unavailable' >&2
  exit 1
fi
if ! podman image exists docker.io/library/postgres:17.6; then
  echo 'BH_FOLGA_RECONCILIATION_TEST_FAILED|condition=postgres_17_6_image_not_cached' >&2
  exit 1
fi
diagnostics="$(mktemp -d)"
cleanup() { podman rm -f "$container" >/dev/null 2>&1 || true; rm -rf "$diagnostics"; }
trap cleanup EXIT

podman run --detach --name "$container" --network none \
  --tmpfs /dev/shm:rw,size=512m,mode=1777 \
  --env POSTGRES_PASSWORD=bh-reconciliation-synthetic-only \
  --env PGDATA=/dev/shm/pgdata \
  docker.io/library/postgres:17.6 >/dev/null

ready=0
for _ in $(seq 1 60); do
  if podman exec "$container" pg_isready -U postgres -d postgres >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[[ "$ready" == 1 ]] || { echo 'BH_FOLGA_RECONCILIATION_TEST_FAILED|condition=postgres_not_ready'; exit 1; }
version="$(podman exec "$container" psql -X -U postgres -d postgres -Atqc 'SHOW server_version_num')"
network="$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$container")"
pgdata="$(podman inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$container" | sed -n 's/^PGDATA=//p')"
published="$(podman port "$container")"
filesystem="$(podman exec "$container" sh -c 'df -T "$PGDATA" | tail -n 1 | tr -s " " | cut -d " " -f2')"
[[ "$version" == 170006 && "$network" == none && "$pgdata" == /dev/shm/pgdata && "$filesystem" == tmpfs && -z "$published" ]] || {
  echo 'BH_FOLGA_RECONCILIATION_TEST_FAILED|condition=isolation_or_postgres_version'; exit 1;
}

psql_file() { podman exec -i "$container" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/$1"; }
psql_file tests/postgres/fixture-banco-horas-folgas-individuais.sql >/dev/null
psql_file supabase/manual/20261221_banco_horas_folgas_preflight.sql >/dev/null
psql_file supabase/manual/20261221_banco_horas_dispensa_aplicacao_escala.sql >/dev/null
# This previously approved transition guard is a prerequisite between M1 and
# M2; M3's unchanged guards require it to remain installed after M2.
psql_file supabase/manual/20261221_banco_horas_bloqueio_dispensa_folga_legada.sql >/dev/null
psql_file tests/postgres/seed-banco-horas-folgas-reconciliacao.sql >/dev/null
psql_file supabase/manual/20261221_banco_horas_folgas_individuais_reservas.sql >/dev/null
# Emit only the exact synthetic pre-M3 guards, not function bodies or rows.
podman exec "$container" psql -X -U postgres -d postgres -Atqc "
WITH ids AS (
  SELECT pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)') AS v2,
         pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)') AS v3,
         pg_catalog.to_regclass('public.banco_horas_solicitacoes') AS req
)
SELECT 'BH_FOLGA_SYNTHETIC_M3_BASELINE|application_columns=' ||
  (SELECT count(*) FROM pg_catalog.pg_attribute WHERE attrelid=ids.req AND attname IN ('aplicacao_escala_status','aplicacao_escala_por','aplicacao_escala_em') AND NOT attisdropped)::text ||
  '|m1_fn=' || (pg_catalog.to_regprocedure('public.banco_horas_dispensa_aplicacao_escala_estado_v1()') IS NOT NULL)::text ||
  '|m1_trigger=' || EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=ids.req AND tgname='banco_horas_dispensa_aplicacao_escala_estado_v1' AND NOT tgisinternal)::text ||
  '|m2_fn=' || (pg_catalog.to_regprocedure('public.bh_exigir_reserva_dispensa_folga_transicao_v1()') IS NOT NULL)::text ||
  '|m2_trigger=' || EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=ids.req AND tgname='bh_exigir_reserva_dispensa_folga_transicao_v1' AND NOT tgisinternal)::text ||
  '|v2_md5=' || pg_catalog.md5(pg_catalog.pg_get_functiondef(ids.v2)) ||
  '|v3_md5=' || pg_catalog.md5(pg_catalog.pg_get_functiondef(ids.v3)) ||
  '|anon_v2=' || pg_catalog.has_function_privilege('anon',ids.v2,'EXECUTE')::text ||
  '|authenticated_v2=' || pg_catalog.has_function_privilege('authenticated',ids.v2,'EXECUTE')::text ||
  '|service_v2=' || pg_catalog.has_function_privilege('service_role',ids.v2,'EXECUTE')::text
FROM ids;"
psql_file supabase/manual/20261222_banco_horas_folga_selecao_flexivel.sql >/dev/null

# One unit from the third synthetic grant is consumed through the real M2 RPC;
# this account must stay unreconciled because the ledger is no longer unique.
podman exec "$container" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  "SELECT public.registrar_utilizacao_folga_banco_horas_v2('10000000-0000-4000-8000-000000000012','2026-12-05',12,'A',NULL,'Utilização sintética que impede reconciliação','10000000-0000-4000-8000-000000000001')" >/dev/null

# Create the same pending anonymous reservation pattern as the production case.
podman exec "$container" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  "SELECT public.solicitar_dispensa_folga_banco_horas_v1('10000000-0000-4000-8000-000000000010',NULL,12,'2026-12-27','A',NULL,'Reserva sintética pré-reconciliação',NULL)" >/dev/null
before="$(podman exec "$container" psql -X -U postgres -d postgres -Atqc \
  "SELECT count(*) || '|' || count(*) FILTER (WHERE u.situacao='reservada') || '|' || count(*) FILTER (WHERE u.origem_movimentacao_uuid IS NULL) FROM public.banco_horas_folgas_unidades u WHERE u.policial_id='10000000-0000-4000-8000-000000000010' AND u.situacao IN ('disponivel','reservada')")"
[[ "$before" == '2|1|2' ]] || { echo 'BH_FOLGA_RECONCILIATION_TEST_FAILED|condition=pre_migration_reservation_fixture'; exit 1; }

cat \
  "$root/supabase/manual/20261222_banco_horas_folgas_reconciliacao_preflight.sql" \
  "$root/supabase/manual/20261222_banco_horas_folgas_reconciliacao_inequivoca.sql" \
  "$root/supabase/manual/20261222_banco_horas_folgas_reconciliacao_poscheck.sql" \
  | podman exec -i "$container" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1
psql_file tests/postgres/assert-banco-horas-folgas-reconciliacao.sql

# A second application must fail closed in its preflight and leave the first
# reconciliation unchanged. Only the expected marker is emitted, never raw SQL.
repeat_status=0
podman exec -i "$container" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < "$root/supabase/manual/20261222_banco_horas_folgas_reconciliacao_inequivoca.sql" \
  > "$diagnostics/repeat.stdout" 2> "$diagnostics/repeat.stderr" || repeat_status=$?
if [[ "$repeat_status" == 0 ]] || ! grep -q 'BH_FOLGA_RECONCILIATION_ABORT|m3_state_mismatch' "$diagnostics/repeat.stderr"; then
  echo 'BH_FOLGA_RECONCILIATION_TEST_FAILED|condition=repeat_apply_did_not_fail_closed' >&2
  exit 1
fi
psql_file tests/postgres/assert-banco-horas-folgas-reconciliacao.sql >/dev/null
echo 'BH_FOLGA_RECONCILIATION_RUNNER|status=PASS|postgresql=17.6|network=none|published_ports=0|pgdata=tmpfs'
