#!/usr/bin/env bash
set -euo pipefail

CONTAINER_NAME="${LICENCAS_PG_CONTAINER:-log2cia-lic-pg176-test}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DB_NAME="licencas_it_$$"
REMOTE_DIR="/tmp/${DB_NAME}"
CREATED_DB=0
RACE_OUTPUTS=()

IMAGE_NAME="$(podman inspect --format '{{.ImageName}}' "$CONTAINER_NAME")"
NETWORK_MODE="$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$CONTAINER_NAME")"
RUNNING="$(podman inspect --format '{{.State.Running}}' "$CONTAINER_NAME")"
AUTO_REMOVE="$(podman inspect --format '{{.HostConfig.AutoRemove}}' "$CONTAINER_NAME")"
PUBLISHED_PORTS="$(podman port "$CONTAINER_NAME" 2>/dev/null || true)"
[[ "$IMAGE_NAME" == "docker.io/library/postgres:17.6" ]] || { echo "Imagem inesperada." >&2; exit 1; }
[[ "$NETWORK_MODE" == "none" ]] || { echo "O container precisa estar sem rede." >&2; exit 1; }
[[ "$RUNNING" == "true" && "$AUTO_REMOVE" == "true" ]] || { echo "O container precisa estar ativo e ser descartável (--rm)." >&2; exit 1; }
[[ -z "$PUBLISHED_PORTS" ]] || { echo "O container não pode publicar portas." >&2; exit 1; }
podman exec --user postgres "$CONTAINER_NAME" pg_isready -q
SERVER_VERSION="$(podman exec --user postgres "$CONTAINER_NAME" psql -X -At -d postgres -c 'show server_version_num')"
[[ "$SERVER_VERSION" == "170006" ]] || { echo "Versão PostgreSQL inesperada: $SERVER_VERSION" >&2; exit 1; }
EXTRA_DATABASES="$(podman exec --user postgres "$CONTAINER_NAME" psql -X -At -d postgres -c \
  "select datname from pg_database where datallowconn and datname not in ('postgres','template0','template1')")"
[[ -z "$EXTRA_DATABASES" ]] || { echo "O cluster contém bancos adicionais; use um container novo." >&2; exit 1; }
CUSTOM_ROLES="$(podman exec --user postgres "$CONTAINER_NAME" psql -X -At -d postgres -c \
  "select rolname from pg_roles where rolname !~ '^pg_' and rolname <> 'postgres'")"
[[ -z "$CUSTOM_ROLES" ]] || { echo "O cluster contém roles adicionais; use um container novo." >&2; exit 1; }

cleanup() {
  local cleanup_failed=0
  if [[ "$CREATED_DB" == 1 ]]; then
    podman exec --user postgres "$CONTAINER_NAME" dropdb --if-exists "$DB_NAME" >/dev/null 2>&1 || cleanup_failed=1
    podman exec --user postgres "$CONTAINER_NAME" psql -X -d postgres -c 'drop role if exists anon, authenticated, service_role' >/dev/null 2>&1 || cleanup_failed=1
  fi
  podman exec "$CONTAINER_NAME" rm -rf "$REMOTE_DIR" >/dev/null 2>&1 || cleanup_failed=1
  for file in "${RACE_OUTPUTS[@]}"; do
    rm -f "$file" || cleanup_failed=1
  done
  if [[ "$cleanup_failed" == 1 ]]; then
    echo "ERRO: falhou a limpeza do banco, roles ou arquivos temporários do container." >&2
    exit 1
  fi
}
trap cleanup EXIT

podman exec "$CONTAINER_NAME" mkdir -m 755 "$REMOTE_DIR"
for path in \
  tests/postgres/fixture-licencas-conclusao.sql \
  tests/postgres/seed-licencas-legacy.sql \
  tests/postgres/assert-licencas-conclusao.sql \
  tests/postgres/assert-licencas-crm-atestado.sql \
  tests/postgres/prepare-licencas-concurrency.sql \
  tests/postgres/call-licencas-concurrent-conclude.sql \
  tests/postgres/call-licencas-concurrent-reopen.sql \
  tests/postgres/assert-licencas-concurrency.sql \
  supabase/manual/20261130_licencas_atestados_medicos.sql \
  supabase/manual/20261202_licencas_master_policial_rpc.sql \
  supabase/manual/20261203_licencas_pericias_controle.sql \
  supabase/manual/20261203_licencas_master_admin_acoes.sql \
  supabase/manual/20261204_licencas_notificacoes.sql \
  supabase/manual/20261208_licencas_comparecimento_exclusao_entrega.sql \
  supabase/manual/20261208_licencas_conclusao_reabertura.sql \
  supabase/manual/20261216_licencas_edicao_laudo_pericia.sql \
  supabase/manual/20261229_licencas_crm_atestado_conclusao.sql; do
  podman cp "$ROOT/$path" "$CONTAINER_NAME:$REMOTE_DIR/$(basename "$path")" >/dev/null
