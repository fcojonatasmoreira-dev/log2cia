#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# Runner sintético novo. Nunca executa migration, usa dados de produção,
# publica portas ou conecta ao Supabase. Requer imagem postgres:17.6 já local.
readonly IMAGE='postgres:17.6'
readonly DB='log2cia_bh_admin_rebuild_test'
readonly DB_ANEXOS='log2cia_bh_attachment_migration_test'
readonly ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
readonly FIXTURE="$ROOT/fixture-banco-horas-anexos.sql"
readonly ASSERTIONS="$ROOT/assert-banco-horas-anexos.sql"

if command -v docker >/dev/null 2>&1; then
  readonly ENGINE='docker'
elif command -v podman >/dev/null 2>&1; then
  readonly ENGINE='podman'
else
  echo 'RUNNER_FAIL|reason=container_engine_missing' >&2
  exit 2
fi
for f in "$FIXTURE" "$ASSERTIONS"; do
  [[ -r "$f" ]] || { echo 'RUNNER_FAIL|reason=test_file_missing' >&2; exit 2; }
done
"$ENGINE" image inspect "$IMAGE" >/dev/null 2>&1 || {
  echo 'RUNNER_FAIL|reason=postgres_17_6_image_not_cached|action=obtain_image_separately_then_retry' >&2
  exit 2
}

suffix="$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
container="log2cia-bh-attachments-synthetic-${suffix}"
started=0
cleanup() {
  if (( started )); then "$ENGINE" rm --force --volumes "$container" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT INT TERM

# --network none, sem -p/--publish; PGDATA em tmpfs próprio fora do VOLUME da imagem.
"$ENGINE" run --detach --name "$container" --pull=never \
  --network none \
  --tmpfs /pgdata:rw,noexec,nosuid,nodev,size=512m \
  --env PGDATA=/pgdata \
  --env POSTGRES_DB="$DB" \
  --env POSTGRES_HOST_AUTH_METHOD=trust \
  "$IMAGE" >/dev/null
started=1

inspect="$("$ENGINE" inspect --format '{{.HostConfig.NetworkMode}}|{{if .HostConfig.PortBindings}}{{len .HostConfig.PortBindings}}{{else}}0{{end}}' "$container")"
[[ "$inspect" == 'none|0' ]] || {
  echo 'RUNNER_FAIL|reason=isolation_assertion_failed' >&2
  exit 3
}
pgdata_fs="$("$ENGINE" exec "$container" sh -c "awk '\$2 == \"/pgdata\" {print \$3}' /proc/mounts")"
[[ "$pgdata_fs" == 'tmpfs' ]] || {
  echo 'RUNNER_FAIL|reason=pgdata_not_tmpfs' >&2
  exit 3
}

ready=0
for _ in $(seq 1 60); do
  if "$ENGINE" exec "$container" pg_isready -q -U postgres -d "$DB"; then ready=1; break; fi
  sleep 1
done
(( ready )) || { echo 'RUNNER_FAIL|reason=postgres_not_ready' >&2; exit 4; }

version="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -Atqc 'SHOW server_version_num')"
[[ "$version" == '170006' ]] || { echo 'RUNNER_FAIL|reason=postgres_version_not_17_6' >&2; exit 5; }

# Stream pelo stdin: nenhum caminho do host é presumido dentro do container.
# O fixture self-contained exige database específico, owner postgres e PG17.
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -f - < "$FIXTURE" >/dev/null
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -f - < "$ROOT/../../supabase/manual/20261224_banco_horas_idempotencia_tipos_solicitacao.sql" >/dev/null
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -f - < "$ROOT/assert-banco-horas-idempotency.sql"
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -f - < "$ROOT/../../supabase/manual/20261224_banco_horas_movimentacao_anexos_idempotencia.sql" >/dev/null
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -f - < "$ROOT/assert-banco-horas-movimentacao-anexos.sql"
"$ENGINE" exec "$container" createdb -U postgres "$DB_ANEXOS"
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 -f - < "$ROOT/fixture-banco-horas-anexo-migration.sql" >/dev/null
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 -f - < "$ROOT/../../supabase/manual/20261224_banco_horas_anexos_folga.sql" >/dev/null
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 -f - < "$ROOT/assert-banco-horas-anexo-migration.sql"
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 \
  -c "DROP POLICY banco_horas_comprovantes_deny_direct_client ON storage.objects; CREATE POLICY banco_horas_comprovantes_deny_direct_client ON storage.objects FOR ALL TO anon,authenticated USING(true) WITH CHECK(true)" >/dev/null
set +e
legacy_policy_error="$("$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 -f - < "$ROOT/../../supabase/manual/20261224_banco_horas_anexos_folga.sql" 2>&1)"
legacy_policy_rc=$?
set -e
if (( legacy_policy_rc == 0 )) || [[ "$legacy_policy_error" != *'policy existente de comprovantes incompatível'* ]]; then
  echo 'RUNNER_FAIL|reason=incompatible_legacy_storage_policy_not_rejected' >&2; exit 14
