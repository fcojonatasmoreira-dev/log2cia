#!/usr/bin/env bash
set -euo pipefail

container_name="${1:-log2cia-lic-notif-pg-test}"
raiz="$(cd "$(dirname "$0")/../.." && pwd)"
imagem="$(podman inspect --format '{{.Config.Image}}' "$container_name")"
modo_rede="$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$container_name")"
portas="$(podman port "$container_name" 5432/tcp 2>/dev/null || true)"

if [[ "$imagem" != *"postgres:17.6" || "$modo_rede" != "none" || -n "$portas" ]]; then
  printf 'Container rejeitado: exige PostgreSQL 17.6, rede none e nenhuma porta publicada.\n' >&2
  exit 2
fi
versao_num="$(podman exec "$container_name" psql -U postgres -d postgres -Atqc "select current_setting('server_version_num')::integer")"
if [[ "$versao_num" != "170006" ]]; then
  printf 'Container rejeitado: esperava server_version_num=170006, encontrei %s\n' "$versao_num" >&2
  exit 2
fi

banco="log2cia_licencas_notificacoes_test"
podman exec "$container_name" createdb -U postgres "$banco"
podman exec -i "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 < "$raiz/tests/postgres/fixture-licencas-notificacoes.sql"
podman exec -i "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 < "$raiz/supabase/manual/20261204_licencas_notificacoes.sql"
podman exec -i "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 < "$raiz/tests/postgres/assert-licencas-notificacoes.sql"
podman exec -i "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 < "$raiz/supabase/manual/20261202_notificacoes_marcar_lidas.sql"
podman exec -i "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 < "$raiz/tests/postgres/assert-notificacoes-marcar-lidas.sql"

# Duas transações concorrem pela mesma chave de evento/destinatário. A primeira
# mantém o índice reservado enquanto a segunda aguarda e resolve pelo índice.
comando="begin; insert into public.notificacoes_internas (destinatario_id,licenca_registro_id,licenca_evento_id,tipo,evento_chave) select '10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',min(id),'LICENCA_REGISTRO_CRIADO','TESTE:CONCORRENCIA' from public.licencas_eventos where registro_id='40000000-0000-4000-8000-000000000001' on conflict (destinatario_id,evento_chave) where evento_chave is not null do nothing; select pg_catalog.pg_sleep(1); commit;"
saida_a="$(mktemp /tmp/log2cia-lic-notif-concorrencia-a.XXXXXX)"
saida_b="$(mktemp /tmp/log2cia-lic-notif-concorrencia-b.XXXXXX)"
trap 'rm -f "$saida_a" "$saida_b"' EXIT
podman exec "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 -c "$comando" > "$saida_a" 2>&1 &
pid_a=$!
sleep 0.2
podman exec "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 -c "insert into public.notificacoes_internas (destinatario_id,licenca_registro_id,licenca_evento_id,tipo,evento_chave) select '10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',min(id),'LICENCA_REGISTRO_CRIADO','TESTE:CONCORRENCIA' from public.licencas_eventos where registro_id='40000000-0000-4000-8000-000000000001' on conflict (destinatario_id,evento_chave) where evento_chave is not null do nothing;" > "$saida_b" 2>&1 &
pid_b=$!
wait "$pid_a"
wait "$pid_b"
quantidade="$(podman exec "$container_name" psql -U postgres -d "$banco" -Atqc "select count(*) from public.notificacoes_internas where evento_chave='TESTE:CONCORRENCIA'")"
if [[ "$quantidade" != "1" ]]; then
  printf 'Falha: concorrência produziu %s notificações para a mesma chave.\n' "$quantidade" >&2
  exit 1
fi

# Duas chamadas concorrentes marcam o mesmo aviso; somente uma atualização
# deve alterar lida_em, sem conceder UPDATE à role service_role.
comando_rpc="begin; set role service_role; select public.notificacoes_marcar_lidas_v1('10000000-0000-4000-8000-000000000001',array['60000000-0000-4000-8000-000000000001'::uuid]); select pg_catalog.pg_sleep(1); commit;"
saida_rpc_a="$(mktemp /tmp/log2cia-marcar-lidas-a.XXXXXX)"
saida_rpc_b="$(mktemp /tmp/log2cia-marcar-lidas-b.XXXXXX)"
trap 'rm -f "$saida_a" "$saida_b" "$saida_rpc_a" "$saida_rpc_b"' EXIT
podman exec "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 -c "$comando_rpc" > "$saida_rpc_a" 2>&1 &
pid_rpc_a=$!
sleep 0.2
podman exec "$container_name" psql -U postgres -d "$banco" -v ON_ERROR_STOP=1 -c "set role service_role; select public.notificacoes_marcar_lidas_v1('10000000-0000-4000-8000-000000000001',array['60000000-0000-4000-8000-000000000001'::uuid]);" > "$saida_rpc_b" 2>&1 &
pid_rpc_b=$!
wait "$pid_rpc_a"
wait "$pid_rpc_b"
pendente="$(podman exec "$container_name" psql -U postgres -d "$banco" -Atqc "select count(*) from public.notificacoes_internas where id='60000000-0000-4000-8000-000000000001' and lida_em is null")"
if [[ "$pendente" != "0" ]]; then
  printf 'Falha: RPCs concorrentes não marcaram uma única notificação.\n' >&2
  cat "$saida_rpc_a" "$saida_rpc_b" >&2
  exit 1
fi
printf 'Validação Licenças/Notificações passou em PostgreSQL 17.6 descartável (%s).\n' "$container_name"
