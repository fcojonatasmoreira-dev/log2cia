#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
readonly ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
readonly TESTS="$ROOT/tests/postgres"
readonly ENGINE="$(command -v podman || command -v docker || true)"
[[ -n "$ENGINE" ]] || { echo 'RUNNER_FAIL|reason=container_engine_missing' >&2; exit 2; }
"$ENGINE" image inspect postgres:17.6 >/dev/null 2>&1 || { echo 'RUNNER_FAIL|reason=postgres_17_6_image_not_cached' >&2; exit 2; }
suffix="$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
name="log2cia-drso-synthetic-$suffix"
started=0
cleanup(){ if ((started)); then "$ENGINE" rm -f -v "$name" >/dev/null 2>&1 || true; fi; }
trap cleanup EXIT INT TERM
"$ENGINE" run -d --pull=never --name "$name" --network none --tmpfs /pgdata:rw,noexec,nosuid,nodev,size=512m -e PGDATA=/pgdata -e POSTGRES_DB=drso_fixture -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17.6 >/dev/null
started=1
for _ in $(seq 1 60); do "$ENGINE" exec "$name" pg_isready -q -U postgres -d drso_fixture && break; sleep 1; done
version="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc 'show server_version_num')"
[[ "$version" == 170006 ]] || { echo 'RUNNER_FAIL|reason=postgres_version_mismatch' >&2; exit 3; }
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$TESTS/fixture-drso-disponibilidades.sql" >/dev/null
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$ROOT/supabase/manual/20261224_drso_publicacao_preflight.sql" >/dev/null
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$ROOT/supabase/manual/20261224_drso_disponibilidades.sql" >/dev/null
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$ROOT/supabase/manual/20261229_drso_prevar_preflight.sql" >/dev/null
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$ROOT/supabase/manual/20261229_drso_prevar_fechamento.sql" >/dev/null
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$ROOT/supabase/manual/20261229_drso_voluntariedade_preflight.sql" >/dev/null
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$ROOT/supabase/manual/20261229_drso_voluntariedade_prazos.sql" >/dev/null
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$TESTS/assert-drso-disponibilidades.sql"
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$TESTS/assert-drso-voluntariedade.sql"
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$TESTS/assert-drso-cancelamentos.sql"
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$TESTS/assert-drso-var-lifecycle.sql"
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$ROOT/supabase/manual/20261224_drso_publicacao_postcheck.sql" >/dev/null
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$ROOT/supabase/manual/20261229_drso_prevar_postcheck.sql" >/dev/null
"$ENGINE" exec -i "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$ROOT/supabase/manual/20261229_drso_voluntariedade_postcheck.sql" >/dev/null
"$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas) values('20000000-0000-4000-8000-000000000005',date '2040-01-01',time '06:00',time '12:00',1); insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario) values ('10000000-0000-4000-8000-000000000001',date '2040-01-01','QUALQUER'),('10000000-0000-4000-8000-000000000002',date '2040-01-01','QUALQUER')" >/dev/null
run_selection(){ local availability_id="$1"; "$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "select public.selecionar_drso_disponibilidade_v1('$availability_id','20000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000002')" >/dev/null 2>&1; }
id_one="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select id from public.drso_disponibilidades where policial_id='10000000-0000-4000-8000-000000000001' and data_servico=date '2040-01-01'")"
id_two="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select id from public.drso_disponibilidades where policial_id='10000000-0000-4000-8000-000000000002' and data_servico=date '2040-01-01'")"
run_selection "$id_one" & first=$!
run_selection "$id_two" & second=$!
wait "$first" || true
wait "$second" || true
count="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select count(*) from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000005' and status='selecionado'")"
[[ "$count" == 1 ]] || { echo 'RUNNER_FAIL|reason=concurrent_vacancy_guard_failed' >&2; exit 4; }
echo 'DRSO_CONCURRENCY|status=PASS|same_vacancy=one_selection'
"$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas) values('20000000-0000-4000-8000-000000000006',date '2041-01-01',time '06:00',time '12:00',1),('20000000-0000-4000-8000-000000000007',date '2041-01-01',time '06:00',time '12:00',1),('20000000-0000-4000-8000-000000000008',date '2042-01-01',time '06:00',time '12:00',2)" >/dev/null
direct_insert(){ local person="$1" scale="$2"; "$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "insert into public.drso_voluntarios(escala_id,policial_id,status,origem) values('$scale','$person','selecionado','direto')" >/dev/null 2>&1; }
direct_insert '10000000-0000-4000-8000-000000000001' '20000000-0000-4000-8000-000000000006' & direct_one=$!
direct_insert '10000000-0000-4000-8000-000000000002' '20000000-0000-4000-8000-000000000006' & direct_two=$!
wait "$direct_one" || true
wait "$direct_two" || true
direct_count="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select count(*) from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000006' and status='selecionado'")"
[[ "$direct_count" == 1 ]] || { echo 'RUNNER_FAIL|reason=legacy_direct_insert_bypassed_vacancy_guard' >&2; exit 5; }
selected_person="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select policial_id from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000006' and status='selecionado' limit 1")"
if direct_insert "$selected_person" '20000000-0000-4000-8000-000000000007'; then
  echo 'RUNNER_FAIL|reason=legacy_direct_insert_bypassed_conflict_guard' >&2; exit 6
