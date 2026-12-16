-- ASSERTIONS SINTÉTICAS NOVAS. Dependem exclusivamente do fixture reconstruído.
-- Não confirmam nem copiam a migration aplicada em produção.
\set ON_ERROR_STOP on
BEGIN;
DO $assertions$
DECLARE
  v_anexos oid := pg_catalog.to_regclass('public.banco_horas_solicitacao_anexos');
  v_solicitacoes oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_movimentacoes oid := pg_catalog.to_regclass('public.banco_horas_movimentacoes');
  v_policy_count integer;
BEGIN
  IF current_database() <> 'log2cia_bh_admin_rebuild_test'
     OR current_user <> 'postgres'
     OR current_setting('server_version_num')::integer <> 170006 THEN
    RAISE EXCEPTION 'ASSERT_WRONG_SYNTHETIC_ENVIRONMENT';
  END IF;
  IF v_anexos IS NULL OR v_solicitacoes IS NULL OR v_movimentacoes IS NULL THEN
    RAISE EXCEPTION 'ASSERT_REQUIRED_SYNTHETIC_TABLE_MISSING';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = v_solicitacoes)
     OR NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = v_movimentacoes)
     OR NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = v_anexos) THEN
    RAISE EXCEPTION 'ASSERT_RLS_NOT_ENABLED';
  END IF;
  SELECT count(*) INTO v_policy_count FROM pg_catalog.pg_policy
   WHERE polrelid IN (v_solicitacoes, v_movimentacoes, v_anexos)
     AND polname IN ('bh_fixture_deny_direct_solicitacoes',
                     'bh_fixture_deny_direct_movimentacoes',
                     'bh_fixture_deny_direct_anexos')
     AND NOT polpermissive AND polcmd = '*'
     AND polroles @> ARRAY[
       (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='bh_fixture_anon'),
       (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='bh_fixture_authenticated')
     ]::oid[];
  IF v_policy_count <> 3 THEN RAISE EXCEPTION 'ASSERT_RESTRICTIVE_POLICIES_MISSING'; END IF;

  IF pg_catalog.has_table_privilege('bh_fixture_anon', v_anexos, 'SELECT')
     OR pg_catalog.has_table_privilege('bh_fixture_anon', v_anexos, 'INSERT')
     OR pg_catalog.has_table_privilege('bh_fixture_anon', v_anexos, 'UPDATE')
     OR pg_catalog.has_table_privilege('bh_fixture_anon', v_anexos, 'DELETE')
     OR pg_catalog.has_table_privilege('bh_fixture_authenticated', v_anexos, 'SELECT')
     OR pg_catalog.has_table_privilege('bh_fixture_authenticated', v_anexos, 'INSERT')
     OR pg_catalog.has_table_privilege('bh_fixture_authenticated', v_anexos, 'UPDATE')
     OR pg_catalog.has_table_privilege('bh_fixture_authenticated', v_anexos, 'DELETE')
     OR pg_catalog.has_table_privilege('bh_fixture_anon', v_solicitacoes, 'SELECT')
     OR pg_catalog.has_table_privilege('bh_fixture_anon', v_solicitacoes, 'INSERT')
     OR pg_catalog.has_table_privilege('bh_fixture_anon', v_solicitacoes, 'UPDATE')
     OR pg_catalog.has_table_privilege('bh_fixture_anon', v_solicitacoes, 'DELETE')
     OR pg_catalog.has_table_privilege('bh_fixture_authenticated', v_movimentacoes, 'SELECT')
     OR pg_catalog.has_table_privilege('bh_fixture_authenticated', v_movimentacoes, 'INSERT')
     OR pg_catalog.has_table_privilege('bh_fixture_authenticated', v_movimentacoes, 'UPDATE')
     OR pg_catalog.has_table_privilege('bh_fixture_authenticated', v_movimentacoes, 'DELETE') THEN
    RAISE EXCEPTION 'ASSERT_CLIENT_TABLE_GRANT_PRESENT';
  END IF;
  IF NOT pg_catalog.has_table_privilege('bh_fixture_service_role', v_anexos, 'SELECT,INSERT')
     OR NOT pg_catalog.has_column_privilege('bh_fixture_service_role', v_anexos, 'estado', 'UPDATE')
     OR pg_catalog.has_column_privilege('bh_fixture_service_role', v_anexos, 'sha256', 'UPDATE')
     OR pg_catalog.has_table_privilege('bh_fixture_service_role', v_anexos, 'DELETE')
     OR NOT (SELECT rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = 'bh_fixture_service_role') THEN
    RAISE EXCEPTION 'ASSERT_SERVICE_ROLE_ACL_MISMATCH';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_anexos AND contype = 'p')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_anexos AND contype = 'u'
       AND pg_catalog.pg_get_constraintdef(oid) LIKE '%solicitacao_id%')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_anexos AND contype = 'u'
       AND pg_catalog.pg_get_constraintdef(oid) LIKE '%objeto_path%') THEN
    RAISE EXCEPTION 'ASSERT_ATTACHMENT_UNIQUE_OR_PRIMARY_KEY_MISSING';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_anexos AND contype = 'f'
      AND confrelid = v_solicitacoes AND confdeltype = 'r')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_anexos AND contype = 'f'
      AND confrelid = 'public.policiais'::regclass AND confdeltype = 'r') THEN
    RAISE EXCEPTION 'ASSERT_ATTACHMENT_RESTRICT_FK_MISSING';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_constraint WHERE conrelid = v_anexos AND contype = 'c') < 5 THEN
    RAISE EXCEPTION 'ASSERT_ATTACHMENT_CHECK_CONSTRAINTS_MISSING';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = v_anexos
      AND tgname = 'bh_fixture_anexo_pendente' AND tgenabled = 'O' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'ASSERT_PENDING_ATTACHMENT_TRIGGER_MISSING';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='analisar_solicitacao_banco_horas_v3'
        AND p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']) THEN
    RAISE EXCEPTION 'ASSERT_SYNTHETIC_V3_RPC_MISSING_OR_UNSAFE';
  END IF;
  IF pg_catalog.has_function_privilege('bh_fixture_anon',
        'public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('bh_fixture_authenticated',
        'public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('bh_fixture_service_role',
        'public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ASSERT_SYNTHETIC_RPC_ACL_MISMATCH';
  END IF;

  IF (SELECT count(*) FROM public.bh_fixture_bucket_config WHERE id='banco-horas-comprovantes'
        AND public IS FALSE AND file_size_limit=5242880
        AND allowed_mime_types=ARRAY['application/pdf','image/jpeg','image/png']::text[]) <> 1 THEN
    RAISE EXCEPTION 'ASSERT_SYNTHETIC_BUCKET_FIXTURE_MISMATCH';
  END IF;

  -- Teste negativo: CHECK deve rejeitar MIME fora da lista e o sub-bloco
  -- garante rollback do statement inválido sem deixar registro parcial.
  BEGIN
    INSERT INTO public.banco_horas_solicitacao_anexos
      (id, solicitacao_id, objeto_path, nome_arquivo, mime_type, tamanho_bytes, sha256, criado_por)
    VALUES ('40000000-0000-4000-8000-000000000099',
      '20000000-0000-4000-8000-000000000001', 'fixture/invalid.exe', 'invalid.exe',
      'application/x-msdownload', 12, repeat('b',64), '10000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'ASSERT_INVALID_MIME_WAS_ACCEPTED';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.banco_horas_solicitacao_anexos
      WHERE id='40000000-0000-4000-8000-000000000099') THEN
    RAISE EXCEPTION 'ASSERT_INVALID_MIME_ROW_SURVIVED';
  END IF;
END;
$assertions$;
ROLLBACK;
\echo SYNTHETIC_SCHEMA_ASSERTIONS_PASS
