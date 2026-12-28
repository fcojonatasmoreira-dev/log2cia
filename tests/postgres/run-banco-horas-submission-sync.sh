#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

readonly IMAGE='postgres:17.6'
readonly DB='log2cia_bh_submission_sync_test'
readonly ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
readonly WORK="$(mktemp -d "${TMPDIR:-/tmp}/log2cia-bh-submission-sync.XXXXXX")"
chmod 700 "$WORK"
if command -v docker >/dev/null 2>&1; then ENGINE='docker'
elif command -v podman >/dev/null 2>&1; then ENGINE='podman'
else echo 'BH_SUBMISSION_SYNC_FAILED|condition=container_engine_missing' >&2; exit 2
fi
"$ENGINE" image inspect "$IMAGE" >/dev/null 2>&1 || {
  echo 'BH_SUBMISSION_SYNC_FAILED|condition=postgres_17_6_image_not_cached' >&2; exit 2;
}
suffix="$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
container="log2cia-bh-submission-sync-${suffix}"
started=0
cleanup() {
  if (( started )); then "$ENGINE" rm --force --volumes "$container" >/dev/null 2>&1 || true; fi
  rm -rf -- "$WORK"
}
trap cleanup EXIT INT TERM

"$ENGINE" run --detach --name "$container" --pull=never \
  --network none \
  --tmpfs /pgdata:rw,noexec,nosuid,nodev,size=512m \
  --env PGDATA=/pgdata --env POSTGRES_DB="$DB" \
  --env POSTGRES_HOST_AUTH_METHOD=trust "$IMAGE" >/dev/null
started=1
isolation="$("$ENGINE" inspect --format '{{.HostConfig.NetworkMode}}|{{if .HostConfig.PortBindings}}{{len .HostConfig.PortBindings}}{{else}}0{{end}}' "$container")"
[[ "$isolation" == 'none|0' ]] || { echo 'BH_SUBMISSION_SYNC_FAILED|condition=isolation_assertion' >&2; exit 3; }
fs="$("$ENGINE" exec "$container" sh -c "awk '\$2 == \"/pgdata\" {print \$3}' /proc/mounts")"
[[ "$fs" == tmpfs ]] || { echo 'BH_SUBMISSION_SYNC_FAILED|condition=pgdata_not_tmpfs' >&2; exit 3; }
ready=0
for _ in $(seq 1 45); do
  if "$ENGINE" exec "$container" pg_isready -q -U postgres -d "$DB"; then ready=1; break; fi
  sleep 1
