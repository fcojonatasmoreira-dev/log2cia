#!/usr/bin/env bash
set -euo pipefail
umask 077

container="$1"
admin_role="$2"
database="$3"
root="$(cd "$(dirname "$0")/../.." && pwd)"
diagnostic="$root/tests/postgres/diagnose-banco-horas-estorno-failure.py"
emit_failure() {
  local condition=$1
  shift
  trap - ERR
  python3 "$diagnostic" estorno_concurrency "$condition" "$@"
  exit 1
}
[[ "$container" == log2cia-restore-* && "$database" =~ ^log2cia_restore_[0-9]{8}T[0-9]{6}Z_[0-9]+$ ]] || emit_failure restore_target_guard
network="$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$container")"
[[ "$network" == none ]] || emit_failure network_isolation
err_a="$(mktemp /dev/shm/bh-estorno-race-a.XXXXXX)"
err_b="$(mktemp /dev/shm/bh-estorno-race-b.XXXXXX)"
err_main="$(mktemp /dev/shm/bh-estorno-race-main.XXXXXX)"
cleanup() {
  local rc=$?
  podman exec "$container" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$admin_role" -d "$database" \
    -c 'DROP TRIGGER IF EXISTS bh_estorno_homolog_delay ON public.banco_horas_folgas_estornos; DROP FUNCTION IF EXISTS public.bh_estorno_homolog_delay_v1()' >/dev/null 2>&1 || true
  if (( rc == 0 )); then
    rm -f "$err_a" "$err_b" "$err_main"
  else
    printf 'BH_FOLGA_ESTORNO_CONCURRENCY_HELD|diagnostics=tmpfs|err_a=%s|err_b=%s|err_main=%s\n' \
      "$err_a" "$err_b" "$err_main"
  fi
}
trap cleanup EXIT
on_error() {
  local rc=$?
  local line=${BASH_LINENO[0]:-0}
  trap - ERR
  printf 'BH_ESTORNO_SHELL_FAILURE|line=%s|exit=%s\n' "$line" "$rc" >>"$err_main"
  python3 "$diagnostic" estorno_concurrency command_failed "$err_main" "$err_a" "$err_b"
  exit "$rc"
}
trap on_error ERR

psql_scalar() {
  podman exec "$container" psql -X -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$admin_role" -d "$database" -c "$1" 2>>"$err_main"
}

master="$(psql_scalar "SELECT id FROM public.policiais WHERE lower(btrim(role))='master' ORDER BY id LIMIT 1")"
policial="$(psql_scalar "SELECT u.policial_id FROM public.banco_horas_folgas_unidades u WHERE u.situacao='disponivel' AND NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas r WHERE r.folga_unidade_id=u.id AND r.situacao IN ('reservada','consumida')) ORDER BY u.id LIMIT 1")"
[[ -n "$master" && -n "$policial" ]] || emit_failure fixture_unavailable "$err_main"

movement="$(psql_scalar "SELECT (public.registrar_utilizacao_folga_banco_horas_v2('$policial',DATE '2026-12-23',10,NULL,NULL,'homologacao concorrencia sintetica','$master')).id")"
[[ "$movement" =~ ^[0-9a-f-]{36}$ ]] || emit_failure movement_setup "$err_main"

podman exec "$container" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$admin_role" -d "$database" \
  -c "CREATE FUNCTION public.bh_estorno_homolog_delay_v1() RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN PERFORM pg_catalog.pg_sleep(0.8); RETURN NEW; END; \$\$; CREATE TRIGGER bh_estorno_homolog_delay BEFORE INSERT ON public.banco_horas_folgas_estornos FOR EACH ROW EXECUTE FUNCTION public.bh_estorno_homolog_delay_v1()" >/dev/null 2>>"$err_main"

race_sql="SELECT (public.estornar_utilizacao_folga_banco_horas_v1('$master','master','$movement','concorrencia sintetica')).id"
podman exec "$container" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$admin_role" -d "$database" -c "$race_sql" >/dev/null 2>"$err_a" & pid_a=$!
podman exec "$container" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$admin_role" -d "$database" -c "$race_sql" >/dev/null 2>"$err_b" & pid_b=$!
if wait "$pid_a"; then status_a=0; else status_a=$?; fi
if wait "$pid_b"; then status_b=0; else status_b=$?; fi

