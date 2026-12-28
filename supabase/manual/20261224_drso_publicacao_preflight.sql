-- Gate somente de leitura anterior à migration DRSO 24/12.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $gate$
DECLARE v oid;
BEGIN
  IF current_setting('server_version_num')::int <> 170006 THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_PREFLIGHT|postgres_version_mismatch';
  END IF;
  IF to_regclass('public.drso_escalas') IS NULL OR to_regclass('public.drso_voluntarios') IS NULL
     OR to_regclass('public.drso_policiais_externos') IS NULL OR to_regclass('public.policiais') IS NULL THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_PREFLIGHT|base_schema_missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role' AND rolbypassrls)
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_PREFLIGHT|roles_incompatible';
  END IF;
  IF to_regclass('public.drso_disponibilidades') IS NOT NULL
     OR to_regclass('public.drso_realizacoes_eventos') IS NOT NULL
     OR to_regprocedure('public.selecionar_drso_disponibilidade_v1(uuid,uuid,uuid)') IS NOT NULL
     OR to_regprocedure('public.selecionar_vinculo_drso_v1(uuid,uuid,boolean,uuid)') IS NOT NULL
     OR to_regprocedure('public.incluir_drso_diretamente_v1(uuid,uuid,boolean,text,uuid)') IS NOT NULL
     OR to_regprocedure('public.retirar_vinculo_drso_v1(uuid,uuid,uuid,boolean)') IS NOT NULL
     OR to_regprocedure('public.decidir_desistencia_drso_v1(uuid,uuid,boolean,uuid)') IS NOT NULL
     OR to_regprocedure('public.publicar_drso_escala_v1(uuid,uuid)') IS NOT NULL
     OR to_regprocedure('public.registrar_realizacao_drso_v1(uuid,text,uuid,text)') IS NOT NULL
     OR to_regprocedure('public.proteger_vinculo_drso_transacao_v1()') IS NOT NULL
     OR to_regprocedure('public.proteger_fechamento_drso_transacao_v1()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE NOT tgisinternal AND tgname IN (
       'drso_modalidade_snapshot_v1','drso_realizacoes_append_only_v1',
       'drso_vinculo_transacao_guard_v1','drso_escala_fechamento_guard_v1')) THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_PREFLIGHT|target_objects_exist_review';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_escalas' AND column_name='data_servico' AND data_type='date')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_escalas' AND column_name='horario_inicio' AND data_type='time without time zone')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_escalas' AND column_name='horario_fim' AND data_type='time without time zone')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_escalas' AND column_name='vagas' AND data_type='integer')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_escalas' AND column_name='regras' AND data_type='jsonb')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_voluntarios' AND column_name='policial_id' AND data_type='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_voluntarios' AND column_name='policial_externo_id' AND data_type='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_voluntarios' AND column_name='origem' AND data_type='text')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='drso_voluntarios' AND column_name='status' AND data_type='text') THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_PREFLIGHT|base_columns_mismatch';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index WHERE indrelid='public.drso_voluntarios'::regclass AND indisunique
                 AND pg_get_indexdef(indexrelid) ILIKE '%(escala_id, policial_id)%')
     OR NOT EXISTS (SELECT 1 FROM pg_index WHERE indrelid='public.drso_voluntarios'::regclass AND indisunique
                 AND pg_get_indexdef(indexrelid) ILIKE '%(escala_id, policial_externo_id)%') THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_PREFLIGHT|legacy_conflict_targets_missing';
  END IF;
  SELECT oid INTO v FROM pg_class WHERE oid='public.drso_voluntarios'::regclass;
  IF NOT has_table_privilege('service_role',v,'SELECT') OR NOT has_table_privilege('service_role',v,'INSERT')
     OR NOT has_table_privilege('service_role',v,'UPDATE') OR NOT has_table_privilege('service_role',v,'DELETE') THEN
    RAISE EXCEPTION 'DRSO_PUBLISH_PREFLIGHT|service_acl_mismatch';
  END IF;
END
$gate$;
SELECT 'DRSO_PUBLISH_PREFLIGHT|status=PASS|scope=schema,roles,acl,constraints,legacy_conflict_targets' AS result;
ROLLBACK;
