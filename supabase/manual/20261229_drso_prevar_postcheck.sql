-- Verificações somente leitura posteriores à atualização do RPC.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $gate$
DECLARE v_oid oid; v_def text; v_acl text;
BEGIN
  v_oid := to_regprocedure('public.publicar_drso_escala_v1(uuid,uuid)');
  IF v_oid IS NULL THEN RAISE EXCEPTION 'DRSO_PREVAR_POSTCHECK|rpc_missing'; END IF;
  SELECT pg_get_functiondef(v_oid), proacl::text INTO v_def, v_acl FROM pg_proc WHERE oid=v_oid;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=v_oid)
     OR NOT (SELECT proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp'] FROM pg_proc WHERE oid=v_oid)
     OR position('realizacao_status=''LEGADO_NAO_CONFIRMADO''' in v_def)=0
     OR position('realizacao_status=''PROGRAMADO''' in v_def)=0
     OR position('modalidade_servico' in v_def)>0 THEN
    RAISE EXCEPTION 'DRSO_PREVAR_POSTCHECK|rpc_definition_mismatch';
  END IF;
  IF has_function_privilege('anon',v_oid,'EXECUTE') OR has_function_privilege('authenticated',v_oid,'EXECUTE')
     OR NOT has_function_privilege('service_role',v_oid,'EXECUTE') THEN
    RAISE EXCEPTION 'DRSO_PREVAR_POSTCHECK|rpc_acl_mismatch';
  END IF;
  IF position('service_role' in coalesce(v_acl,''))=0 THEN
    RAISE EXCEPTION 'DRSO_PREVAR_POSTCHECK|service_role_acl_missing';
  END IF;
END
$gate$;
SELECT 'DRSO_PREVAR_POSTCHECK|status=PASS|scope=rpc_body,security,acl' AS result;
ROLLBACK;
