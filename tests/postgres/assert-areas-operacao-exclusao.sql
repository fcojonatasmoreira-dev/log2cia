BEGIN;
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;
DO $isolation_guard$
BEGIN
  BEGIN
    PERFORM public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000006', true);
    RAISE EXCEPTION 'RPC aceitou isolamento com snapshot fixo.';
  EXCEPTION WHEN SQLSTATE '25000' THEN NULL;
  END;
END
$isolation_guard$;
ROLLBACK;

SET ROLE service_role;
DO $direct_delete_guard$
BEGIN
  BEGIN
    DELETE FROM public.macroareas_operacao
     WHERE id = '10000000-0000-4000-8000-000000000006';
    RAISE EXCEPTION 'service_role excluiu área diretamente, fora da RPC.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.macroareas_operacao WHERE id = '10000000-0000-4000-8000-000000000006') THEN
    RAISE EXCEPTION 'O DELETE direto alterou uma área mesmo após a recusa.';
  END IF;
  BEGIN
    DELETE FROM public.microareas_operacao
     WHERE id = '20000000-0000-4000-8000-000000000005';
    RAISE EXCEPTION 'service_role excluiu microárea diretamente, fora da RPC.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.microareas_operacao WHERE id = '20000000-0000-4000-8000-000000000005') THEN
    RAISE EXCEPTION 'O DELETE direto removeu a microárea após a recusa.';
  END IF;
  BEGIN
    TRUNCATE public.macroareas_operacao CASCADE;
    RAISE EXCEPTION 'service_role executou TRUNCATE CASCADE nas macroáreas.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    TRUNCATE public.microareas_operacao CASCADE;
    RAISE EXCEPTION 'service_role executou TRUNCATE nas microáreas.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.macroareas_operacao WHERE id = '10000000-0000-4000-8000-000000000006')
     OR NOT EXISTS (SELECT 1 FROM public.microareas_operacao WHERE id = '20000000-0000-4000-8000-000000000005') THEN
    RAISE EXCEPTION 'Uma tentativa de TRUNCATE alterou os cadastros de áreas.';
  END IF;
END
$direct_delete_guard$;
RESET ROLE;

DO $assertions$
DECLARE
  v_result jsonb;
