\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $preflight$
DECLARE
  v_solicitacoes oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_anexos oid := pg_catalog.to_regclass('public.banco_horas_solicitacao_anexos');
  v_notificacoes oid := pg_catalog.to_regclass('public.notificacoes_internas');
  v_trigger oid := pg_catalog.to_regprocedure('public.notificacoes_banco_horas_v1()');
  v_dispensa_rpc oid := pg_catalog.to_regprocedure('public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text)');
BEGIN
  IF current_setting('server_version_num')::integer <> 170006 THEN
    RAISE EXCEPTION 'BH_SUBMISSION_PREFLIGHT|postgresql_17_6_required';
  END IF;
  IF v_solicitacoes IS NULL OR v_anexos IS NULL OR v_notificacoes IS NULL OR v_trigger IS NULL OR v_dispensa_rpc IS NULL THEN
    RAISE EXCEPTION 'BH_SUBMISSION_PREFLIGHT|required_objects_missing';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid=v_solicitacoes)
     OR NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid=v_anexos)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_solicitacoes
       AND tgname='notificacoes_banco_horas_v1' AND tgenabled='O' AND tgfoid=v_trigger AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_solicitacoes AND attname='chave_idempotencia' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_anexos AND attname='sha256' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_anexos AND attname='estado' AND NOT attisdropped)
     OR NOT pg_catalog.has_table_privilege('service_role',v_solicitacoes,'SELECT')
     OR NOT pg_catalog.has_table_privilege('service_role',v_anexos,'SELECT,UPDATE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_dispensa_rpc,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_dispensa_rpc,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_dispensa_rpc,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_PREFLIGHT|security_or_schema_mismatch';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_solicitacoes
      AND attname IN ('anexo_submissao_pendente','anexo_submissao_sha256') AND NOT attisdropped)
     OR pg_catalog.to_regprocedure('public.confirmar_anexo_solicitacao_banco_horas_v1(uuid,uuid,uuid)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.concluir_solicitacao_sem_anexo_banco_horas_v1(uuid,uuid)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.solicitar_dispensa_folga_banco_horas_protocolo_v2(uuid,numeric,date,text,text,text,text,uuid,text,integer,boolean,text)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.banco_horas_bloquear_insert_sem_protocolo_v2()') IS NOT NULL
     OR pg_catalog.to_regclass('public.banco_horas_submissao_liberacoes_internas') IS NOT NULL THEN
    RAISE EXCEPTION 'BH_SUBMISSION_PREFLIGHT|partial_or_existing_installation';
  END IF;
  IF position('BANCO_HORAS_NOVA' IN pg_catalog.pg_get_functiondef(v_trigger))=0
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_notificacoes AND attname='banco_horas_solicitacao_id' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_index WHERE indrelid=v_notificacoes AND indisunique
       AND pg_catalog.pg_get_indexdef(indexrelid) LIKE '%destinatario_id, banco_horas_solicitacao_id, tipo%') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_PREFLIGHT|notification_contract_unrecognized';
  END IF;
END
$preflight$;
ROLLBACK;
