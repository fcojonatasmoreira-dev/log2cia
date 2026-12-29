-- Pós-check remoto da migration CRM/Atestados v5. Somente catálogo/agregados.
-- Não executa RPC de escrita nem altera registros.
\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';

DO $$
DECLARE
  v_v5 oid := pg_catalog.to_regprocedure('public.licencas_operar_v5(text,uuid,jsonb)');
  v_v2 text;
  v_constraint text;
BEGIN
  IF v_v5 IS NULL THEN
    RAISE EXCEPTION 'POSTCHECK_BLOCKED|rpc_v5_missing';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = v_v5)
     OR NOT (SELECT coalesce(p.proconfig, ARRAY[]::text[])
                    @> ARRAY['search_path=pg_catalog, pg_temp']::text[]
             FROM pg_catalog.pg_proc p WHERE p.oid = v_v5)
     OR NOT pg_catalog.has_function_privilege('service_role', v_v5, 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', v_v5, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', v_v5, 'EXECUTE') THEN
    RAISE EXCEPTION 'POSTCHECK_BLOCKED|rpc_v5_security_mismatch';
  END IF;
  v_v2 := pg_catalog.pg_get_functiondef(
    'public.licencas_operar_v2(text,uuid,jsonb)'::regprocedure
  );
  IF pg_catalog.strpos(v_v2, '^[A-Z0-9]{1,12}/[A-Z]{2}$') = 0 THEN
    RAISE EXCEPTION 'POSTCHECK_BLOCKED|crm_rpc_v2_definition_mismatch';
  END IF;
  SELECT pg_catalog.pg_get_constraintdef(c.oid, true) INTO v_constraint
  FROM pg_catalog.pg_constraint c
  WHERE c.conrelid = 'public.licencas_dados_restritos'::regclass
    AND c.conname = 'licencas_dados_restritos_profissional_check'
    AND c.contype = 'c' AND c.convalidated;
  IF v_constraint IS NULL
     OR pg_catalog.strpos(v_constraint, '^[A-Z0-9]{1,12}/[A-Z]{2}$') = 0 THEN
    RAISE EXCEPTION 'POSTCHECK_BLOCKED|crm_constraint_mismatch';
  END IF;
END;
$$;

SELECT count(*) FILTER (
         WHERE crm_uf IS NOT NULL AND crm_uf !~ '^[A-Z0-9]{1,12}/[A-Z]{2}$'
       ) AS crm_format_issues
FROM public.licencas_dados_restritos;

SELECT count(*) FILTER (WHERE data_fim IS NULL) AS records_missing_end_date,
       count(*) FILTER (WHERE retorno_previsto IS NULL) AS records_missing_return_date
FROM public.licencas_registros
WHERE tipo_documental = 'LICENCA_ATESTADO';

ROLLBACK;