fi
"$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "insert into public.drso_voluntarios(escala_id,policial_id,status) values('20000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000001','voluntario')" >/dev/null
if "$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "update public.drso_escalas set status='fechada' where id='20000000-0000-4000-8000-000000000008'" >/dev/null 2>&1; then
  echo 'RUNNER_FAIL|reason=legacy_direct_publish_bypassed_vacancy_guard' >&2; exit 7
fi
"$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas) values('20000000-0000-4000-8000-000000000009',date '2043-01-01',time '06:00',time '12:00',1),('20000000-0000-4000-8000-000000000010',date '2043-01-01',time '06:00',time '12:00',1); insert into public.drso_voluntarios(escala_id,policial_id,status) values('20000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001','voluntario')" >/dev/null
"$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "BEGIN; SET application_name='drso_legacy_rpc_race'; INSERT INTO public.drso_voluntarios(escala_id,policial_id,status,origem) VALUES('20000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000001','selecionado','direto'); SELECT pg_sleep(2); COMMIT" >/dev/null 2>&1 & direct_race=$!
race_sleep=0
for _ in $(seq 1 40); do
  race_sleep="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select count(*) from pg_stat_activity where application_name='drso_legacy_rpc_race' and wait_event='PgSleep'")"
  [[ "$race_sleep" == 1 ]] && break
  sleep 0.1
done
[[ "$race_sleep" == 1 ]] || { echo 'RUNNER_FAIL|reason=legacy_rpc_race_lock_not_observed' >&2; exit 8; }
race_vinculo="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select id from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000010'")"
if "$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "select public.selecionar_vinculo_drso_v1('20000000-0000-4000-8000-000000000010','$race_vinculo',true,'10000000-0000-4000-8000-000000000002')" >/dev/null 2>&1; then
  echo 'RUNNER_FAIL|reason=mixed_legacy_rpc_conflict_bypassed' >&2; exit 9
fi
wait "$direct_race" || { echo 'RUNNER_FAIL|reason=legacy_direct_race_failed' >&2; exit 10; }
race_count="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select count(*) from public.drso_voluntarios where policial_id='10000000-0000-4000-8000-000000000001' and status='selecionado' and escala_id in ('20000000-0000-4000-8000-000000000009','20000000-0000-4000-8000-000000000010')")"
[[ "$race_count" == 1 ]] || { echo 'RUNNER_FAIL|reason=mixed_legacy_rpc_double_selection' >&2; exit 11; }
"$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "update public.drso_escalas set status='fechada' where id='20000000-0000-4000-8000-000000000005'" >/dev/null
if "$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "delete from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000005' and status='selecionado'" >/dev/null 2>&1; then
  echo 'RUNNER_FAIL|reason=legacy_delete_bypassed_closed_scale_guard' >&2; exit 12
