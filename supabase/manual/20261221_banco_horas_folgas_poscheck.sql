-- Read-only post-check for the two Banco de Horas folga migrations.
-- Emits only a status marker; no identities or row data.
BEGIN TRANSACTION READ ONLY;

DO $postcheck$
DECLARE
  v_req oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_mov oid := pg_catalog.to_regclass('public.banco_horas_movimentacoes');
  v_units oid := pg_catalog.to_regclass('public.banco_horas_folgas_unidades');
  v_res oid := pg_catalog.to_regclass('public.banco_horas_folgas_reservas');
  v_hist oid := pg_catalog.to_regclass('public.banco_horas_folgas_unidades_historico');
  v_bad bigint;
  v_indexes integer;
  v_fks integer;
  v_funcs integer;
  v_guarded_funcs integer;
  v_triggers integer;
BEGIN
  IF v_req IS NULL OR v_mov IS NULL OR v_units IS NULL OR v_res IS NULL OR v_hist IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|object_missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid=v_units AND relrowsecurity)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid=v_res AND relrowsecurity)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid=v_hist AND relrowsecurity) THEN
    RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|rls';
  END IF;
  IF NOT pg_catalog.has_table_privilege('service_role',v_units,'SELECT')
     OR NOT pg_catalog.has_table_privilege('service_role',v_res,'SELECT')
     OR NOT pg_catalog.has_table_privilege('service_role',v_hist,'SELECT')
     OR pg_catalog.has_table_privilege('service_role',v_units,'INSERT')
     OR pg_catalog.has_table_privilege('service_role',v_units,'UPDATE')
     OR pg_catalog.has_table_privilege('service_role',v_units,'DELETE')
     OR pg_catalog.has_table_privilege('service_role',v_res,'INSERT')
     OR pg_catalog.has_table_privilege('service_role',v_res,'UPDATE')
     OR pg_catalog.has_table_privilege('service_role',v_res,'DELETE')
     OR pg_catalog.has_table_privilege('service_role',v_hist,'INSERT')
     OR pg_catalog.has_table_privilege('service_role',v_hist,'UPDATE')
     OR pg_catalog.has_table_privilege('service_role',v_hist,'DELETE')
     OR pg_catalog.has_table_privilege('anon',v_units,'SELECT')
     OR pg_catalog.has_table_privilege('authenticated',v_units,'SELECT')
     OR pg_catalog.has_table_privilege('anon',v_res,'SELECT')
     OR pg_catalog.has_table_privilege('authenticated',v_res,'SELECT')
     OR pg_catalog.has_table_privilege('anon',v_hist,'SELECT')
     OR pg_catalog.has_table_privilege('authenticated',v_hist,'SELECT') THEN
    RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|table_acl';
  END IF;

  SELECT count(*) INTO v_indexes
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_index i ON i.indexrelid=c.oid
  WHERE n.nspname='public' AND c.relkind='i' AND i.indisvalid AND i.indisready
    AND c.relname IN (
      'banco_horas_folgas_unidades_disponiveis_idx','banco_horas_folgas_unidades_origem_ordem_uidx',
      'banco_horas_folgas_reserva_ativa_unidade_uidx','banco_horas_folgas_reserva_solicitacao_uidx',
      'banco_horas_folgas_reservas_situacao_idx','banco_horas_folgas_unidades_historico_unidade_idx',
      'banco_horas_movimentacoes_folga_unidade_uidx');
  IF v_indexes<>7 THEN RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|indexes'; END IF;

  SELECT count(*) INTO v_fks
  FROM pg_catalog.pg_constraint
  WHERE contype='f' AND convalidated AND conrelid IN (v_req,v_mov,v_units,v_res,v_hist);
  IF v_fks<12 OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE contype='f' AND NOT convalidated AND conrelid IN (v_req,v_mov,v_units,v_res,v_hist)
  ) THEN
    RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|foreign_keys';
  END IF;

  SELECT count(*) INTO v_funcs
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname IN (
    'registrar_utilizacao_folga_banco_horas_v2','analisar_solicitacao_banco_horas_v3',
    'solicitar_dispensa_folga_banco_horas_v1','cancelar_solicitacao_banco_horas_v1',
    'registrar_movimentacao_banco_horas_audit_v1','editar_movimentacao_banco_horas_audit_v1',
    'excluir_movimentacao_banco_horas_audit_v1','conceder_folga_banco_horas_audit_v1',
    'utilizar_folga_banco_horas_audit_v1');
  IF v_funcs<>9 THEN RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|function_set'; END IF;
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef(
       pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)'))
       )<>'76638f61ba13764eba8939b29d790e34'
     OR pg_catalog.md5(pg_catalog.pg_get_functiondef(
       pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)'))
       )<>'edc2b7bcc96abdb052eb20564fe61fa4' THEN
    RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|post_migration_rpc_fingerprint';
  END IF;
  SELECT count(*) INTO v_guarded_funcs
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname IN (
    'registrar_utilizacao_folga_banco_horas_v2','analisar_solicitacao_banco_horas_v3',
    'solicitar_dispensa_folga_banco_horas_v1','cancelar_solicitacao_banco_horas_v1',
    'registrar_movimentacao_banco_horas_audit_v1','editar_movimentacao_banco_horas_audit_v1',
    'excluir_movimentacao_banco_horas_audit_v1','conceder_folga_banco_horas_audit_v1',
    'utilizar_folga_banco_horas_audit_v1','bloquear_alteracao_historico_folga_v1',
    'registrar_historico_unidade_folga_v1','proteger_integridade_folga_movimentacao_v1',
    'sincronizar_unidades_folga_banco_horas_v1')
    AND p.prosecdef
    AND pg_catalog.pg_get_userbyid(p.proowner)='postgres'
    AND EXISTS (
      SELECT 1 FROM pg_catalog.unnest(coalesce(p.proconfig,ARRAY[]::text[])) AS cfg(setting)
      WHERE cfg.setting LIKE 'search_path=pg_catalog%'
    );
  IF v_guarded_funcs<>13 THEN
    RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|function_owner_security_search_path';
  END IF;
  IF pg_catalog.has_function_privilege('anon','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.solicitar_dispensa_folga_banco_horas_v1(uuid,uuid,numeric,date,text,text,text,text)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.cancelar_solicitacao_banco_horas_v1(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|rpc_acl';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM (VALUES
      (pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)'),ARRAY['postgres','service_role']::text[]),
      (pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)'),ARRAY['postgres','service_role']::text[])
    ) expected(function_oid,grantees)
    JOIN pg_catalog.pg_proc p ON p.oid=expected.function_oid
    LEFT JOIN LATERAL pg_catalog.aclexplode(
      coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))
    ) acl ON true
    GROUP BY expected.function_oid,expected.grantees,p.proowner
    HAVING pg_catalog.pg_get_userbyid(p.proowner)<>'postgres'
       OR count(*)<>pg_catalog.cardinality(expected.grantees)
       OR pg_catalog.array_agg(
            CASE WHEN acl.grantee=0 THEN 'PUBLIC'::text ELSE pg_catalog.pg_get_userbyid(acl.grantee)::text END
            ORDER BY CASE WHEN acl.grantee=0 THEN 'PUBLIC'::text ELSE pg_catalog.pg_get_userbyid(acl.grantee)::text END
          )<>expected.grantees
       OR pg_catalog.bool_or(acl.grantor<>p.proowner OR acl.privilege_type<>'EXECUTE' OR acl.is_grantable)
  ) THEN
    RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|rpc_acl_exact';
  END IF;
  IF pg_catalog.has_function_privilege('anon','public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.utilizar_folga_banco_horas_audit_v1(uuid,text,uuid,date,numeric,text,text,text)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.utilizar_folga_banco_horas_audit_v1(uuid,text,uuid,date,numeric,text,text,text)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.utilizar_folga_banco_horas_audit_v1(uuid,text,uuid,date,numeric,text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|admin_rpc_acl';
  END IF;
  IF pg_catalog.has_function_privilege('service_role','public.bloquear_alteracao_historico_folga_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.bloquear_alteracao_historico_folga_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.bloquear_alteracao_historico_folga_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('service_role','public.registrar_historico_unidade_folga_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.registrar_historico_unidade_folga_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.registrar_historico_unidade_folga_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('service_role','public.proteger_integridade_folga_movimentacao_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.proteger_integridade_folga_movimentacao_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.proteger_integridade_folga_movimentacao_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('service_role','public.sincronizar_unidades_folga_banco_horas_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.sincronizar_unidades_folga_banco_horas_v1()','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.sincronizar_unidades_folga_banco_horas_v1()','EXECUTE') THEN
    RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|trigger_function_acl';
  END IF;

  SELECT count(*) INTO v_triggers
  FROM pg_catalog.pg_trigger
  WHERE NOT tgisinternal AND (
    (tgrelid=v_req AND tgname IN ('notificacoes_banco_horas_v1','banco_horas_dispensa_aplicacao_escala_estado_v1'))
    OR (tgrelid=v_mov AND tgname IN ('banco_horas_movimentacoes_audit_row',
       'banco_horas_proteger_integridade_folga_movimentacao_v1','sincronizar_unidades_folga_banco_horas_v1'))
    OR (tgrelid=v_units AND tgname='banco_horas_folgas_unidades_historico_v1')
    OR (tgrelid=v_hist AND tgname='banco_horas_folgas_unidades_historico_append_only'));
  IF v_triggers<>7 THEN RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|triggers'; END IF;

  SELECT count(*) INTO v_bad
  FROM (
    SELECT coalesce(l.policial_id,u.policial_id) AS policial_id,
           coalesce(l.saldo,0) AS saldo,
           coalesce(u.ativas,0) AS ativas
    FROM (
      SELECT policial_id,
        sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                 WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END)::integer AS saldo
      FROM public.banco_horas_movimentacoes GROUP BY policial_id
    ) l
    FULL JOIN (
      SELECT policial_id,
        count(*) FILTER (WHERE situacao IN ('disponivel','reservada'))::integer AS ativas
      FROM public.banco_horas_folgas_unidades GROUP BY policial_id
    ) u USING (policial_id)
  ) balance
  WHERE saldo<>ativas;
  IF v_bad<>0 THEN RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|ledger_unit_balance'; END IF;

  SELECT count(*) INTO v_bad
  FROM public.banco_horas_folgas_reservas r
  JOIN public.banco_horas_solicitacoes q ON q.id=r.solicitacao_id
  JOIN public.banco_horas_folgas_unidades u ON u.id=r.folga_unidade_id
  WHERE (r.situacao='reservada' AND (q.status<>'pendente' OR q.tipo<>'dispensa' OR q.origem_dispensa<>'folga' OR u.situacao<>'reservada'))
     OR (r.situacao='consumida' AND (q.status<>'deferida' OR u.situacao<>'utilizada'
       OR NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes m
          WHERE m.folga_unidade_id=u.id AND m.tipo='utilizacao_folga')))
     OR (r.situacao='liberada' AND q.status NOT IN ('indeferida','cancelada'));
  IF v_bad<>0 THEN RAISE EXCEPTION 'BH_FOLGAS_POSTCHECK_FAIL|reservation_consistency'; END IF;

  RAISE NOTICE 'BH_FOLGAS_POSTCHECK|status=PASS|rls_acl=ok|indexes=7|fks=validated|triggers=preserved|legacy_balance=consistent|reservations=consistent';
END;
$postcheck$;

ROLLBACK;