done

podman exec --user postgres "$CONTAINER_NAME" createdb "$DB_NAME"
CREATED_DB=1

psql_file() {
  podman exec --user postgres "$CONTAINER_NAME" psql -X -v ON_ERROR_STOP=1 -d "$DB_NAME" -f "$REMOTE_DIR/$1"
}

echo "Fixture local PostgreSQL 17.6: $DB_NAME"
psql_file fixture-licencas-conclusao.sql
psql_file 20261130_licencas_atestados_medicos.sql
psql_file 20261202_licencas_master_policial_rpc.sql
psql_file 20261203_licencas_pericias_controle.sql
psql_file 20261203_licencas_master_admin_acoes.sql
psql_file 20261204_licencas_notificacoes.sql
psql_file seed-licencas-legacy.sql
psql_file 20261208_licencas_comparecimento_exclusao_entrega.sql
psql_file 20261208_licencas_conclusao_reabertura.sql
psql_file 20261216_licencas_edicao_laudo_pericia.sql
psql_file 20261229_licencas_crm_atestado_conclusao.sql
psql_file assert-licencas-conclusao.sql
psql_file assert-licencas-crm-atestado.sql
psql_file prepare-licencas-concurrency.sql

run_race() {
  local label="$1" sql_file="$2" output_a output_b pid_a pid_b successes conflicts
  output_a="$(mktemp "/tmp/${DB_NAME}-${label}-a.XXXXXX")"
  output_b="$(mktemp "/tmp/${DB_NAME}-${label}-b.XXXXXX")"
  RACE_OUTPUTS+=("$output_a" "$output_b")
  podman exec --user postgres -e PGAPPNAME="${DB_NAME}_${label}_a" "$CONTAINER_NAME" \
    psql -X -q -v ON_ERROR_STOP=1 -d "$DB_NAME" -f "$REMOTE_DIR/$sql_file" >"$output_a" 2>&1 &
  pid_a=$!
  podman exec --user postgres -e PGAPPNAME="${DB_NAME}_${label}_b" "$CONTAINER_NAME" \
    psql -X -q -v ON_ERROR_STOP=1 -d "$DB_NAME" -f "$REMOTE_DIR/$sql_file" >"$output_b" 2>&1 &
  pid_b=$!
  local observed_waiter=0
  for _ in $(seq 1 30); do
    local waiters
    waiters="$(podman exec --user postgres "$CONTAINER_NAME" psql -X -At -d "$DB_NAME" -c \
      "select count(*) from pg_stat_activity where datname = '$DB_NAME' and application_name in ('${DB_NAME}_${label}_a','${DB_NAME}_${label}_b') and wait_event_type = 'Lock'")"
    if [[ "$waiters" -ge 1 ]]; then observed_waiter=1; break; fi
    sleep 0.1
  done
  wait "$pid_a"
  wait "$pid_b"
  successes="$(grep -h -c 'LIC_TEST=SUCCESS' "$output_a" "$output_b" | awk '{s+=$1} END {print s+0}')"
  conflicts="$(grep -h -c 'LIC_TEST=CONFLICT' "$output_a" "$output_b" | awk '{s+=$1} END {print s+0}')"
  rm -f "$output_a" "$output_b"
  RACE_OUTPUTS=()
  if [[ "$observed_waiter" != 1 || "$successes" != 1 || "$conflicts" != 1 ]]; then
    echo "Concorrência ${label}: esperado 1 sucesso e 1 conflito; obtido ${successes}/${conflicts}." >&2
    return 1
  fi
  echo "Concorrência ${label}: 1 sucesso, 1 conflito SQLSTATE 40001."
}

run_race conclusao call-licencas-concurrent-conclude.sql
run_race reabertura call-licencas-concurrent-reopen.sql
psql_file assert-licencas-concurrency.sql

DELIVERY_RESULT="$(podman exec --user postgres "$CONTAINER_NAME" psql -X -At -F '|' -d "$DB_NAME" -c \
  "select outcome, observed from public.licencas_test_results where check_name='p1_presencial_create_delivery_pending'")"
echo "Cadastro presencial pelo P1 (resultado|status/eventos observados): ${DELIVERY_RESULT}"
MASTER_RESULT="$(podman exec --user postgres "$CONTAINER_NAME" psql -X -At -F '|' -d "$DB_NAME" -c \
  "select outcome, observed from public.licencas_test_results where check_name='master_admin_create'")"
echo "Cadastro administrativo do Master (resultado|observado): ${MASTER_RESULT}"
if [[ "${DELIVERY_RESULT%%|*}" != "PASS" || "${MASTER_RESULT%%|*}" != "PASS" ]]; then
  echo "BLOCKER: um ou mais cenários específicos divergem dos critérios explícitos." >&2
  exit 1
fi
echo "RESULT: migrations 9/9; fluxo Master, assertions, notificações, CRM, conclusão automática, service_role e concorrência passaram no banco local descartável."