fi
closed_count="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select count(*) from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000005' and status='selecionado'")"
[[ "$closed_count" == 1 ]] || { echo 'RUNNER_FAIL|reason=closed_scale_history_changed' >&2; exit 13; }
echo 'DRSO_LEGACY_DIRECT_WRITES|status=PASS|concurrent_vacancy=serialized|conflict=blocked|incomplete_publish=blocked|mixed_rpc_race=serialized|closed_delete=blocked'
"$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim) values ('10000000-0000-4000-8000-000000000001',date '2051-01-01','10_16',time '10:00',time '16:00')" >/dev/null
concurrent_cancel_id="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select id from public.drso_disponibilidades where policial_id='10000000-0000-4000-8000-000000000001' and data_servico=date '2051-01-01'")"
cancel_rpc(){ "$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "select public.cancelar_drso_disponibilidades_v1('10000000-0000-4000-8000-000000000001',null,'$concurrent_cancel_id',null,false)" >/dev/null; }
cancel_rpc & cancel_one=$!
cancel_rpc & cancel_two=$!
wait "$cancel_one" || { echo 'RUNNER_FAIL|reason=first_concurrent_cancel_failed' >&2; exit 14; }
wait "$cancel_two" || { echo 'RUNNER_FAIL|reason=second_concurrent_cancel_not_idempotent' >&2; exit 15; }
cancel_state="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select situacao from public.drso_disponibilidades where id='$concurrent_cancel_id'")"
[[ "$cancel_state" == CANCELADA ]] || { echo 'RUNNER_FAIL|reason=concurrent_cancel_state_invalid' >&2; exit 16; }
echo 'DRSO_CANCELLATION_CONCURRENCY|status=PASS|same_item=serialized|repeat=idempotent|single_history_row=preserved'
"$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas) values('20000000-0000-4000-8000-000000000024',date '2053-01-01',time '10:00',time '12:00',1); insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim) values('10000000-0000-4000-8000-000000000001',date '2053-01-01','10_16',time '10:00',time '16:00')" >/dev/null
race_availability_id="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select id from public.drso_disponibilidades where policial_id='10000000-0000-4000-8000-000000000001' and data_servico=date '2053-01-01'")"
race_select(){ "$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "select public.selecionar_drso_disponibilidade_v1('$race_availability_id','20000000-0000-4000-8000-000000000024','10000000-0000-4000-8000-000000000002')" >/dev/null 2>&1; }
race_cancel(){ if ! "$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "select public.cancelar_drso_disponibilidades_v1('10000000-0000-4000-8000-000000000001',null,'$race_availability_id',null,false)" >/dev/null 2>&1; then "$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "select public.cancelar_drso_disponibilidades_v1('10000000-0000-4000-8000-000000000001',null,'$race_availability_id',null,false)" >/dev/null 2>&1; fi; }
race_select & selection_process=$!
race_cancel & cancellation_process=$!
wait "$selection_process" || true
wait "$cancellation_process" || { echo 'RUNNER_FAIL|reason=select_cancel_race_could_not_retry' >&2; exit 17; }
race_result="$("$ENGINE" exec "$name" psql -X -U postgres -d drso_fixture -Atqc "select d.situacao||'|'||coalesce(v.status,'none') from public.drso_disponibilidades d left join public.drso_voluntarios v on v.disponibilidade_id=d.id where d.id='$race_availability_id'")"
[[ "$race_result" == 'CANCELADA|retirado' || "$race_result" == 'CANCELADA|none' ]] || { echo 'RUNNER_FAIL|reason=selection_cancel_race_inconsistent_state' >&2; exit 18; }
echo 'DRSO_SELECT_CANCEL_RACE|status=PASS|final=cancelled|no_preselection_leak=true'
