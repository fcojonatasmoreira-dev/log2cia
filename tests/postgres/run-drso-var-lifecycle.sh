#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
readonly ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
readonly TESTS="$ROOT/tests/postgres"
readonly ENGINE="$(command -v podman || command -v docker || true)"
[[ -n "$ENGINE" ]] || { echo 'RUNNER_FAIL|reason=container_engine_missing' >&2; exit 2; }
"$ENGINE" image inspect postgres:17.6 >/dev/null 2>&1 || { echo 'RUNNER_FAIL|reason=postgres_17_6_image_not_cached' >&2; exit 2; }
readonly NAME="log2cia-drso-var-lifecycle-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
started=0
cleanup(){ if ((started)); then "$ENGINE" rm -f -v "$NAME" >/dev/null 2>&1 || true; fi; }
trap cleanup EXIT INT TERM

"$ENGINE" run -d --pull=never --name "$NAME" --network none \
  --tmpfs /pgdata:rw,noexec,nosuid,nodev,size=512m \
  -e PGDATA=/pgdata -e POSTGRES_DB=drso_fixture -e POSTGRES_HOST_AUTH_METHOD=trust \
  postgres:17.6 >/dev/null
started=1
for _ in $(seq 1 60); do "$ENGINE" exec "$NAME" pg_isready -q -U postgres -d drso_fixture && break; sleep 1; done
version="$("$ENGINE" exec "$NAME" psql -X -U postgres -d drso_fixture -Atqc 'show server_version_num')"
[[ "$version" == 170006 ]] || { echo 'RUNNER_FAIL|reason=postgres_version_mismatch' >&2; exit 3; }

