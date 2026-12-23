\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;

DO $poscheck$
DECLARE
  v_table oid := pg_catalog.to_regclass('public.banco_horas_folgas_estornos');
  v_active oid := pg_catalog.to_regclass('public.banco_horas_folgas_utilizacoes_ativas');
  v_rpc oid := pg_catalog.to_regprocedure('public.estornar_utilizacao_folga_banco_horas_v1(uuid,text,uuid,text)');
  v_active_trigger_fn oid := pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_ativa_banco_horas_v1()');
  v_v2 oid := pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)');
  v_apply oid := pg_catalog.to_regprocedure('public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid)');
BEGIN
  IF pg_catalog.current_setting('server_version_num')::integer <> 170006
     OR v_table IS NULL OR v_active IS NULL OR v_rpc IS NULL
     OR v_active_trigger_fn IS NULL OR v_v2 IS NULL OR v_apply IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_POSCHECK|required_object_missing';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid=v_table)
     OR pg_catalog.pg_get_userbyid((SELECT relowner FROM pg_catalog.pg_class WHERE oid=v_table)) <> 'postgres'
     OR pg_catalog.has_table_privilege('anon',v_table,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR pg_catalog.has_table_privilege('authenticated',v_table,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR pg_catalog.has_table_privilege('service_role',v_table,'INSERT,UPDATE,DELETE,TRUNCATE')
     OR NOT pg_catalog.has_table_privilege('service_role',v_table,'SELECT') THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_POSCHECK|table_rls_acl_mismatch';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid=v_active)
     OR pg_catalog.pg_get_userbyid((SELECT relowner FROM pg_catalog.pg_class WHERE oid=v_active)) <> 'postgres'
     OR pg_catalog.has_table_privilege('anon',v_active,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR pg_catalog.has_table_privilege('authenticated',v_active,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR pg_catalog.has_table_privilege('service_role',v_active,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_POSCHECK|active_table_rls_acl_mismatch';
  END IF;
  IF pg_catalog.to_regclass('public.banco_horas_movimentacoes_folga_unidade_uidx') IS NOT NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_constraint
       WHERE conrelid=v_active AND conname='banco_horas_folgas_utilizacoes_ativas_pkey'
         AND contype='p' AND pg_catalog.pg_get_constraintdef(oid) LIKE '%(folga_unidade_id)%'
     ) OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_constraint
       WHERE conrelid=v_active AND conname='banco_horas_folgas_utilizacoes_ativas_movimentacao_id_key'
         AND contype='u'
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_POSCHECK|active_unique_guard_mismatch';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger
       WHERE tgrelid='public.banco_horas_movimentacoes'::regclass
         AND tgname='banco_horas_folga_utilizacao_ativa_v1'
         AND NOT tgisinternal AND tgenabled='O' AND tgtype=21
         AND tgconstraint<>0 AND tgdeferrable AND tginitdeferred
     ) OR NOT (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid=v_active_trigger_fn)
     OR pg_catalog.pg_get_userbyid((SELECT proowner FROM pg_catalog.pg_proc WHERE oid=v_active_trigger_fn))<>'postgres'
     OR NOT ((SELECT proconfig FROM pg_catalog.pg_proc WHERE oid=v_active_trigger_fn) @> ARRAY['search_path=pg_catalog, pg_temp'])
     OR pg_catalog.has_function_privilege('anon',v_active_trigger_fn,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_active_trigger_fn,'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role',v_active_trigger_fn,'EXECUTE')
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc p
       CROSS JOIN LATERAL pg_catalog.aclexplode(
         COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))
       ) acl
       WHERE p.oid=v_active_trigger_fn AND acl.grantee=0 AND acl.privilege_type='EXECUTE'
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_POSCHECK|active_trigger_security_mismatch';
  END IF;
  IF EXISTS (
       SELECT 1
       FROM public.banco_horas_movimentacoes m
       LEFT JOIN public.banco_horas_folgas_utilizacoes_ativas a
         ON a.movimentacao_id=m.id AND a.folga_unidade_id=m.folga_unidade_id AND a.policial_id=m.policial_id
       WHERE m.tipo='utilizacao_folga' AND m.folga_unidade_id IS NOT NULL
         AND a.movimentacao_id IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM public.banco_horas_folgas_estornos e
           WHERE e.movimentacao_original_id=m.id
         )
     ) OR EXISTS (
       SELECT 1
       FROM public.banco_horas_movimentacoes m
       JOIN public.banco_horas_folgas_utilizacoes_ativas a ON a.movimentacao_id=m.id
       WHERE m.tipo='utilizacao_folga' AND m.folga_unidade_id IS NULL
     ) OR EXISTS (
       SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas a
       JOIN public.banco_horas_folgas_estornos e
         ON e.movimentacao_original_id=a.movimentacao_id
     ) OR EXISTS (
       SELECT 1
       FROM public.banco_horas_folgas_utilizacoes_ativas a
       LEFT JOIN public.banco_horas_movimentacoes m ON m.id=a.movimentacao_id
       JOIN public.banco_horas_folgas_unidades u ON u.id=a.folga_unidade_id
       WHERE m.id IS NULL OR m.tipo<>'utilizacao_folga' OR u.situacao<>'utilizada'
          OR m.folga_unidade_id IS DISTINCT FROM a.folga_unidade_id
          OR m.policial_id IS DISTINCT FROM a.policial_id
     ) OR EXISTS (
       SELECT 1
       FROM public.banco_horas_folgas_utilizacoes_ativas a
       JOIN public.banco_horas_movimentacoes m ON m.id=a.movimentacao_id
       JOIN public.banco_horas_folgas_reservas r ON r.folga_unidade_id=a.folga_unidade_id
       WHERE r.situacao='reservada'
          OR (r.situacao='consumida' AND r.solicitacao_id IS DISTINCT FROM m.solicitacao_id)
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_POSCHECK|active_use_registry_mismatch';
  END IF;
  IF EXISTS (
       SELECT 1
       FROM pg_catalog.pg_proc p
       CROSS JOIN LATERAL pg_catalog.aclexplode(
         COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))
       ) acl
       WHERE p.oid=v_rpc AND acl.grantee=0 AND acl.privilege_type='EXECUTE'
     )
     OR pg_catalog.has_function_privilege('anon',v_rpc,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_rpc,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_rpc,'EXECUTE')
     OR pg_catalog.pg_get_userbyid((SELECT proowner FROM pg_catalog.pg_proc WHERE oid=v_rpc)) <> 'postgres'
     OR NOT (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid=v_rpc)
     OR NOT ((SELECT proconfig FROM pg_catalog.pg_proc WHERE oid=v_rpc) @> ARRAY['search_path=pg_catalog, pg_temp']) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_POSCHECK|rpc_security_mismatch';
  END IF;
  IF pg_catalog.has_function_privilege('anon',v_v2,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_v2,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_v2,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_apply,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_apply,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_apply,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_POSCHECK|published_rpc_acl_changed';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger
       WHERE tgrelid=v_table AND tgname='banco_horas_folgas_estornos_append_only'
         AND NOT tgisinternal AND tgenabled='O'
     ) OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_constraint
       WHERE conrelid=v_table AND conname='banco_horas_folgas_estornos_original_uidx'
         AND contype='u'
     ) OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_constraint
       WHERE conrelid=v_table AND contype='u'
         AND pg_catalog.pg_get_constraintdef(oid) LIKE '%(folga_unidade_id)%'
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_POSCHECK|append_only_or_cycle_constraints_mismatch';
  END IF;
  RAISE NOTICE 'BH_FOLGA_ESTORNO_POSCHECK|status=PASS|rls_acl=ok|rpc_secdef_service_role_only=ok|v2_acl=preserved|active_unique=ok|history=preserved|unit_reusable=ok';
END;
$poscheck$;

ROLLBACK;
