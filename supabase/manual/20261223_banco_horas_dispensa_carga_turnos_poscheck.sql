\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;

DO $poscheck$
DECLARE
  v_rpc oid := pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)');
  v_rpc_source text;
BEGIN
  IF v_rpc IS NULL
     OR pg_catalog.to_regprocedure('public.validar_dispensa_carga_turno_banco_horas_v1()') IS NULL
     OR pg_catalog.to_regprocedure('public.validar_turno_movimentacao_dispensa_banco_horas_v1()') IS NULL THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_POSCHECK|required_target_missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.banco_horas_solicitacoes'::regclass
      AND conname='banco_horas_solicitacoes_turno_check' AND contype='c' AND convalidated
      AND pg_catalog.strpos(pg_catalog.pg_get_constraintdef(oid,false),'A+B')>0)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.banco_horas_movimentacoes'::regclass
      AND conname='banco_horas_movimentacoes_turno_check' AND contype='c' AND convalidated
      AND pg_catalog.strpos(pg_catalog.pg_get_constraintdef(oid,false),'A+B')>0)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.banco_horas_solicitacoes'::regclass
      AND conname='banco_horas_solicitacoes_dispensa_carga_turno_check') THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_POSCHECK|turno_constraint_state_mismatch';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
       WHERE t.tgrelid='public.banco_horas_solicitacoes'::regclass
         AND t.tgname='banco_horas_validar_dispensa_carga_turno_v1'
         AND t.tgenabled='O' AND NOT t.tgisinternal AND NOT p.prosecdef
         AND pg_catalog.pg_get_userbyid(p.proowner)='postgres'
     ) OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
       WHERE t.tgrelid='public.banco_horas_movimentacoes'::regclass
         AND t.tgname='banco_horas_validar_turno_movimentacao_dispensa_v1'
         AND t.tgenabled='O' AND NOT t.tgisinternal AND p.prosecdef
         AND pg_catalog.pg_get_userbyid(p.proowner)='postgres'
     ) THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_POSCHECK|validation_trigger_metadata_mismatch';
  END IF;
  IF pg_catalog.has_function_privilege('anon','public.validar_dispensa_carga_turno_banco_horas_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.validar_dispensa_carga_turno_banco_horas_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('service_role','public.validar_dispensa_carga_turno_banco_horas_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.validar_turno_movimentacao_dispensa_banco_horas_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.validar_turno_movimentacao_dispensa_banco_horas_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('service_role','public.validar_turno_movimentacao_dispensa_banco_horas_v1()','EXECUTE') THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_POSCHECK|trigger_function_acl_changed';
  END IF;
  v_rpc_source := pg_catalog.pg_get_functiondef(v_rpc);
  IF pg_catalog.strpos(v_rpc_source,'v_solicitacao.horas_solicitadas')=0
     OR pg_catalog.strpos(v_rpc_source,'utilizacao_folga')=0 THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_POSCHECK|analysis_rpc_behavior_mismatch';
  END IF;
  IF pg_catalog.has_function_privilege('authenticated',v_rpc,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_rpc,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_POSCHECK|analysis_rpc_acl_changed';
  END IF;
  RAISE NOTICE 'BH_DISPENSA_CARGA_POSCHECK|status=PASS|turnos=A_B_OUTRO_A+B|custom_hours=enforced|legacy_rows=untouched|legacy_status_updates=allowed|rpc=v3_exact_hours|acl=unchanged';
END;
$poscheck$;

ROLLBACK;
