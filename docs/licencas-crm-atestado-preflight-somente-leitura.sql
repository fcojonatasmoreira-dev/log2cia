-- Preflight remoto da migration CRM/Atestados v5. Somente catálogo/agregados.
-- Executar via psql no profile autorizado; não aplicar a migration neste arquivo.
\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';

DO $$
DECLARE
  v_v2 text;
  v_v4 oid := pg_catalog.to_regprocedure('public.licencas_operar_v4(text,uuid,jsonb)');
  v_constraint text;
BEGIN
  IF pg_catalog.to_regprocedure('public.licencas_operar_v3(text,uuid,jsonb)') IS NULL
     OR v_v4 IS NULL
     OR pg_catalog.to_regprocedure('public.licencas_operar_v5(text,uuid,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'PREFLIGHT_BLOCKED|rpc_state_incompatible';
  END IF;
  v_v2 := pg_catalog.pg_get_functiondef(
    'public.licencas_operar_v2(text,uuid,jsonb)'::regprocedure
  );
  IF pg_catalog.strpos(v_v2, '^[0-9]{1,12}/[A-Z]{2}$') = 0 THEN
    RAISE EXCEPTION 'PREFLIGHT_BLOCKED|crm_rpc_v2_definition_mismatch';
  END IF;
  IF NOT pg_catalog.has_function_privilege('service_role', v_v4, 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', v_v4, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', v_v4, 'EXECUTE')
     OR NOT (SELECT p.prosecdef
             FROM pg_catalog.pg_proc p WHERE p.oid = v_v4)
     OR NOT (SELECT coalesce(p.proconfig, ARRAY[]::text[])
                    @> ARRAY['search_path=pg_catalog, pg_temp']::text[]
             FROM pg_catalog.pg_proc p WHERE p.oid = v_v4) THEN
    RAISE EXCEPTION 'PREFLIGHT_BLOCKED|rpc_v4_security_mismatch';
  END IF;
  SELECT pg_catalog.pg_get_constraintdef(c.oid, true) INTO v_constraint
  FROM pg_catalog.pg_constraint c
  WHERE c.conrelid = 'public.licencas_dados_restritos'::regclass
    AND c.conname = 'licencas_dados_restritos_profissional_check'
    AND c.contype = 'c' AND c.convalidated;
  IF v_constraint IS NULL
     OR pg_catalog.strpos(v_constraint, '^[0-9]{1,12}/[A-Z]{2}$') = 0 THEN
    RAISE EXCEPTION 'PREFLIGHT_BLOCKED|crm_constraint_mismatch';
  END IF;
END;
$$;

SELECT count(*) FILTER (
         WHERE crm_uf IS NOT NULL AND crm_uf !~ '^[0-9]{1,12}/[A-Z]{2}$'
       ) AS existing_crm_format_issues
FROM public.licencas_dados_restritos;

SELECT count(*) AS other_session_relation_locks
FROM pg_catalog.pg_locks l
JOIN pg_catalog.pg_class c ON c.oid = l.relation
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('licencas_dados_restritos', 'licencas_registros', 'licencas_eventos')
  AND l.pid IS DISTINCT FROM pg_catalog.pg_backend_pid();

ROLLBACK;
