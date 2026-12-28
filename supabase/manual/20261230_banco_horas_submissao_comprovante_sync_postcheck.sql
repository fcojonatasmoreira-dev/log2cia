\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $postcheck$
DECLARE
  v_solicitacoes oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_trigger oid := pg_catalog.to_regprocedure('public.notificacoes_banco_horas_v1()');
  v_confirm oid := pg_catalog.to_regprocedure('public.confirmar_anexo_solicitacao_banco_horas_v1(uuid,uuid,uuid)');
  v_skip oid := pg_catalog.to_regprocedure('public.concluir_solicitacao_sem_anexo_banco_horas_v1(uuid,uuid)');
  v_dispensa oid := pg_catalog.to_regprocedure('public.solicitar_dispensa_folga_banco_horas_protocolo_v2(uuid,numeric,date,text,text,text,text,uuid,text,integer,boolean,text)');
  v_dispensa_legada oid := pg_catalog.to_regprocedure('public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text)');
  v_release oid := pg_catalog.to_regclass('public.banco_horas_submissao_liberacoes_internas');
BEGIN
  IF current_setting('server_version_num')::integer<>170006 OR v_solicitacoes IS NULL
     OR v_confirm IS NULL OR v_skip IS NULL OR v_trigger IS NULL OR v_release IS NULL OR v_dispensa IS NULL THEN
    RAISE EXCEPTION 'BH_SUBMISSION_POSTCHECK|required_objects_missing';
  END IF;
  IF (SELECT attnotnull OR atthasdef FROM pg_catalog.pg_attribute WHERE attrelid=v_solicitacoes
      AND attname='anexo_submissao_pendente' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid=v_solicitacoes
       AND conname='banco_horas_submissao_anexo_hash_check' AND convalidated)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_solicitacoes
       AND tgname='banco_horas_bloquear_decisao_submissao_incompleta_v1' AND tgenabled='O' AND tgfoid=pg_catalog.to_regprocedure('public.banco_horas_bloquear_decisao_submissao_incompleta_v1()') AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_solicitacoes
       AND tgname='banco_horas_guardar_liberacao_submissao_v1' AND tgenabled='O' AND tgfoid=pg_catalog.to_regprocedure('public.banco_horas_guardar_liberacao_submissao_v1()') AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_solicitacoes
       AND tgname='banco_horas_bloquear_insert_sem_protocolo_v2' AND tgenabled='O' AND tgfoid=pg_catalog.to_regprocedure('public.banco_horas_bloquear_insert_sem_protocolo_v2()') AND NOT tgisinternal)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_solicitacoes
       AND tgname='banco_horas_inicializar_dispensa_sem_anexo_v1' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_solicitacoes
       AND tgname='notificacoes_banco_horas_v1' AND tgenabled='O' AND tgfoid=v_trigger AND NOT tgisinternal)
     OR (SELECT proowner<> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') OR NOT prosecdef
         OR proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[] FROM pg_catalog.pg_proc WHERE oid=v_confirm)
     OR (SELECT proowner<> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') OR NOT prosecdef
         OR proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[] FROM pg_catalog.pg_proc WHERE oid=v_skip)
     OR NOT pg_catalog.has_function_privilege('service_role',v_confirm,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_confirm,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_confirm,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_skip,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_skip,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_skip,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_POSTCHECK|security_or_behavior_mismatch';
  END IF;
  IF (SELECT proowner<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') OR NOT prosecdef
         OR proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[] FROM pg_catalog.pg_proc WHERE oid=v_dispensa)
     OR NOT pg_catalog.has_function_privilege('service_role',v_dispensa,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_dispensa,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_dispensa,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_POSTCHECK|dispensa_rpc_security_mismatch';
  END IF;
  IF v_dispensa_legada IS NULL
     OR position('BH_SUBMISSION_PROTOCOL_REQUIRED' IN pg_catalog.pg_get_functiondef(v_dispensa_legada))=0
     OR NOT pg_catalog.has_function_privilege('service_role',v_dispensa_legada,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_POSTCHECK|legacy_dispensa_rpc_not_fail_closed';
  END IF;
  IF (SELECT relowner<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres')
          FROM pg_catalog.pg_class WHERE oid=v_release)
     OR pg_catalog.has_table_privilege('service_role',v_release,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR pg_catalog.has_table_privilege('anon',v_release,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR pg_catalog.has_table_privilege('authenticated',v_release,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_POSTCHECK|release_authorization_table_exposed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.banco_horas_solicitacoes
      WHERE status::text IN ('deferida','indeferida') AND anexo_submissao_pendente) THEN
    RAISE EXCEPTION 'BH_SUBMISSION_POSTCHECK|decided_submission_still_blocked';
  END IF;
  IF EXISTS (SELECT 1 FROM public.banco_horas_solicitacoes s
      JOIN public.banco_horas_solicitacao_anexos a ON a.solicitacao_id=s.id
      WHERE s.status::text='pendente' AND a.estado IN ('PENDENTE_UPLOAD','REJEITADO')
        AND (s.anexo_submissao_pendente IS DISTINCT FROM true OR s.anexo_submissao_sha256 IS DISTINCT FROM a.sha256)) THEN
    RAISE EXCEPTION 'BH_SUBMISSION_POSTCHECK|legacy_incomplete_attachment_not_gated';
  END IF;
END
$postcheck$;
ROLLBACK;