done
(( ready )) || { echo 'BH_SUBMISSION_SYNC_FAILED|condition=postgres_not_ready' >&2; exit 4; }
version="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -Atqc 'SHOW server_version_num')"
[[ "$version" == '170006' ]] || { echo 'BH_SUBMISSION_SYNC_FAILED|condition=postgres_version' >&2; exit 5; }
psql_file() { "$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 -f -; }
psql_file < "$ROOT/tests/postgres/fixture-banco-horas-submission-sync.sql" >/dev/null
if psql_file < "$ROOT/supabase/manual/20261230_banco_horas_submissao_comprovante_sync_cutover_check.sql" >"$WORK/cutover-active.stdout" 2>"$WORK/cutover-active.stderr"; then
  echo 'BH_SUBMISSION_SYNC_FAILED|condition=cutover_check_accepted_active_requests' >&2; exit 8
fi
rg -Fq 'BH_SUBMISSION_CUTOVER|active_requests_must_be_drained' "$WORK/cutover-active.stderr" || {
  echo 'BH_SUBMISSION_SYNC_FAILED|condition=cutover_check_wrong_rejection' >&2; exit 8;
}
psql_file < "$ROOT/supabase/manual/20261230_banco_horas_submissao_comprovante_sync_preflight.sql" >/dev/null
psql_file < "$ROOT/supabase/manual/20261230_banco_horas_submissao_comprovante_sync.sql" >/dev/null
psql_file < "$ROOT/supabase/manual/20261230_banco_horas_submissao_comprovante_sync_postcheck.sql" >/dev/null
psql_file < "$ROOT/tests/postgres/assert-banco-horas-submission-sync.sql" >/dev/null

# Teste real com duas conexões. O harness observa a segunda sessão bloqueada
# em pg_stat_activity antes de deixar a primeira confirmar e liberar a linha.
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 -c \
  "INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo,anexo_submissao_pendente,anexo_submissao_sha256) VALUES('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','inclusao_horas',true,repeat('d',64)); INSERT INTO public.banco_horas_solicitacao_anexos(solicitacao_id,sha256,estado) VALUES('20000000-0000-4000-8000-000000000006',repeat('d',64),'PENDENTE_UPLOAD')" >/dev/null
(
  "$ENGINE" exec --env PGAPPNAME=bh_sync_confirm "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 -c \
    "BEGIN; SELECT id FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000006' FOR UPDATE; SELECT pg_catalog.pg_sleep(10); SELECT public.confirmar_anexo_solicitacao_banco_horas_v1('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000006',(SELECT id FROM public.banco_horas_solicitacao_anexos WHERE solicitacao_id='20000000-0000-4000-8000-000000000006')); COMMIT" >"$WORK/confirm.stdout" 2>"$WORK/confirm.stderr"
) &
confirm_pid=$!
confirm_seen=0
for _ in $(seq 1 100); do
  active="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -Atqc \
    "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='bh_sync_confirm' AND state='active' AND query LIKE '%pg_sleep(10)%'")"
  if [[ "$active" == 1 ]]; then confirm_seen=1; break; fi
  sleep 0.05
done
(( confirm_seen )) || { echo 'BH_SUBMISSION_SYNC_FAILED|condition=confirmation_lock_not_observed' >&2; exit 6; }
(
  "$ENGINE" exec --env PGAPPNAME=bh_sync_decision "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 -c \
    "SELECT public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000006','deferida',NULL,'10000000-0000-4000-8000-000000000002')" >"$WORK/decision.stdout" 2>"$WORK/decision.stderr"
) &
decision_pid=$!
decision_blocked=0
for _ in $(seq 1 100); do
  blocked="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -Atqc \
    "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='bh_sync_decision' AND state='active' AND wait_event_type='Lock' AND query LIKE '%analisar_solicitacao_banco_horas_v3%'")"
  if [[ "$blocked" == 1 ]]; then decision_blocked=1; break; fi
  if ! kill -0 "$decision_pid" 2>/dev/null; then break; fi
  sleep 0.05
done
if (( decision_blocked == 0 )); then
  echo 'BH_SUBMISSION_SYNC_FAILED|condition=concurrent_decision_did_not_wait_for_confirmation_lock' >&2
  exit 6
fi
set +e
wait "$confirm_pid"; confirm_status=$?
wait "$decision_pid"; decision_status=$?
set -e
if (( confirm_status != 0 || decision_status != 0 )); then
  echo 'BH_SUBMISSION_SYNC_FAILED|condition=concurrent_confirmation_or_decision_failed' >&2; exit 6
fi
final="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -Atqc \
  "SELECT s.status||'|'||s.anexo_submissao_pendente||'|'||a.estado||'|'||(SELECT count(*) FROM public.banco_horas_movimentacoes m WHERE m.solicitacao_id=s.id) FROM public.banco_horas_solicitacoes s JOIN public.banco_horas_solicitacao_anexos a ON a.solicitacao_id=s.id WHERE s.id='20000000-0000-4000-8000-000000000006'")"
[[ "$final" == 'deferida|false|DISPONIVEL|1' ]] || { echo "BH_SUBMISSION_SYNC_FAILED|condition=concurrent_final_state|observed=$final" >&2; exit 7; }
cutover_db="${DB}_cutover"
"$ENGINE" exec "$container" createdb -U postgres "$cutover_db"
"$ENGINE" exec "$container" psql -X -U postgres -d "$cutover_db" -v ON_ERROR_STOP=1 -c \
  'CREATE TABLE public.banco_horas_solicitacoes(status text)' >/dev/null
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$cutover_db" -v ON_ERROR_STOP=1 -f - \
  < "$ROOT/supabase/manual/20261230_banco_horas_submissao_comprovante_sync_cutover_check.sql" >/dev/null
echo 'BH_SUBMISSION_SYNC|status=PASS|postgresql=17.6|concurrency=PASS|network=none|published_ports=0|pgdata=tmpfs'
