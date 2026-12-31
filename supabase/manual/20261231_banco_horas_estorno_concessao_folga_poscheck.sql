-- Pós-check somente leitura para a futura implantação do estorno de concessões.
DO $$
DECLARE
  v_fn oid := to_regprocedure('public.estornar_concessao_folga_banco_horas_v1(uuid,text,uuid,text)');
BEGIN
  IF to_regclass('public.banco_horas_folgas_concessao_estornos') IS NULL OR v_fn IS NULL THEN
    RAISE EXCEPTION 'BH_CONCESSAO_ESTORNO_POSTCHECK|objects_missing';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid='public.banco_horas_folgas_concessao_estornos'::regclass)
     OR NOT pg_catalog.has_table_privilege('service_role','public.banco_horas_folgas_concessao_estornos','SELECT')
     OR pg_catalog.has_table_privilege('anon','public.banco_horas_folgas_concessao_estornos','SELECT')
     OR pg_catalog.has_table_privilege('authenticated','public.banco_horas_folgas_concessao_estornos','SELECT')
     OR NOT pg_catalog.has_function_privilege('service_role',v_fn,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_fn,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_fn,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_CONCESSAO_ESTORNO_POSTCHECK|acl_or_rls';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.banco_horas_folgas_concessao_estornos'::regclass
      AND tgname='banco_horas_folgas_concessao_estornos_append_only' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.banco_horas_folgas_concessao_estornos'::regclass
      AND contype='f' AND confdeltype='r') THEN
    RAISE EXCEPTION 'BH_CONCESSAO_ESTORNO_POSTCHECK|audit_or_restrict_fk';
  END IF;
  IF position('CONCESSAO_FOLGA_DEVE_SER_ESTORNADA' in pg_catalog.pg_get_functiondef(
      'public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text)'::regprocedure))=0 THEN
    RAISE EXCEPTION 'BH_CONCESSAO_ESTORNO_POSTCHECK|legacy_delete_guard_missing';
  END IF;
  IF position('CONCESSAO_FOLGA_ESTORNADA_IMUTAVEL' in pg_catalog.pg_get_functiondef(
      'public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text)'::regprocedure))=0 THEN
    RAISE EXCEPTION 'BH_CONCESSAO_ESTORNO_POSTCHECK|edit_guard_missing';
  END IF;
END;
$$;