fi
preserved_after_rejection="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB_ANEXOS" -Atqc "select count(*) from public.banco_horas_solicitacao_anexos where id='40000000-0000-4000-8000-000000000001' and estado='DISPONIVEL'; select count(*) from storage.objects where id='60000000-0000-4000-8000-000000000001'; select polpermissive from pg_policy where polrelid='storage.objects'::regclass and polname='banco_horas_comprovantes_deny_direct_client'")"
[[ "$preserved_after_rejection" == $'1\n1\nt' ]] || { echo 'RUNNER_FAIL|reason=incompatible_policy_failure_changed_legacy_data' >&2; exit 15; }

# Reproduce o trigger efetivo preservado pelo ramo de adoção do PR #28:
# solicitação folga pendente existente, sem linha de anexo ou objeto Storage.
# A fixture instala explicitamente a definição legada observada em produção,
# pois a migration original do branch contém a correção e pode substituir a
# função quando executada fora do caminho histórico de adoção.
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 -f - >/dev/null <<'SQL'
CREATE OR REPLACE FUNCTION public.banco_horas_validar_anexo_pendente_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_tipo text; v_status text;
BEGIN
  IF TG_OP='UPDATE' THEN NEW.upload_token_expira_em:=greatest(OLD.upload_token_expira_em,NEW.upload_token_expira_em); END IF;
  IF TG_OP='UPDATE' AND NEW.solicitacao_id IS NOT DISTINCT FROM OLD.solicitacao_id
     AND NOT ((NEW.estado IN ('PENDENTE_UPLOAD','DISPONIVEL') AND OLD.estado IS DISTINCT FROM NEW.estado)
       OR (NEW.estado='PENDENTE_UPLOAD' AND OLD.estado='PENDENTE_UPLOAD'
           AND NEW.upload_token_expira_em IS DISTINCT FROM OLD.upload_token_expira_em)) THEN RETURN NEW; END IF;
  SELECT s.tipo::text,s.status::text INTO v_tipo,v_status FROM public.banco_horas_solicitacoes s WHERE s.id=NEW.solicitacao_id FOR UPDATE;
  IF NOT FOUND OR v_tipo IS DISTINCT FROM 'inclusao_horas' OR v_status IS DISTINCT FROM 'pendente' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ANEXO_SOLICITACAO_NAO_PENDENTE';
  END IF;
  RETURN NEW;
END $$;
SQL
set +e
legacy_folga_output="$("$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB_ANEXOS" \
  --set=ON_ERROR_STOP=1 --set=VERBOSITY=verbose -f - 2>&1 <<'SQL'
INSERT INTO public.banco_horas_solicitacao_anexos
  (id,solicitacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,estado,criado_por)
VALUES ('40000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000003',
  'fixture/folga-hotfix.pdf','folga.pdf','application/pdf',20,repeat('b',64),'PENDENTE_UPLOAD',
  '10000000-0000-4000-8000-000000000001');
SQL
  )"
legacy_folga_rc=$?
set -e
if (( legacy_folga_rc == 0 )) || [[ "$legacy_folga_output" != *'23514'* || "$legacy_folga_output" != *'ANEXO_SOLICITACAO_NAO_PENDENTE'* ]]; then
  echo "RUNNER_FAIL|reason=legacy_folga_trigger_reproduction_missing|psql_exit=$legacy_folga_rc" >&2
  printf '%s\n' "$legacy_folga_output" >&2
  exit 16