if ! { [[ "$status_a" == 0 && "$status_b" != 0 && "$(rg -c 'BH_FOLGA_ESTORNO_JA_REALIZADO' "$err_b" || true)" == 1 ]] ||
       [[ "$status_b" == 0 && "$status_a" != 0 && "$(rg -c 'BH_FOLGA_ESTORNO_JA_REALIZADO' "$err_a" || true)" == 1 ]]; }; then
  emit_failure expected_one_success_one_duplicate "$err_a" "$err_b" "$err_main"
fi

post="$(psql_scalar "SELECT ((SELECT count(*)=1 FROM public.banco_horas_folgas_estornos e JOIN public.banco_horas_folgas_unidades u ON u.id=e.folga_unidade_id WHERE e.movimentacao_original_id='$movement' AND u.situacao='disponivel') AND NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas a WHERE a.movimentacao_id='$movement' OR a.folga_unidade_id=(SELECT folga_unidade_id FROM public.banco_horas_movimentacoes WHERE id='$movement')))::text")"
[[ "$post" == true ]] || emit_failure single_audit_or_unit_not_restored "$err_main"

# Dois INSERTs concorrentes tentam consumir a unidade recém-estornada. A
# chave primária da tabela ativa deve deixar somente um ciclo vigente.
unit="$(psql_scalar "SELECT folga_unidade_id FROM public.banco_horas_movimentacoes WHERE id='$movement'")"
policial="$(psql_scalar "SELECT policial_id FROM public.banco_horas_folgas_unidades WHERE id='$unit'")"
duplicate_use_sql="BEGIN; SELECT pg_catalog.set_config('log2cia.bh_actor_id','$master',true); SELECT pg_catalog.set_config('log2cia.bh_actor_role','master',true); SELECT pg_catalog.set_config('log2cia.bh_origin','rpc_utilizacao_folga_v2',true); INSERT INTO public.banco_horas_movimentacoes (policial_id,tipo,horas,quantidade_folgas,horas_servico,descricao,data_referencia,registrado_por,folga_unidade_id) VALUES ('$policial','utilizacao_folga',0,1,10,'corrida sintetica de consumo duplicado',DATE '2026-12-23','$master','$unit'); UPDATE public.banco_horas_folgas_unidades SET situacao='utilizada',situacao_em=pg_catalog.clock_timestamp(),situacao_por='$master',motivo_situacao='Corrida sintetica de consumo duplicado' WHERE id='$unit' AND situacao='disponivel'; COMMIT"
podman exec "$container" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$admin_role" -d "$database" -c "$duplicate_use_sql" >/dev/null 2>"$err_a" & use_pid_a=$!
podman exec "$container" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$admin_role" -d "$database" -c "$duplicate_use_sql" >/dev/null 2>"$err_b" & use_pid_b=$!
if wait "$use_pid_a"; then use_status_a=0; else use_status_a=$?; fi
if wait "$use_pid_b"; then use_status_b=0; else use_status_b=$?; fi
if ! { [[ "$use_status_a" == 0 && "$use_status_b" != 0 && "$(rg -c 'BH_FOLGA_UNIDADE_JA_UTILIZADA' "$err_b" || true)" == 1 ]] ||
       [[ "$use_status_b" == 0 && "$use_status_a" != 0 && "$(rg -c 'BH_FOLGA_UNIDADE_JA_UTILIZADA' "$err_a" || true)" == 1 ]]; }; then
  emit_failure concurrent_duplicate_consumption "$err_a" "$err_b" "$err_main"
fi
next_movement="$(psql_scalar "SELECT id FROM public.banco_horas_movimentacoes WHERE folga_unidade_id='$unit' AND tipo='utilizacao_folga' AND id<>'$movement' ORDER BY created_at DESC,id DESC LIMIT 1")"
active_use="$(psql_scalar "SELECT (count(*)=1 AND min(movimentacao_id::text)='$next_movement' AND bool_and(policial_id='$policial'))::text FROM public.banco_horas_folgas_utilizacoes_ativas WHERE folga_unidade_id='$unit'")"
[[ "$next_movement" =~ ^[0-9a-f-]{36}$ && "$active_use" == true ]] || emit_failure concurrent_duplicate_consumption_state "$err_a" "$err_b" "$err_main"
psql_scalar "SELECT (public.estornar_utilizacao_folga_banco_horas_v1('$master','master','$next_movement','limpeza sintetica do teste de consumo concorrente')).id" >/dev/null
reuse_state="$(psql_scalar "SELECT (u.situacao='disponivel' AND NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas a WHERE a.folga_unidade_id=u.id))::text FROM public.banco_horas_folgas_unidades u WHERE u.id='$unit'")"
[[ "$reuse_state" == true ]] || emit_failure concurrent_duplicate_consumption_cleanup "$err_main"