apply_sql(){ "$ENGINE" exec -i "$NAME" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$1"; }
apply_sql "$TESTS/fixture-drso-disponibilidades.sql" >/dev/null
apply_sql "$ROOT/supabase/manual/20261224_drso_publicacao_preflight.sql" >/dev/null
apply_sql "$ROOT/supabase/manual/20261224_drso_disponibilidades.sql" >/dev/null
apply_sql "$ROOT/supabase/manual/20261229_drso_prevar_preflight.sql" >/dev/null
apply_sql "$ROOT/supabase/manual/20261229_drso_prevar_fechamento.sql" >/dev/null
"$ENGINE" exec "$NAME" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "INSERT INTO public.drso_voluntarios(escala_id,policial_id,status) VALUES ('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','selecionado'); UPDATE public.drso_escalas SET status='fechada',fechada_em='2026-12-01 09:15:00+00',fechada_por='10000000-0000-4000-8000-000000000001' WHERE id='20000000-0000-4000-8000-000000000004'; INSERT INTO public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas) VALUES ('20000000-0000-4000-8000-000000000007',date '2042-01-10',time '06:00',time '12:00',1),('20000000-0000-4000-8000-000000000008',date '2043-01-10',time '06:00',time '12:00',1); INSERT INTO public.drso_voluntarios(escala_id,policial_id,status) VALUES ('20000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000002','selecionado'),('20000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000001','selecionado'); UPDATE public.drso_escalas SET status='fechada',fechada_em='2026-12-02 09:15:00+00',fechada_por='10000000-0000-4000-8000-000000000001' WHERE id='20000000-0000-4000-8000-000000000008'; UPDATE public.drso_escalas SET status='fechada' WHERE id='20000000-0000-4000-8000-000000000007';" >/dev/null
apply_sql "$ROOT/supabase/manual/20261229_drso_var_auditoria_preflight.sql"
apply_sql "$ROOT/supabase/manual/20261229_drso_var_auditoria.sql" >/dev/null
"$ENGINE" exec "$NAME" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "INSERT INTO public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas) VALUES ('21000000-0000-4000-8000-000000000101',date '2060-01-10',time '06:00',time '12:00',1),('21000000-0000-4000-8000-000000000102',date '2060-01-10',time '17:00',time '23:00',1); INSERT INTO public.drso_voluntarios(escala_id,policial_id,status,origem) VALUES ('21000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000001','selecionado','direto'),('21000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000001','selecionado','direto')" >/dev/null
conflict_report="$(apply_sql "$ROOT/supabase/manual/20261230_drso_selecao_unica_dia_preflight.sql")"
[[ "$conflict_report" == *'10000000-0000-4000-8000-000000000001'* && "$conflict_report" == *'2060-01-10'* ]] || { echo 'RUNNER_FAIL|reason=historical_conflict_preflight_not_reported' >&2; exit 19; }
if apply_sql "$ROOT/supabase/manual/20261230_drso_selecao_unica_dia.sql" >/dev/null 2>&1; then
  echo 'RUNNER_FAIL|reason=migration_accepted_historical_conflict' >&2; exit 19
fi
conflict_preserved="$($ENGINE exec "$NAME" psql -X -U postgres -d drso_fixture -Atqc "select count(*) from public.drso_voluntarios where escala_id in ('21000000-0000-4000-8000-000000000101','21000000-0000-4000-8000-000000000102') and status='selecionado'")"
[[ "$conflict_preserved" == 2 ]] || { echo 'RUNNER_FAIL|reason=historical_preflight_mutated_records' >&2; exit 19; }
"$ENGINE" exec "$NAME" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "DELETE FROM public.drso_voluntarios WHERE escala_id IN ('21000000-0000-4000-8000-000000000101','21000000-0000-4000-8000-000000000102'); DELETE FROM public.drso_escalas WHERE id IN ('21000000-0000-4000-8000-000000000101','21000000-0000-4000-8000-000000000102')" >/dev/null
echo 'DRSO_SINGLE_DAY_PREFLIGHT|status=PASS|historical_conflict=reported|migration=blocked|records=preserved'
apply_sql "$ROOT/supabase/manual/20261230_drso_selecao_unica_dia_preflight.sql"
"$ENGINE" exec "$NAME" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "SET application_name='drso_selection_lock_timeout'; BEGIN; UPDATE public.drso_voluntarios SET atualizado_em=atualizado_em WHERE false; SELECT pg_sleep(6); COMMIT" >/dev/null 2>&1 & lock_holder=$!
lock_holder_sleep=0
for _ in $(seq 1 50); do
  lock_holder_sleep="$($ENGINE exec "$NAME" psql -X -U postgres -d drso_fixture -Atqc "select count(*) from pg_stat_activity where application_name='drso_selection_lock_timeout' and wait_event='PgSleep'")"
  [[ "$lock_holder_sleep" == 1 ]] && break
  sleep 0.1
done
[[ "$lock_holder_sleep" == 1 ]] || { echo 'RUNNER_FAIL|reason=lock_timeout_holder_not_ready' >&2; exit 18; }
lock_result="$(apply_sql "$ROOT/supabase/manual/20261230_drso_selecao_unica_dia.sql" 2>&1 || true)"
[[ "$lock_result" == *'canceling statement due to lock timeout'* ]] || { echo 'RUNNER_FAIL|reason=migration_lock_timeout_not_enforced' >&2; exit 18; }
wait "$lock_holder" || { echo 'RUNNER_FAIL|reason=lock_timeout_holder_failed' >&2; exit 18; }
echo 'DRSO_SINGLE_DAY_CUTOVER_LOCK|status=PASS|lock_timeout=5s|writes_drained=true'
apply_sql "$ROOT/supabase/manual/20261230_drso_selecao_unica_dia.sql" >/dev/null
apply_sql "$ROOT/supabase/manual/20261230_drso_selecao_unica_dia_postcheck.sql"
apply_sql "$ROOT/supabase/manual/20261229_drso_var_auditoria_postcheck.sql"
apply_sql "$TESTS/assert-drso-var-lifecycle.sql"
apply_sql "$TESTS/assert-drso-var-audit-atomicity.sql"
apply_sql "$TESTS/assert-drso-single-selection-day.sql"

"$ENGINE" exec "$NAME" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "INSERT INTO public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas) VALUES ('21000000-0000-4000-8000-000000000011',date '2064-01-10',time '06:00',time '12:00',1),('21000000-0000-4000-8000-000000000012',date '2064-01-10',time '17:00',time '23:00',1),('21000000-0000-4000-8000-000000000013',date '2065-01-10',time '06:00',time '12:00',1),('21000000-0000-4000-8000-000000000014',date '2065-01-10',time '17:00',time '23:00',1),('21000000-0000-4000-8000-000000000015',date '2066-01-10',time '06:00',time '12:00',1),('21000000-0000-4000-8000-000000000016',date '2066-01-10',time '17:00',time '23:00',1); INSERT INTO public.drso_voluntarios(escala_id,policial_id,status,origem) VALUES ('21000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001','voluntario','voluntariado'),('21000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000001','voluntario','voluntariado'),('21000000-0000-4000-8000-000000000013','10000000-0000-4000-8000-000000000001','voluntario','voluntariado'),('21000000-0000-4000-8000-000000000014','10000000-0000-4000-8000-000000000001','voluntario','voluntariado'),('21000000-0000-4000-8000-000000000015','10000000-0000-4000-8000-000000000001','voluntario','voluntariado'),('21000000-0000-4000-8000-000000000016','10000000-0000-4000-8000-000000000001','voluntario','voluntariado')" >/dev/null
run_same_day_case(){
  local isolation="$1" tag="$2" first_scale="$3" second_scale="$4" winner_pid waiter_pid first_sleep second_wait same_day_count
  local winner_app="drso_${tag}_winner" waiter_app="drso_${tag}_waiter"
  "$ENGINE" exec "$NAME" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "SET application_name='${winner_app}'; BEGIN; SELECT public.selecionar_vinculo_drso_v1('${first_scale}',(SELECT id FROM public.drso_voluntarios WHERE escala_id='${first_scale}'),true,'10000000-0000-4000-8000-000000000002'); SELECT pg_sleep(1.5); COMMIT" >/dev/null 2>&1 & winner_pid=$!
  first_sleep=0
  for _ in $(seq 1 50); do
    first_sleep="$($ENGINE exec "$NAME" psql -X -U postgres -d drso_fixture -Atqc "select count(*) from pg_stat_activity where application_name='${winner_app}' and wait_event='PgSleep'")"
    [[ "$first_sleep" == 1 ]] && break
    sleep 0.1
  done
  [[ "$first_sleep" == 1 ]] || { echo "RUNNER_FAIL|reason=${tag}_winner_lock_not_held" >&2; return 24; }
  "$ENGINE" exec "$NAME" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "SET application_name='${waiter_app}'; BEGIN ISOLATION LEVEL ${isolation}; SELECT count(*) FROM public.drso_voluntarios WHERE escala_id IN ('${first_scale}','${second_scale}'); SELECT public.selecionar_vinculo_drso_v1('${second_scale}',(SELECT id FROM public.drso_voluntarios WHERE escala_id='${second_scale}'),true,'10000000-0000-4000-8000-000000000002'); COMMIT" >/dev/null 2>&1 & waiter_pid=$!
  second_wait=0
  for _ in $(seq 1 50); do
    second_wait="$($ENGINE exec "$NAME" psql -X -U postgres -d drso_fixture -Atqc "select count(*) from pg_stat_activity where application_name='${waiter_app}' and wait_event='advisory'")"
    [[ "$second_wait" == 1 ]] && break
    sleep 0.1
  done
  [[ "$second_wait" == 1 ]] || { echo "RUNNER_FAIL|reason=${tag}_transaction_did_not_wait_for_person_lock" >&2; return 25; }
  wait "$winner_pid" || { echo "RUNNER_FAIL|reason=${tag}_winner_failed" >&2; return 26; }
  wait "$waiter_pid" || true
  same_day_count="$($ENGINE exec "$NAME" psql -X -U postgres -d drso_fixture -Atqc "select count(*) from public.drso_voluntarios where policial_id='10000000-0000-4000-8000-000000000001' and status='selecionado' and escala_id in ('${first_scale}','${second_scale}')")"
  [[ "$same_day_count" == 1 ]] || { echo "RUNNER_FAIL|reason=${tag}_concurrent_double_selection" >&2; return 27; }
  echo "DRSO_SAME_DAY_CONCURRENCY|isolation=${isolation}|status=PASS|successful_selections=1|person_lock=observed|different_hours=true"
}
run_same_day_case 'READ COMMITTED' read_committed '21000000-0000-4000-8000-000000000011' '21000000-0000-4000-8000-000000000012'
run_same_day_case 'REPEATABLE READ' repeatable_read '21000000-0000-4000-8000-000000000013' '21000000-0000-4000-8000-000000000014'
run_same_day_case 'SERIALIZABLE' serializable '21000000-0000-4000-8000-000000000015' '21000000-0000-4000-8000-000000000016'
echo 'DRSO_VAR_LIFECYCLE_INTEGRATION|status=PASS|postgresql=17.6|network=none|pgdata=tmpfs'