fi
orphan_state="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB_ANEXOS" -Atqc \
  "SELECT (SELECT count(*) FROM public.banco_horas_solicitacao_anexos WHERE solicitacao_id='20000000-0000-4000-8000-000000000003') || '|' || (SELECT count(*) FROM storage.objects WHERE name='fixture/folga-hotfix.pdf')")"
[[ "$orphan_state" == '0|0' ]] || { echo 'RUNNER_FAIL|reason=failed_reservation_left_orphan' >&2; exit 17; }

# O cenário anterior prova que uma policy incompatível é preservada e rejeitada.
# Recoloca a policy fixture homologada antes de testar o hotfix.
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 -c \
  "DROP POLICY banco_horas_comprovantes_deny_direct_client ON storage.objects; CREATE POLICY banco_horas_comprovantes_deny_direct_client ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated USING (bucket_id <> 'banco-horas-comprovantes') WITH CHECK (bucket_id <> 'banco-horas-comprovantes')" >/dev/null

# A migration nova substitui somente a função invoker e preserva o mesmo ID da
# solicitação já pendente. O objeto Storage sintético é criado só após a reserva.
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 -f - \
  < "$ROOT/../../supabase/manual/20261228_banco_horas_anexo_folga_trigger_hotfix.sql" >/dev/null
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 -c \
  "INSERT INTO public.banco_horas_solicitacao_anexos
      (id,solicitacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,estado,criado_por)
      VALUES ('40000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000003',
      'fixture/folga-hotfix.pdf','folga.pdf','application/pdf',20,repeat('b',64),'PENDENTE_UPLOAD',
      '10000000-0000-4000-8000-000000000001');
    INSERT INTO storage.objects VALUES
      ('60000000-0000-4000-8000-000000000003','banco-horas-comprovantes','fixture/folga-hotfix.pdf');
    UPDATE public.banco_horas_solicitacao_anexos SET estado='DISPONIVEL'
      WHERE id='40000000-0000-4000-8000-000000000003'" >/dev/null
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 -f - \
  < "$ROOT/assert-banco-horas-anexo-folga-hotfix.sql"

for rejected_request in 20000000-0000-4000-8000-000000000002 20000000-0000-4000-8000-000000000003; do
  if [[ "$rejected_request" == *0002 ]]; then
    "$ENGINE" exec "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 \
      -c "UPDATE public.banco_horas_solicitacoes SET status='pendente' WHERE id='$rejected_request'" >/dev/null
  else
    "$ENGINE" exec "$container" psql -X -U postgres -d "$DB_ANEXOS" -v ON_ERROR_STOP=1 \
      -c "UPDATE public.banco_horas_solicitacoes SET status='deferida' WHERE id='$rejected_request'" >/dev/null
  fi
  set +e
  rejected_output="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB_ANEXOS" \
    --set=ON_ERROR_STOP=1 --set=VERBOSITY=verbose -c \
    "INSERT INTO public.banco_horas_solicitacao_anexos (solicitacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,criado_por) VALUES ('$rejected_request','fixture/rejected-$rejected_request.pdf','rejected.pdf','application/pdf',8,repeat('f',64),'10000000-0000-4000-8000-000000000001')" 2>&1)"
  rejected_rc=$?
  set -e
  if (( rejected_rc == 0 )) || [[ "$rejected_output" != *'23514'* || "$rejected_output" != *'ANEXO_SOLICITACAO_NAO_PENDENTE'* ]]; then
    echo "RUNNER_FAIL|reason=non_pending_or_wrong_type_attachment_allowed|request=$rejected_request" >&2
    exit 18
  fi
done

