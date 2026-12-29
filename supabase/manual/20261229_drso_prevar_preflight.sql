-- Verificações somente leitura dos pré-requisitos da atualização do fechamento DRSO.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $gate$
BEGIN
  IF to_regclass('public.drso_escalas') IS NULL OR to_regclass('public.drso_voluntarios') IS NULL
     OR to_regprocedure('public.publicar_drso_escala_v1(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'DRSO_PREVAR_PREFLIGHT|base_objects_missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_voluntarios' AND column_name='realizacao_status' AND data_type='text')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_voluntarios' AND column_name='realizacao_atualizada_em' AND data_type='timestamp with time zone')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_voluntarios' AND column_name='modalidade_servico' AND data_type='text') THEN
    RAISE EXCEPTION 'DRSO_PREVAR_PREFLIGHT|realization_columns_missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.publicar_drso_escala_v1(uuid,uuid)') AND prosecdef)
     OR has_function_privilege('anon','public.publicar_drso_escala_v1(uuid,uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.publicar_drso_escala_v1(uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.publicar_drso_escala_v1(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'DRSO_PREVAR_PREFLIGHT|rpc_security_mismatch';
  END IF;
END
$gate$;
SELECT 'DRSO_PREVAR_PREFLIGHT|status=PASS|scope=base_columns,rpc_security' AS result;
ROLLBACK;