# O segundo cenário disputa o lock por policial entre estorno e criação de
# reserva da mesma unidade. Se a reserva chegar antes, ela deve falhar porque
# a unidade ainda está utilizada; se chegar depois, ela reserva a unidade já
# devolvida. Os dois resultados são válidos, sem estado parcial.
movement="$(psql_scalar "SELECT (public.registrar_utilizacao_folga_banco_horas_v2('$policial',DATE '2026-12-23',10,NULL,NULL,'homologacao disputa estorno reserva','$master')).id")"
unit="$(psql_scalar "SELECT folga_unidade_id FROM public.banco_horas_movimentacoes WHERE id='$movement' AND tipo='utilizacao_folga'")"
[[ "$movement" =~ ^[0-9a-f-]{36}$ && "$unit" =~ ^[0-9a-f-]{36}$ ]] || {
  emit_failure reservation_race_setup "$err_main"
}
reserve_sql="SELECT (public.solicitar_dispensa_folga_banco_horas_v1('$policial','$unit',12,DATE '2026-12-24','A',NULL,'corrida sintetica contra estorno',NULL)).id"
estorno_sql="SELECT (public.estornar_utilizacao_folga_banco_horas_v1('$master','master','$movement','corrida sintetica contra reserva')).id"
podman exec "$container" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$admin_role" -d "$database" -c "$estorno_sql" >/dev/null 2>"$err_a" & estorno_pid=$!
podman exec "$container" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$admin_role" -d "$database" -c "$reserve_sql" >/dev/null 2>"$err_b" & reserve_pid=$!
if wait "$estorno_pid"; then estorno_status=0; else estorno_status=$?; fi
if wait "$reserve_pid"; then reserve_status=0; else reserve_status=$?; fi
[[ "$estorno_status" == 0 ]] || emit_failure estorno_lost_reservation_race "$err_a" "$err_main"
if [[ "$reserve_status" != 0 ]] && ! rg -q 'FOLGA_INDISPONIVEL' "$err_b"; then
  emit_failure unexpected_reservation_race_error "$err_b" "$err_main"
fi
if [[ "$reserve_status" == 0 ]]; then
  state="$(psql_scalar "SELECT (u.situacao='reservada' AND r.situacao='reservada' AND NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas a WHERE a.folga_unidade_id=u.id))::text FROM public.banco_horas_folgas_unidades u JOIN public.banco_horas_folgas_reservas r ON r.folga_unidade_id=u.id WHERE u.id='$unit' AND r.situacao IN ('reservada','consumida')")"
else
  state="$(psql_scalar "SELECT (u.situacao='disponivel' AND NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas r WHERE r.folga_unidade_id=u.id AND r.situacao IN ('reservada','consumida')) AND NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas a WHERE a.folga_unidade_id=u.id))::text FROM public.banco_horas_folgas_unidades u WHERE u.id='$unit'")"
fi
[[ "$state" == true ]] || emit_failure reservation_race_inconsistent_state "$err_a" "$err_b" "$err_main"
balance="$(psql_scalar "SELECT ((SELECT coalesce(sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END),0) FROM public.banco_horas_movimentacoes m WHERE m.policial_id='$policial') + (SELECT count(*) FROM public.banco_horas_folgas_estornos e JOIN public.banco_horas_movimentacoes m ON m.id=e.movimentacao_original_id WHERE m.policial_id='$policial') = (SELECT count(*) FROM public.banco_horas_folgas_unidades u WHERE u.policial_id='$policial' AND u.situacao IN ('disponivel','reservada')))::text")"
[[ "$balance" == true ]] || emit_failure ledger_unit_balance "$err_main"
echo 'BH_FOLGA_ESTORNO_CONCURRENCY|status=PASS|duplicate_estorno_race=blocked|duplicate_use_race=blocked|reservation_race=serialized|no_partial_state=ok'
