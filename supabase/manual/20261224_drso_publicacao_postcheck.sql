-- Gate somente de leitura após a migration DRSO 24/12.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $gate$
DECLARE p text; f text;
BEGIN
  IF current_setting('server_version_num')::int <> 170006
     OR to_regclass('public.drso_disponibilidades') IS NULL
     OR to_regclass('public.drso_realizacoes_eventos') IS NULL THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_POSTCHECK|tables_or_version_missing';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.drso_disponibilidades'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.drso_realizacoes_eventos'::regclass) THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_POSTCHECK|rls_disabled';
  END IF;
  IF has_table_privilege('anon','public.drso_disponibilidades','SELECT')
     OR has_table_privilege('authenticated','public.drso_disponibilidades','SELECT')
     OR NOT (has_table_privilege('service_role','public.drso_disponibilidades','SELECT')
       AND has_table_privilege('service_role','public.drso_disponibilidades','INSERT')
       AND has_table_privilege('service_role','public.drso_disponibilidades','UPDATE')
       AND has_table_privilege('service_role','public.drso_disponibilidades','DELETE'))
     OR has_table_privilege('anon','public.drso_realizacoes_eventos','SELECT')
     OR has_table_privilege('authenticated','public.drso_realizacoes_eventos','SELECT')
     OR NOT has_table_privilege('service_role','public.drso_realizacoes_eventos','SELECT') THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_POSTCHECK|table_acl_mismatch';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.drso_disponibilidades'::regclass AND polname='drso_disponibilidades_backend_only')
     OR NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.drso_realizacoes_eventos'::regclass AND polname='drso_realizacoes_backend_only') THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_POSTCHECK|policies_missing';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid='public.drso_disponibilidades'::regclass AND convalidated AND contype='c') <> 5
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.drso_voluntarios'::regclass AND conname='drso_voluntarios_modalidade_ck' AND convalidated)
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.drso_voluntarios'::regclass AND conname='drso_voluntarios_realizacao_ck' AND convalidated) THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_POSTCHECK|constraints_missing';
  END IF;
  FOREACH p IN ARRAY ARRAY[
    'selecionar_drso_disponibilidade_v1(uuid,uuid,uuid)',
    'selecionar_vinculo_drso_v1(uuid,uuid,boolean,uuid)',
    'incluir_drso_diretamente_v1(uuid,uuid,boolean,text,uuid)',
    'retirar_vinculo_drso_v1(uuid,uuid,uuid,boolean)',
    'decidir_desistencia_drso_v1(uuid,uuid,boolean,uuid)',
    'publicar_drso_escala_v1(uuid,uuid)',
    'registrar_realizacao_drso_v1(uuid,text,uuid,text)'
  ] LOOP
    IF to_regprocedure('public.'||p) IS NULL OR NOT has_function_privilege('service_role','public.'||p,'EXECUTE')
       OR has_function_privilege('authenticated','public.'||p,'EXECUTE')
       OR has_function_privilege('anon','public.'||p,'EXECUTE') THEN
      RAISE EXCEPTION 'DRSO_PUBLISH_POSTCHECK|rpc_or_acl_mismatch|signature=%',p;
    END IF;
  END LOOP;
  FOREACH p IN ARRAY ARRAY[
    'selecionar_drso_disponibilidade_v1(uuid,uuid,uuid)',
    'selecionar_vinculo_drso_v1(uuid,uuid,boolean,uuid)',
    'incluir_drso_diretamente_v1(uuid,uuid,boolean,text,uuid)',
    'decidir_desistencia_drso_v1(uuid,uuid,boolean,uuid)',
    'publicar_drso_escala_v1(uuid,uuid)',
    'proteger_vinculo_drso_transacao_v1()',
    'proteger_fechamento_drso_transacao_v1()'
  ] LOOP
    IF pg_catalog.strpos(pg_catalog.pg_get_functiondef(to_regprocedure('public.'||p)), 'hashtextextended(''drso:''')=0 THEN
      RAISE EXCEPTION 'DRSO_PUBLISH_POSTCHECK|advisory_lock_namespace_mismatch|signature=%',p;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.drso_voluntarios'::regclass AND tgname='drso_modalidade_snapshot_v1' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.drso_realizacoes_eventos'::regclass AND tgname='drso_realizacoes_append_only_v1' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.drso_voluntarios'::regclass AND tgname='drso_vinculo_transacao_guard_v1' AND tgenabled='O' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.drso_escalas'::regclass AND tgname='drso_escala_fechamento_guard_v1' AND tgenabled='O' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.proteger_vinculo_drso_transacao_v1()') AND prosecdef AND proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres'))
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.proteger_fechamento_drso_transacao_v1()') AND prosecdef AND proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres')) THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_POSTCHECK|triggers_missing';
  END IF;
END
$gate$;
SELECT 'DRSO_PUBLISH_POSTCHECK|status=PASS|scope=rls,acl,constraints,rpcs,triggers' AS result;
ROLLBACK;