"$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -c "INSERT INTO public.banco_horas_solicitacoes (id,policial_id,tipo,chave_idempotencia,hash_idempotencia,justificativa) VALUES ('20000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001','folga','50000000-0000-4000-8000-000000000011',repeat('a',64),'fixture idempotency')" >/dev/null
duplicate_output="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -c "INSERT INTO public.banco_horas_solicitacoes (id,policial_id,tipo,chave_idempotencia,hash_idempotencia,justificativa) VALUES ('20000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000001','folga','50000000-0000-4000-8000-000000000011',repeat('a',64),'fixture duplicate')" 2>&1 || true)"
[[ "$duplicate_output" == *"duplicate key value violates unique constraint"* ]] || { echo 'RUNNER_FAIL|reason=idempotency_unique_constraint_not_enforced' >&2; exit 8; }
"$ENGINE" exec -i "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -f - < "$ASSERTIONS" >/dev/null
expect_denied() {
  local label="$1" sql="$2" output rc
  set +e
  output="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" \
    --set=ON_ERROR_STOP=1 --set=VERBOSITY=verbose -c "$sql" 2>&1)"
  rc=$?
  set -e
  if (( rc == 0 )) || [[ "$output" != *'42501'* ]]; then
    echo "RUNNER_FAIL|reason=expected_permission_denial_missing|case=$label" >&2
    exit 6
  fi
}

expect_denied client_select "SET ROLE bh_fixture_authenticated; SELECT * FROM public.banco_horas_solicitacao_anexos"
expect_denied client_insert "SET ROLE bh_fixture_anon; INSERT INTO public.banco_horas_solicitacao_anexos (solicitacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,criado_por) VALUES ('20000000-0000-4000-8000-000000000001','fixture/denied.pdf','denied.pdf','application/pdf',8,repeat('c',64),'10000000-0000-4000-8000-000000000001')"
expect_denied service_update_protected "SET ROLE bh_fixture_service_role; UPDATE public.banco_horas_solicitacao_anexos SET sha256=repeat('d',64) WHERE id='40000000-0000-4000-8000-000000000001'"
expect_denied service_delete "SET ROLE bh_fixture_service_role; DELETE FROM public.banco_horas_solicitacao_anexos WHERE id='40000000-0000-4000-8000-000000000001'"

# Efeito de RLS isolado: concede SELECT temporariamente, confirma invisibilidade
# pela policy restrictive e revoga antes de encerrar o container descartável.
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -c 'GRANT SELECT ON public.banco_horas_solicitacao_anexos TO bh_fixture_authenticated' >/dev/null
visible="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -Atqc \
  'SET ROLE bh_fixture_authenticated; SELECT count(*) FROM public.banco_horas_solicitacao_anexos')"
[[ "$visible" == 0 ]] || { echo 'RUNNER_FAIL|reason=rls_did_not_filter_client_rows' >&2; exit 7; }
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -c 'REVOKE SELECT ON public.banco_horas_solicitacao_anexos FROM bh_fixture_authenticated' >/dev/null

# Corrida 1: o trigger do anexo obtém primeiro o lock da solicitação; a RPC
# espera e só decide depois do commit do anexo. Ambas as operações devem passar.
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -c "BEGIN; SET ROLE bh_fixture_service_role; SET application_name='bh_fixture_attachment_first'; UPDATE public.banco_horas_solicitacao_anexos SET estado='DISPONIVEL' WHERE id='40000000-0000-4000-8000-000000000001'; SELECT pg_sleep(2); COMMIT" >/dev/null 2>&1 &
first_pid=$!
wait_for_sleep_app() {
  local app="$1" found=0
  for _ in $(seq 1 40); do
  found="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -Atqc \
      "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='$app' AND wait_event='PgSleep'")"
    if [[ "$found" == 1 ]]; then return 0; fi
    sleep 0.1
  done
  return 1
}
wait_for_sleep_app bh_fixture_attachment_first || {
  echo 'RUNNER_FAIL|reason=attachment_first_lock_not_observed' >&2; exit 9;
}
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -c "SET ROLE bh_fixture_service_role; SELECT public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000001','deferida','fixture race','10000000-0000-4000-8000-000000000002')" >/dev/null
wait "$first_pid"
state="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -Atqc \
  "SELECT s.status || '|' || a.estado FROM public.banco_horas_solicitacoes s JOIN public.banco_horas_solicitacao_anexos a ON a.solicitacao_id=s.id WHERE s.id='20000000-0000-4000-8000-000000000001'")"