BEGIN
  IF has_function_privilege('anon', 'public.excluir_area_operacao_v1(text,uuid,boolean)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.excluir_area_operacao_v1(text,uuid,boolean)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.excluir_area_operacao_v1(text,uuid,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ACL da RPC de exclusão incorreta.';
  END IF;

  IF NOT (has_table_privilege('service_role', 'public.macroareas_operacao', 'SELECT')
          AND has_table_privilege('service_role', 'public.macroareas_operacao', 'INSERT')
          AND has_table_privilege('service_role', 'public.macroareas_operacao', 'UPDATE')
          AND has_table_privilege('service_role', 'public.macroareas_operacao', 'DELETE')
          AND has_table_privilege('service_role', 'public.macroareas_operacao', 'TRUNCATE')
          AND has_table_privilege('service_role', 'public.microareas_operacao', 'SELECT')
          AND has_table_privilege('service_role', 'public.microareas_operacao', 'INSERT')
          AND has_table_privilege('service_role', 'public.microareas_operacao', 'UPDATE')
          AND has_table_privilege('service_role', 'public.microareas_operacao', 'DELETE')
          AND has_table_privilege('service_role', 'public.microareas_operacao', 'TRUNCATE')) THEN
    RAISE EXCEPTION 'Os grants existentes de service_role nas áreas foram alterados.';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.areas_operacao_exclusao_autorizacoes'::regclass)
     OR EXISTS (
       SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']::name[]) AS roles(role_name)
       WHERE has_table_privilege(roles.role_name, 'public.areas_operacao_exclusao_autorizacoes', 'SELECT')
          OR has_table_privilege(roles.role_name, 'public.areas_operacao_exclusao_autorizacoes', 'INSERT')
          OR has_table_privilege(roles.role_name, 'public.areas_operacao_exclusao_autorizacoes', 'UPDATE')
          OR has_table_privilege(roles.role_name, 'public.areas_operacao_exclusao_autorizacoes', 'DELETE')
          OR has_table_privilege(roles.role_name, 'public.areas_operacao_exclusao_autorizacoes', 'TRUNCATE')
     ) THEN
    RAISE EXCEPTION 'A tabela interna de autorização não está isolada.';
  END IF;
  IF (SELECT count(*) FROM pg_trigger
      WHERE tgrelid IN ('public.macroareas_operacao'::regclass, 'public.microareas_operacao'::regclass)
        AND tgname IN (
          'macroareas_operacao_exclusao_guard', 'microareas_operacao_exclusao_guard',
          'macroareas_operacao_truncate_guard', 'microareas_operacao_truncate_guard'
        )
        AND NOT tgisinternal) <> 4 THEN
    RAISE EXCEPTION 'Os guards de DELETE das áreas não estão ativos.';
  END IF;
  IF EXISTS (
       SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']::name[]) AS roles(role_name)
       WHERE has_function_privilege(roles.role_name, 'public.area_operacao_tem_vinculos_v1(text,uuid)', 'EXECUTE')
          OR has_function_privilege(roles.role_name, 'public.area_operacao_exclusao_guard_v1()', 'EXECUTE')
          OR has_function_privilege(roles.role_name, 'public.area_operacao_truncate_guard_v1()', 'EXECUTE')
     ) THEN
    RAISE EXCEPTION 'service_role recebeu execução direta de função interna.';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.solicitacao_evento_definir_area(uuid,uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.solicitacao_evento_definir_area(uuid,uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.solicitacao_evento_definir_area(uuid,uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ACL da RPC de indicação de área foi alterada.';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.solicitacao_evento_areas_historico'::regclass)
     OR has_table_privilege('anon', 'public.solicitacao_evento_areas_historico', 'SELECT')
     OR has_table_privilege('authenticated', 'public.solicitacao_evento_areas_historico', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.solicitacao_evento_areas_historico', 'SELECT') THEN
    RAISE EXCEPTION 'RLS/ACL do histórico de indicação de Eventos incorretos.';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conrelid = 'public.solicitacoes_eventos'::regclass
         AND confrelid = 'public.macroareas_operacao'::regclass
         AND conname = 'solicitacoes_eventos_macroarea_responsavel_id_fkey'
         AND contype = 'f' AND confdeltype = 'r' AND convalidated
     ) OR NOT EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conrelid = 'public.solicitacao_evento_areas_historico'::regclass
         AND confrelid = 'public.macroareas_operacao'::regclass
         AND contype = 'f' AND confdeltype = 'r' AND convalidated
     ) THEN
    RAISE EXCEPTION 'FKs dos vínculos atuais e históricos de Eventos não protegem as áreas contra exclusão.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.contype = 'f'
      AND c.conrelid = 'public.viaturas'::regclass
      AND c.confrelid = 'public.macroareas_operacao'::regclass
      AND c.conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = 'public.viaturas'::regclass AND attname = 'macroarea_id')]::smallint[]
      AND c.confdeltype = 'n'
  ) THEN
    RAISE EXCEPTION 'O cenário sintético não contém a FK viaturas ON DELETE SET NULL esperada.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE contype = 'f'
      AND confrelid IN ('public.macroareas_operacao'::regclass, 'public.microareas_operacao'::regclass)
      AND confdeltype IN ('c', 'd')
  ) THEN
    RAISE EXCEPTION 'Há FK com cascata ou valor padrão automático.';
  END IF;

  BEGIN
    PERFORM public.excluir_area_operacao_v1('microarea', '20000000-0000-4000-8000-000000000005', false);
    RAISE EXCEPTION 'RPC aceitou ausência de confirmação.';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  FOREACH v_result IN ARRAY ARRAY[
    public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000001', true),
    public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000002', true),
    public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000003', true),
    public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000004', true),
    public.excluir_area_operacao_v1('microarea', '20000000-0000-4000-8000-000000000002', true),
    public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000008', true)
  ] LOOP
    IF v_result <> '{"excluida": false, "motivo": "vinculada"}'::jsonb THEN
      RAISE EXCEPTION 'RPC não bloqueou um vínculo sintético.';
    END IF;
  END LOOP;
  IF (SELECT macroarea_id FROM public.viaturas WHERE id = '30000000-0000-4000-8000-000000000001')
       IS DISTINCT FROM '10000000-0000-4000-8000-000000000002'::uuid THEN
    RAISE EXCEPTION 'A tentativa de excluir macroárea vinculada alterou a viatura.';
  END IF;
  IF (SELECT macroarea_responsavel_id FROM public.solicitacoes_eventos WHERE id = '70000000-0000-4000-8000-000000000008')
       IS DISTINCT FROM '10000000-0000-4000-8000-000000000008'::uuid
     OR NOT EXISTS (
       SELECT 1 FROM public.solicitacao_evento_areas_historico
       WHERE evento_id = '70000000-0000-4000-8000-000000000008'
         AND macroarea_id = '10000000-0000-4000-8000-000000000008'
     ) THEN
    RAISE EXCEPTION 'Vínculo ou histórico do evento foi alterado ao bloquear a exclusão.';
  END IF;

  v_result := public.excluir_area_operacao_v1('microarea', '20000000-0000-4000-8000-000000000005', true);
  IF v_result <> '{"excluida": true}'::jsonb THEN
    RAISE EXCEPTION 'RPC não excluiu microárea sintética sem vínculos.';
  END IF;

  v_result := public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000005', true);
  IF v_result <> '{"excluida": true}'::jsonb THEN
    RAISE EXCEPTION 'RPC não excluiu macroárea sintética sem vínculos.';
  END IF;

  v_result := public.excluir_area_operacao_v1('microarea', '20000000-0000-4000-8000-000000000001', true);
  IF v_result <> '{"excluida": true}'::jsonb THEN
    RAISE EXCEPTION 'A referência normal da microárea à macroárea impediu exclusão segura.';
  END IF;

  v_result := public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000001', true);
  IF v_result <> '{"excluida": true}'::jsonb THEN
    RAISE EXCEPTION 'RPC não excluiu macroárea depois da remoção autorizada de suas microáreas.';
  END IF;

  IF (SELECT count(*) FROM public.macroareas_operacao WHERE id IN (
       '10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003',
       '10000000-0000-4000-8000-000000000004')) <> 3
     OR NOT EXISTS (SELECT 1 FROM public.microareas_operacao WHERE id = '20000000-0000-4000-8000-000000000002') THEN
    RAISE EXCEPTION 'Alguma área vinculada foi removida.';
  END IF;
END
$assertions$;

SET ROLE anon;
DO $denied$
BEGIN
  BEGIN
    PERFORM public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000006', true);
    RAISE EXCEPTION 'anon executou RPC protegida.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$denied$;
RESET ROLE;

SET ROLE authenticated;
DO $denied$
BEGIN
  BEGIN
    PERFORM public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000006', true);
    RAISE EXCEPTION 'authenticated executou RPC protegida.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$denied$;
RESET ROLE;

SET ROLE service_role;
DO $service$
DECLARE v_result jsonb;
BEGIN
  v_result := public.excluir_area_operacao_v1('macroarea', '10000000-0000-4000-8000-000000000006', true);
  IF v_result <> '{"excluida": true}'::jsonb THEN
    RAISE EXCEPTION 'service_role não executou exclusão autorizada via RPC.';
  END IF;
END
$service$;
RESET ROLE;

SELECT 'AREAS_DELETE_SQL_ASSERTIONS|status=PASS|synthetic_fk_cases=7|set_null_preserved=1|event_fk=verified|acl=verified|truncate_guard=verified' AS result;
