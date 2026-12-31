#!/usr/bin/env bash
set -euo pipefail

container_name="${1:-log2cia-permutas-fluxo2-pg}"
banco="${2:-log2cia_permutas_fluxo2}"
raiz="$(cd "$(dirname "$0")/../.." && pwd)"
imagem="$(podman inspect --format '{{.Config.Image}}' "$container_name")"
modo_rede="$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$container_name")"
portas="$(podman port "$container_name" 5432/tcp 2>/dev/null || true)"
[[ "$imagem" == *"postgres:17.6" && "$modo_rede" == "none" && -z "$portas" ]] || { echo "Container sintético PostgreSQL 17.6, sem rede e sem portas, obrigatório." >&2; exit 2; }
versao_num="$(podman exec "$container_name" psql -U postgres -d postgres -Atqc "select current_setting('server_version_num')::integer")"
[[ "$versao_num" == "170006" ]] || { echo "Versão rejeitada: esperava PostgreSQL 17.6 (170006), encontrei $versao_num." >&2; exit 2; }
psql_db() { local db="$1"; shift; podman exec -i "$container_name" psql -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
podman exec "$container_name" createdb -U postgres "$banco"

# Reconstrói somente a base sintética exigida pela migration atual. Não repete as asserções antigas.
for sql in \
  tests/postgres/fixture-permutas-schema.sql \
  supabase/manual/20261123_permutas_servico.sql \
  supabase/manual/20261123_permutas_motivo.sql \
  supabase/manual/20261123_permutas_concordancia_solicitante.sql \
  supabase/manual/20261124_permutas_mensagens_decisao.sql; do psql_db "$banco" < "$raiz/$sql"; done
psql_db "$banco" -c "insert into public.permutas_servico(id,tipo,status,solicitante_id,destinatario_id,motivo) values ('80000000-0000-4000-8000-000000000001','SUBSTITUICAO_SIMPLES','AGUARDANDO_ANALISE','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','Pendência preservada');"
for sql in \
  supabase/manual/20261124_notificacoes_permutas.sql \
  supabase/manual/20261124_permutas_notificacoes_reconciliacao.sql \
  supabase/manual/20261124_permutas_edicao_solicitante.sql \
  supabase/manual/20261124_presenca_master.sql \
  supabase/manual/20261124_permutas_cancelamento_solicitante.sql \
  tests/postgres/fixture-admin-bank.sql \
  supabase/manual/20261124_master_administracao_contas.sql \
  supabase/manual/20261124_notificacoes_banco_horas.sql \
  supabase/manual/20261125_permutas_controle_escala.sql \
  supabase/manual/20261125_permutas_notificacoes_reconciliacao_indice_parcial.sql \
  supabase/manual/20261223_permutas_retificacao_servico.sql \
  tests/postgres/preflight-permutas-dois-fluxos.sql \
  supabase/manual/20270101_permutas_dois_fluxos.sql \
  supabase/manual/20270101_permutas_dois_fluxos_postcheck.sql \
  tests/postgres/assert-permutas-dois-fluxos.sql \
  tests/postgres/assert-permutas-fluxo2-transitions.sql; do psql_db "$banco" < "$raiz/$sql"; done

psql_db "$banco" -c "insert into public.permutas_servico(id,tipo,status,solicitante_id,destinatario_id,motivo,fluxo) values ('94000000-0000-4000-8000-000000000001','SUBSTITUICAO_SIMPLES','AGUARDANDO_ESCALANTE','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','corrida aplicação',2); insert into public.permutas_servico_manifestacoes(id,permuta_id,policial_id,substituto_id,data_servico,turno,horario_inicio,horario_fim,descricao) values ('95000000-0000-4000-8000-000000000001','94000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','2028-02-04','A','08:00','16:00','corrida aplicação');"
saida_a="$(mktemp /tmp/log2cia-fluxo2-aplicar-a.XXXXXX)"
saida_b="$(mktemp /tmp/log2cia-fluxo2-aplicar-b.XXXXXX)"
trap 'rm -f "$saida_a" "$saida_b"' EXIT
set +e
podman exec "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 -c "set role service_role; begin; select id from public.permutas_servico where id='94000000-0000-4000-8000-000000000001' for update; select pg_sleep(1); select public.permutas_fluxo_aplicar_direto_v1('94000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000004'); commit;" >"$saida_a" 2>&1 & pid_a=$!
sleep 0.2
podman exec "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 -c "set role service_role; select public.permutas_fluxo_aplicar_direto_v1('94000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000004');" >"$saida_b" 2>&1
status_b=$?
wait "$pid_a"; status_a=$?
set -e
if [[ "$status_a" -ne 0 || "$status_b" -eq 0 ]] || ! grep -q 'A permuta não está aguardando aplicação direta pelo Escalante' "$saida_b"; then
  echo "Falha na disputa de aplicação concorrente (primeira=$status_a, segunda=$status_b)." >&2; exit 1
fi
psql_db "$banco" -c "do \$\$ begin if (select count(*) from public.permutas_servico_historico where permuta_id='94000000-0000-4000-8000-000000000001' and tipo_evento='APLICADA_DIRETO')<>1 then raise exception 'aplicação direta duplicada'; end if; end \$\$; select 'PERMUTAS_FLUXO2_CONCURRENCY|status=PASS';"

psql_db "$banco" -c "insert into public.permutas_servico(id,tipo,status,solicitante_id,destinatario_id,motivo,fluxo) values ('94000000-0000-4000-8000-000000000002','SUBSTITUICAO_SIMPLES','AGUARDANDO_ESCALANTE','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','corrida encaminhar/aplicar',2); insert into public.permutas_servico_manifestacoes(id,permuta_id,policial_id,substituto_id,data_servico,turno,horario_inicio,horario_fim,descricao) values ('95000000-0000-4000-8000-000000000002','94000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','2028-02-05','A','08:00','16:00','corrida encaminhar/aplicar');"
saida_encaminhar="$(mktemp /tmp/log2cia-fluxo2-encaminhar-a.XXXXXX)"
saida_aplicar_concorrente="$(mktemp /tmp/log2cia-fluxo2-aplicar-b.XXXXXX)"
saida_deferir="$(mktemp /tmp/log2cia-fluxo2-deferir-a.XXXXXX)"
saida_indeferir="$(mktemp /tmp/log2cia-fluxo2-indeferir-b.XXXXXX)"
trap 'rm -f "$saida_a" "$saida_b" "$saida_encaminhar" "$saida_aplicar_concorrente" "$saida_deferir" "$saida_indeferir"' EXIT
set +e
podman exec "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 -c "set role service_role; begin; select id from public.permutas_servico where id='94000000-0000-4000-8000-000000000002' for update; select pg_sleep(1); select public.permutas_fluxo_encaminhar_v1('94000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000004'); commit;" >"$saida_encaminhar" 2>&1 & pid_encaminhar=$!
sleep 0.2
podman exec "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 -c "set role service_role; select public.permutas_fluxo_aplicar_direto_v1('94000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000004');" >"$saida_aplicar_concorrente" 2>&1
status_aplicar_concorrente=$?
wait "$pid_encaminhar"; status_encaminhar=$?
set -e
if [[ "$status_encaminhar" -ne 0 || "$status_aplicar_concorrente" -eq 0 ]] || ! grep -q 'A permuta não está aguardando aplicação direta pelo Escalante' "$saida_aplicar_concorrente"; then
  echo "Falha na corrida de encaminhamento/aplicação direta (encaminhar=$status_encaminhar, aplicar=$status_aplicar_concorrente)." >&2; exit 1
fi
psql_db "$banco" -c "do \$\$ begin if (select status from public.permutas_servico where id='94000000-0000-4000-8000-000000000002')<>'AGUARDANDO_ANALISE' then raise exception 'encaminhamento concorrente não venceu'; end if; if (select count(*) from public.permutas_servico_historico where permuta_id='94000000-0000-4000-8000-000000000002' and tipo_evento='ENCAMINHADA_AO_OFICIAL')<>1 or exists(select 1 from public.permutas_servico_historico where permuta_id='94000000-0000-4000-8000-000000000002' and tipo_evento='APLICADA_DIRETO') then raise exception 'efeitos duplicados ou incompatíveis na corrida encaminhar/aplicar'; end if; end \$\$; select 'PERMUTAS_FLUXO2_FORWARD_APPLY_RACE|status=PASS';"

set +e
podman exec "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 -c "set role service_role; begin; select id from public.permutas_servico where id='94000000-0000-4000-8000-000000000002' for update; select pg_sleep(1); select public.permutas_servico_decidir_v2('94000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003',true,true,null,null,null); commit;" >"$saida_deferir" 2>&1 & pid_deferir=$!
sleep 0.2
podman exec "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 -c "set role service_role; select public.permutas_servico_decidir_v2('94000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003',false,true,null,null,null);" >"$saida_indeferir" 2>&1
status_indeferir=$?
wait "$pid_deferir"; status_deferir=$?
set -e
if [[ "$status_deferir" -ne 0 || "$status_indeferir" -eq 0 ]] || ! grep -q 'A permuta não está aguardando análise do Oficial' "$saida_indeferir"; then
  echo "Falha na corrida de deferimento/indeferimento (deferir=$status_deferir, indeferir=$status_indeferir)." >&2; exit 1
fi
psql_db "$banco" -c "do \$\$ begin if (select status from public.permutas_servico where id='94000000-0000-4000-8000-000000000002')<>'DEFERIDA' then raise exception 'resultado da corrida de decisão inconsistente'; end if; if (select count(*) from public.permutas_servico_historico where permuta_id='94000000-0000-4000-8000-000000000002' and tipo_evento in ('DEFERIDA','INDEFERIDA'))<>1 then raise exception 'decisões duplicadas'; end if; if (select count(*) from public.permutas_servico_escala where permuta_id='94000000-0000-4000-8000-000000000002')<>1 then raise exception 'escala pendente ausente ou duplicada'; end if; end \$\$; select 'PERMUTAS_FLUXO2_DECISION_RACE|status=PASS';"
