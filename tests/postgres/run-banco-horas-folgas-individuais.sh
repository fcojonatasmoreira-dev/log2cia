#!/usr/bin/env bash
set -euo pipefail
umask 077

root="$(cd "$(dirname "$0")/../.." && pwd)"
container="log2cia-bh-folgas-test-$RANDOM-$$"
race_a_err="$(mktemp /dev/shm/log2cia-bh-folgas-race-a.XXXXXX.log)"
race_b_err="$(mktemp /dev/shm/log2cia-bh-folgas-race-b.XXXXXX.log)"
guard_lock_err="$(mktemp /dev/shm/log2cia-bh-guard-lock.XXXXXX.log)"
guard_install_err="$(mktemp /dev/shm/log2cia-bh-guard-install.XXXXXX.log)"
guard_reject_err="$(mktemp /dev/shm/log2cia-bh-guard-reject.XXXXXX.log)"
cleanup() {
  podman rm -f "$container" >/dev/null 2>&1 || true
  rm -f "$race_a_err" "$race_b_err" "$guard_lock_err" "$guard_install_err" "$guard_reject_err"
}
trap cleanup EXIT

podman run --detach --name "$container" --network none \
  --tmpfs /dev/shm:rw,size=512m,mode=1777 \
  --env POSTGRES_PASSWORD=bh-folgas-synthetic-only \
  --env PGDATA=/dev/shm/pgdata \
  docker.io/library/postgres:17.6 >/dev/null

ready=0
for _ in $(seq 1 60); do
  if podman exec "$container" pg_isready -U postgres -d postgres >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[[ "$ready" == 1 ]] || { echo 'BH_FOLGAS_TEST_FAILED|condition=postgres_not_ready'; exit 1; }

version="$(podman exec "$container" psql -U postgres -d postgres -Atqc 'show server_version_num')"
network="$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$container")"
pgdata="$(podman inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$container" | sed -n 's/^PGDATA=//p')"
published="$(podman port "$container")"
filesystem="$(podman exec "$container" sh -c 'df -T "$PGDATA" | tail -n 1 | tr -s " " | cut -d " " -f2')"
[[ "$version" == 170006 && "$network" == none && "$pgdata" == /dev/shm/pgdata && "$filesystem" == tmpfs && -z "$published" ]] || {
  echo 'BH_FOLGAS_TEST_FAILED|condition=isolation_or_postgres_version'; exit 1;
}

podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/tests/postgres/fixture-banco-horas-folgas-individuais.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261221_banco_horas_folgas_preflight.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261221_banco_horas_dispensa_aplicacao_escala.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261221_banco_horas_folgas_preflight.sql" >/dev/null

# DDL barrier: hold a legacy relational write open, start guard installation,
# and prove installation waits for that transaction to finish. No synthetic
# business state is read or printed.
guard_lock_sql="BEGIN; INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo,horas_solicitadas,data_servico,turno,justificativa) VALUES ('20000000-0000-4000-8000-000000000098','10000000-0000-4000-8000-000000000003','inclusao_horas',1,'2026-12-22','A','barreira DDL sintética'); SELECT pg_catalog.pg_sleep(2); COMMIT"
podman exec --env PGAPPNAME=bh_guard_writer "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$guard_lock_sql" >/dev/null 2>"$guard_lock_err" &
guard_lock_pid=$!
sleep 0.3
writer_active="$(podman exec "$container" psql -U postgres -d postgres -Atqc \
  "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE datname='postgres' AND application_name='bh_guard_writer' AND state='active'")"
[[ "$writer_active" == 1 ]] || {
  writer_error_code="$(rg -o 'ERROR: [A-Za-z0-9_ ]+' "$guard_lock_err" | head -n 1 || true)"
  echo "BH_FOLGAS_TEST_FAILED|condition=synthetic_writer_not_active_before_guard_ddl|writer=$writer_error_code"; exit 1;
}
guard_start="$(date +%s%N)"
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < "$root/supabase/manual/20261221_banco_horas_bloqueio_dispensa_folga_legada.sql" \
  >/dev/null 2>"$guard_install_err" &