[[ "$state" == 'deferida|DISPONIVEL' ]] || {
  echo 'RUNNER_FAIL|reason=attachment_first_race_state_mismatch' >&2; exit 10;
}

# Corrida 2: RPC obtém primeiro o lock e decide; a atualização do anexo espera
# e deve falhar com a condição sintética de solicitação já não pendente.
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -c "INSERT INTO public.banco_horas_solicitacoes (id,policial_id,tipo,status,horas_solicitadas,data_servico,turno,justificativa) VALUES ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','inclusao_horas','pendente',1,DATE '2026-02-01','A','fixture race 2'); INSERT INTO public.banco_horas_solicitacao_anexos (id,solicitacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,estado,criado_por) VALUES ('40000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','fixture/second.pdf','second.pdf','application/pdf',8,repeat('e',64),'PENDENTE_UPLOAD','10000000-0000-4000-8000-000000000001')" >/dev/null
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -c "BEGIN; SET ROLE bh_fixture_service_role; SET application_name='bh_fixture_rpc_first'; SELECT public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000002','deferida','fixture race','10000000-0000-4000-8000-000000000002'); SELECT pg_sleep(2); COMMIT" >/dev/null 2>&1 &
second_pid=$!
wait_for_sleep_app bh_fixture_rpc_first || {
  echo 'RUNNER_FAIL|reason=rpc_first_lock_not_observed' >&2; exit 11;
}
set +e
race_output="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" \
  --set=ON_ERROR_STOP=1 --set=VERBOSITY=verbose \
  -c "SET ROLE bh_fixture_service_role; UPDATE public.banco_horas_solicitacao_anexos SET estado='DISPONIVEL' WHERE id='40000000-0000-4000-8000-000000000002'" 2>&1)"
race_rc=$?
set -e
if (( race_rc == 0 )) || [[ "$race_output" != *'23514'* ]]; then
  echo 'RUNNER_FAIL|reason=rpc_first_race_not_rejected' >&2; exit 12
fi
wait "$second_pid"
state="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -Atqc \
  "SELECT s.status || '|' || a.estado FROM public.banco_horas_solicitacoes s JOIN public.banco_horas_solicitacao_anexos a ON a.solicitacao_id=s.id WHERE s.id='20000000-0000-4000-8000-000000000002'")"
[[ "$state" == 'deferida|PENDENTE_UPLOAD' ]] || {
  echo 'RUNNER_FAIL|reason=rpc_first_race_state_mismatch' >&2; exit 13;
}

# Rollback explícito usa uma terceira solicitação nova e pendente, sem alterar
# o resultado dos cenários de concorrência anteriores.
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -c "INSERT INTO public.banco_horas_solicitacoes (id,policial_id,tipo,status,horas_solicitadas,data_servico,turno,justificativa) VALUES ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','inclusao_horas','pendente',1,DATE '2026-03-01','A','fixture rollback')" >/dev/null
"$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -v ON_ERROR_STOP=1 \
  -c "BEGIN; SELECT public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000003','deferida','fixture rollback','10000000-0000-4000-8000-000000000002'); ROLLBACK" >/dev/null
status="$("$ENGINE" exec "$container" psql -X -U postgres -d "$DB" -Atqc \
  "SELECT status FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000003'")"
[[ "$status" == 'pendente' ]] || { echo 'RUNNER_FAIL|reason=rollback_not_preserved' >&2; exit 8; }

echo 'SYNTHETIC_FIXTURE|status=PASS|postgresql=17.6|network=none|published_ports=0|pgdata=tmpfs'
echo 'SYNTHETIC_ASSERTIONS|status=PASS|schema=ok|rls_acl=ok|constraints=ok|idempotency=unique|rollback=ok'
echo 'SYNTHETIC_PERMISSION_TESTS|status=PASS|client_denied=2|service_protected_update_denied=1|service_delete_denied=1'
echo 'SYNTHETIC_CONCURRENCY|status=PASS|attachment_first=serialized|rpc_first=attachment_rejected'