guard_install_pid=$!
sleep 0.5
set +e
wait "$guard_lock_pid"; guard_lock_status=$?
wait "$guard_install_pid"; guard_install_status=$?
set -e
guard_elapsed_ms="$(( ($(date +%s%N) - guard_start) / 1000000 ))"
if [[ "$guard_lock_status" != 0 || "$guard_install_status" != 0 || "$guard_elapsed_ms" -lt 1400 ]]; then
  guard_error_code="$(rg -o 'BH_TRANSITION_GUARD_ABORT\|[a-z_]+' "$guard_install_err" | head -n 1 || true)"
  guard_sql_error="$(rg -o 'ERROR: [A-Za-z0-9_ ]+' "$guard_install_err" | head -n 1 || true)"
  guard_context="$(tail -n 4 "$guard_install_err" | tr '\n' ' ' | sed 's/[^A-Za-z0-9_ :.-]/?/g')"
  echo "BH_FOLGAS_TEST_FAILED|condition=guard_ddl_barrier|elapsed_ms=$guard_elapsed_ms|writer_exit=$guard_lock_status|guard_exit=$guard_install_status|guard=$guard_error_code|sql=$guard_sql_error|context=$guard_context"; exit 1
fi

guard_meta="$(podman exec "$container" psql -U postgres -d postgres -Atqc \
  "SELECT (t.tgdeferrable AND t.tginitdeferred AND t.tgenabled='O' AND p.prosecdef AND pg_catalog.pg_get_userbyid(p.proowner)='postgres' AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp'])::text FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid WHERE t.tgrelid='public.banco_horas_solicitacoes'::regclass AND t.tgname='bh_exigir_reserva_dispensa_folga_transicao_v1' AND NOT t.tgisinternal")"
[[ "$guard_meta" == "true" ]] || {
  echo "BH_FOLGAS_TEST_FAILED|condition=guard_security_metadata|observed=$guard_meta"; exit 1;
}
if podman exec "$container" psql -U postgres -d postgres -Atqc \
  "SELECT pg_catalog.has_function_privilege('anon','public.bh_exigir_reserva_dispensa_folga_transicao_v1()','EXECUTE') OR pg_catalog.has_function_privilege('authenticated','public.bh_exigir_reserva_dispensa_folga_transicao_v1()','EXECUTE') OR pg_catalog.has_function_privilege('service_role','public.bh_exigir_reserva_dispensa_folga_transicao_v1()','EXECUTE')" | rg -q '^t$'; then
  echo 'BH_FOLGAS_TEST_FAILED|condition=guard_function_acl'; exit 1
fi

# An old pending folga request without a same-transaction reservation must fail
# closed before M2 (its reservation relation is intentionally absent).
legacy_insert_sql="BEGIN; INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo,horas_solicitadas,data_servico,turno,justificativa,origem_dispensa,status) VALUES ('20000000-0000-4000-8000-000000000097','10000000-0000-4000-8000-000000000003','dispensa',12,'2026-12-23','A','legado sintético','folga','pendente'); SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 IMMEDIATE; COMMIT"
set +e
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$legacy_insert_sql" >/dev/null 2>"$guard_reject_err"
legacy_insert_status=$?
set -e
if [[ "$legacy_insert_status" == 0 ]] || ! rg -q 'BH_FOLGA_RESERVA_OBRIGATORIA' "$guard_reject_err"; then
  echo 'BH_FOLGAS_TEST_FAILED|condition=legacy_request_not_rejected_before_m2'; exit 1
fi

# A failed independent transaction cannot remove the committed guard.
set +e
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c 'BEGIN; CREATE TABLE public.bh_guard_failure_probe(id integer); SELECT 1/0; COMMIT' >/dev/null 2>/dev/null
guard_failure_status=$?
set -e
guard_present_after_failure="$(podman exec "$container" psql -U postgres -d postgres -Atqc \
  "SELECT count(*) FROM pg_catalog.pg_trigger WHERE tgrelid='public.banco_horas_solicitacoes'::regclass AND tgname='bh_exigir_reserva_dispensa_folga_transicao_v1' AND NOT tgisinternal")"
[[ "$guard_failure_status" != 0 && "$guard_present_after_failure" == 1 ]] || {
  echo 'BH_FOLGAS_TEST_FAILED|condition=guard_not_persistent_after_failed_transaction'; exit 1;
}

podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261221_banco_horas_folgas_individuais_reservas.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261221_banco_horas_folgas_preflight.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261221_banco_horas_folgas_poscheck.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/tests/postgres/assert-banco-horas-folgas-individuais.sql"
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261231_banco_horas_estorno_concessao_folga_preflight.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261231_banco_horas_estorno_concessao_folga.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261231_banco_horas_estorno_concessao_folga_poscheck.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/tests/postgres/assert-banco-horas-estorno-concessao-folga.sql" >/dev/null

podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  "INSERT INTO public.banco_horas_movimentacoes(id,policial_id,tipo,horas,quantidade_folgas,descricao,registrado_por) VALUES ('71000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000003','concessao_folga',0,1,'Concessão sintética concorrente','10000000-0000-4000-8000-000000000002')" >/dev/null
race_estorno="SELECT public.estornar_concessao_folga_banco_horas_v1('10000000-0000-4000-8000-000000000002','p1','71000000-0000-4000-8000-000000000010','corrida sintética')"
gate_sql="BEGIN; SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('10000000-0000-4000-8000-000000000003')); SELECT pg_catalog.pg_sleep(3); COMMIT"
podman exec --env PGAPPNAME=bh_estorno_gate "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$gate_sql" >/dev/null & estorno_gate_pid=$!
gate_ready=0
for _ in $(seq 1 30); do
  gate_state="$(podman exec "$container" psql -U postgres -d postgres -Atqc \
    "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='bh_estorno_gate' AND state='active' AND wait_event='PgSleep'")"
  if [[ "$gate_state" == 1 ]]; then gate_ready=1; break; fi
  sleep 0.1
done
[[ "$gate_ready" == 1 ]] || { echo 'BH_FOLGAS_TEST_FAILED|condition=reversal_race_gate_not_ready'; exit 1; }
set +e
podman exec --env PGAPPNAME=bh_estorno_race_a "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$race_estorno" >/dev/null 2>"$race_a_err" & estorno_a_pid=$!
podman exec --env PGAPPNAME=bh_estorno_race_b "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$race_estorno" >/dev/null 2>"$race_b_err" & estorno_b_pid=$!
both_waiting=0
for _ in $(seq 1 30); do
  waiters="$(podman exec "$container" psql -U postgres -d postgres -Atqc \
    "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name IN ('bh_estorno_race_a','bh_estorno_race_b') AND wait_event_type='Lock' AND wait_event='advisory'")"
  if [[ "$waiters" == 2 ]]; then both_waiting=1; break; fi
  sleep 0.1
done
if [[ "$both_waiting" != 1 ]]; then
  kill "$estorno_a_pid" "$estorno_b_pid" 2>/dev/null || true
  wait "$estorno_a_pid" 2>/dev/null || true
  wait "$estorno_b_pid" 2>/dev/null || true
  kill "$estorno_gate_pid" 2>/dev/null || true
  wait "$estorno_gate_pid" 2>/dev/null || true
  echo 'BH_FOLGAS_TEST_FAILED|condition=concurrent_reversal_calls_not_overlapped'; exit 1
fi
wait "$estorno_a_pid"; estorno_a_status=$?
wait "$estorno_b_pid"; estorno_b_status=$?
wait "$estorno_gate_pid"; estorno_gate_status=$?
set -e
if [[ "$estorno_gate_status" != 0 ]] \
  || ! { [[ "$estorno_a_status" == 0 && "$estorno_b_status" != 0 ]] || [[ "$estorno_b_status" == 0 && "$estorno_a_status" != 0 ]]; } \
  || ! { rg -q 'CONCESSAO_FOLGA_JA_ESTORNADA' "$race_a_err" || rg -q 'CONCESSAO_FOLGA_JA_ESTORNADA' "$race_b_err"; }; then
  echo 'BH_FOLGAS_TEST_FAILED|condition=concurrent_concession_reversal'; exit 1
fi

# The guard must reject the legacy path after M2 as well. A SECURITY DEFINER
# wrapper simulates the service_role API route's privileged insert path.
post_m2_legacy_sql="BEGIN; INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo,horas_solicitadas,data_servico,turno,justificativa,origem_dispensa,status) VALUES ('20000000-0000-4000-8000-000000000096','10000000-0000-4000-8000-000000000003','dispensa',12,'2026-12-24','A','legado após M2 sintético','folga','pendente'); SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 IMMEDIATE; COMMIT"
set +e
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$post_m2_legacy_sql" >/dev/null 2>"$guard_reject_err"
post_m2_insert_status=$?
set -e
if [[ "$post_m2_insert_status" == 0 ]] || ! rg -q 'BH_FOLGA_RESERVA_OBRIGATORIA' "$guard_reject_err"; then
  echo 'BH_FOLGAS_TEST_FAILED|condition=legacy_request_not_rejected_after_m2'; exit 1
fi

podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  "CREATE FUNCTION public.bh_guard_secdef_probe() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS \$\$ BEGIN INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo,horas_solicitadas,data_servico,turno,justificativa,origem_dispensa,status) VALUES ('20000000-0000-4000-8000-000000000095','10000000-0000-4000-8000-000000000003','dispensa',12,'2026-12-25','A','secdef sintético','folga','pendente'); END; \$\$; ALTER FUNCTION public.bh_guard_secdef_probe() OWNER TO postgres; GRANT EXECUTE ON FUNCTION public.bh_guard_secdef_probe() TO service_role" >/dev/null
set +e
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  'BEGIN; SET LOCAL ROLE service_role; SELECT public.bh_guard_secdef_probe(); SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 IMMEDIATE; COMMIT' >/dev/null 2>"$guard_reject_err"
secdef_status=$?
set -e
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  'DROP FUNCTION public.bh_guard_secdef_probe()' >/dev/null
if [[ "$secdef_status" == 0 ]] || ! rg -q 'BH_FOLGA_RESERVA_OBRIGATORIA' "$guard_reject_err"; then
  echo 'BH_FOLGAS_TEST_FAILED|condition=security_definer_bypass'; exit 1
fi

set +e
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  'SET ROLE service_role; ALTER TABLE public.banco_horas_solicitacoes DISABLE TRIGGER bh_exigir_reserva_dispensa_folga_transicao_v1' >/dev/null 2>"$guard_reject_err"
disable_trigger_status=$?
set -e
if [[ "$disable_trigger_status" == 0 ]] || ! rg -q 'permission denied|must be owner' "$guard_reject_err"; then
  echo 'BH_FOLGAS_TEST_FAILED|condition=service_role_disabled_guard'; exit 1
fi

race_grant_id='30000000-0000-4000-8000-000000000099'
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  "INSERT INTO public.banco_horas_movimentacoes(id,policial_id,tipo,horas,quantidade_folgas,descricao,registrado_por) VALUES ('$race_grant_id','10000000-0000-4000-8000-000000000003','concessao_folga',0,1,'Corrida sintética','10000000-0000-4000-8000-000000000002')" >/dev/null
race_unit_id="$(podman exec "$container" psql -U postgres -d postgres -Atqc \
  "SELECT id FROM public.banco_horas_folgas_unidades WHERE origem_movimentacao_uuid='$race_grant_id'")"
[[ -n "$race_unit_id" ]] || { echo 'BH_FOLGAS_TEST_FAILED|condition=race_unit_missing'; exit 1; }

race_sql_a="BEGIN; SELECT public.solicitar_dispensa_folga_banco_horas_v1('10000000-0000-4000-8000-000000000003','$race_unit_id',12,'2026-12-28','A',NULL,'corrida sintética A',NULL); SELECT pg_catalog.pg_sleep(1); COMMIT"
race_sql_b="SELECT public.solicitar_dispensa_folga_banco_horas_v1('10000000-0000-4000-8000-000000000003','$race_unit_id',12,'2026-12-29','B',NULL,'corrida sintética B',NULL)"
set +e
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$race_sql_a" >/dev/null 2>"$race_a_err" &
race_a_pid=$!
sleep 0.2
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$race_sql_b" >/dev/null 2>"$race_b_err" &
race_b_pid=$!
wait "$race_a_pid"; race_a_status=$?
wait "$race_b_pid"; race_b_status=$?
set -e
if [[ "$race_a_status" != 0 || "$race_b_status" == 0 ]] || ! rg -q 'FOLGA_INDISPONIVEL' "$race_b_err"; then
  echo 'BH_FOLGAS_TEST_FAILED|condition=concurrent_single_unit_reservation'; exit 1
fi

podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < "$root/supabase/manual/20261222_banco_horas_folga_selecao_flexivel.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < "$root/tests/postgres/assert-banco-horas-folga-selecao-flexivel.sql"

# M3 must serialize two requests that do not name a particular unit. A single
# synthetic grant can back only one request; the second must fail after the
# first commits its reservation.
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  "INSERT INTO public.policiais(id,role) VALUES ('10000000-0000-4000-8000-000000000005','policial')" >/dev/null
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  "SELECT public.conceder_folga_banco_horas_audit_v1('10000000-0000-4000-8000-000000000002','p1',pg_catalog.jsonb_build_object('policial_id','10000000-0000-4000-8000-000000000005','quantidade_folgas',1,'descricao','Corrida de solicitação sintética','data_referencia','2026-12-22'))" >/dev/null
null_race_a="BEGIN; SELECT public.solicitar_dispensa_folga_banco_horas_v1('10000000-0000-4000-8000-000000000005',NULL,12,'2026-12-31','A',NULL,'corrida sem unidade A',NULL); SELECT pg_catalog.pg_sleep(1); COMMIT"
null_race_b="SELECT public.solicitar_dispensa_folga_banco_horas_v1('10000000-0000-4000-8000-000000000005',NULL,12,'2027-01-01','B',NULL,'corrida sem unidade B',NULL)"
set +e
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$null_race_a" >/dev/null 2>"$race_a_err" & null_race_a_pid=$!
sleep 0.2
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$null_race_b" >/dev/null 2>"$race_b_err" & null_race_b_pid=$!
wait "$null_race_a_pid"; null_race_a_status=$?
wait "$null_race_b_pid"; null_race_b_status=$?
set -e
if [[ "$null_race_a_status" != 0 || "$null_race_b_status" == 0 ]] || ! rg -q 'FOLGA_INDISPONIVEL' "$race_b_err"; then
  echo 'BH_FOLGA_FLEX_FAILED|condition=concurrent_null_unit_reservation'; exit 1
fi

# Durações de dispensa permanecem exatas no deferimento; A+B é exclusivo do
# Banco de Horas, enquanto o fluxo por folga continua contabilizado por unidade.
podman exec "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
  "INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo,origem_dispensa,horas_solicitadas,data_servico,turno,justificativa) VALUES ('92000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','dispensa','banco_horas',8,'2026-12-23','A','registro legado sintético anterior à migration')" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < "$root/supabase/manual/20261223_banco_horas_dispensa_carga_turnos_preflight.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < "$root/supabase/manual/20261223_banco_horas_dispensa_carga_turnos.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < "$root/tests/postgres/assert-banco-horas-dispensa-carga-turnos.sql"
podman exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < "$root/supabase/manual/20261223_banco_horas_dispensa_carga_turnos_poscheck.sql" >/dev/null

echo 'BH_FOLGAS_POSTGRES17|status=PASS|sequence=dispensa_aplicacao+folgas_individuais+exact_dispensa_hours+available_grant_reversal|turno_A_B_AB=ok|custom_10_6=ok|exact_single_debit=ok|folga_unit_accounting=preserved|concurrent_reversal=serialized|network=none|pgdata=tmpfs'
