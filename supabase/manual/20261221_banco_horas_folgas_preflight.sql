-- Read-only preflight for the two Banco de Horas folga migrations.
-- Prints only migration state and aggregate invariant status; no identities.
BEGIN TRANSACTION READ ONLY;

DO $preflight$
DECLARE
  v_req oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_mov oid := pg_catalog.to_regclass('public.banco_horas_movimentacoes');
  v_pol oid := pg_catalog.to_regclass('public.policiais');
  v_v2 oid := pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)');
  v_v3 oid := pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)');
  v_m1 integer;
  v_m2 integer;
  v_negative bigint;
  v_pending_without_balance bigint;
  v_locks bigint;
BEGIN
  IF current_database()<>'postgres' OR current_user<>'postgres'
     OR pg_catalog.current_setting('server_version_num')::integer<170000 THEN
    RAISE EXCEPTION 'BH_FOLGAS_PREFLIGHT_ABORT|identity_or_version';
  END IF;
  IF v_req IS NULL OR v_mov IS NULL OR v_pol IS NULL OR v_v2 IS NULL OR v_v3 IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGAS_PREFLIGHT_ABORT|required_object_missing';
  END IF;
  IF NOT pg_catalog.has_table_privilege('service_role',v_req,'SELECT')
     OR NOT pg_catalog.has_table_privilege('service_role',v_req,'UPDATE')
     OR NOT pg_catalog.has_table_privilege('service_role',v_mov,'SELECT')
     OR NOT pg_catalog.has_table_privilege('service_role',v_mov,'INSERT')
     OR NOT pg_catalog.has_table_privilege('service_role',v_mov,'UPDATE')
     OR pg_catalog.has_table_privilege('anon',v_req,'SELECT')
     OR pg_catalog.has_table_privilege('anon',v_req,'INSERT')
     OR pg_catalog.has_table_privilege('anon',v_req,'UPDATE')
     OR pg_catalog.has_table_privilege('anon',v_req,'DELETE')
     OR pg_catalog.has_table_privilege('authenticated',v_req,'SELECT')
     OR pg_catalog.has_table_privilege('authenticated',v_req,'INSERT')
     OR pg_catalog.has_table_privilege('authenticated',v_req,'UPDATE')
     OR pg_catalog.has_table_privilege('authenticated',v_req,'DELETE')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='service_role' AND rolbypassrls)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid=v_req AND relrowsecurity)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid=v_mov AND relrowsecurity) THEN
    RAISE EXCEPTION 'BH_FOLGAS_PREFLIGHT_ABORT|base_acl_rls';
  END IF;

  SELECT
    (SELECT count(*) FROM pg_catalog.pg_attribute
     WHERE attrelid=v_req AND attname IN ('aplicacao_escala_status','aplicacao_escala_por','aplicacao_escala_em') AND NOT attisdropped)
    + (SELECT count(*) FROM pg_catalog.pg_constraint
       WHERE conrelid=v_req AND conname IN ('banco_horas_solicitacoes_aplicacao_escala_por_fkey','banco_horas_solicitacoes_aplicacao_escala_estado_check'))
    + (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='banco_horas_dispensa_aplicacao_escala_estado_v1')
    + (SELECT count(*) FROM pg_catalog.pg_trigger
       WHERE tgrelid=v_req AND tgname='banco_horas_dispensa_aplicacao_escala_estado_v1' AND NOT tgisinternal)
  INTO v_m1;

  SELECT
    (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN (
       'banco_horas_folgas_unidades','banco_horas_folgas_reservas','banco_horas_folgas_unidades_historico'))
    + (SELECT count(*) FROM pg_catalog.pg_attribute
       WHERE NOT attisdropped AND (
         (attrelid=v_mov AND attname='folga_unidade_id')
         OR (attrelid=v_req AND attname IN ('cancelada_por','cancelada_em'))))
    + (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname IN (
         'bloquear_alteracao_historico_folga_v1','registrar_historico_unidade_folga_v1',
         'proteger_integridade_folga_movimentacao_v1','sincronizar_unidades_folga_banco_horas_v1',
         'solicitar_dispensa_folga_banco_horas_v1','cancelar_solicitacao_banco_horas_v1'))
    + (SELECT count(*) FROM pg_catalog.pg_trigger
       WHERE NOT tgisinternal AND (
         (tgrelid=pg_catalog.to_regclass('public.banco_horas_folgas_unidades_historico') AND tgname='banco_horas_folgas_unidades_historico_append_only')
         OR (tgrelid=pg_catalog.to_regclass('public.banco_horas_folgas_unidades') AND tgname='banco_horas_folgas_unidades_historico_v1')
         OR (tgrelid=v_mov AND tgname='banco_horas_proteger_integridade_folga_movimentacao_v1')
         OR (tgrelid=v_mov AND tgname='sincronizar_unidades_folga_banco_horas_v1')))
    + (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relkind='i' AND c.relname IN (
         'banco_horas_folgas_unidades_disponiveis_idx','banco_horas_folgas_unidades_origem_ordem_uidx',
         'banco_horas_folgas_reserva_ativa_unidade_uidx','banco_horas_folgas_reserva_solicitacao_uidx',
         'banco_horas_folgas_reservas_situacao_idx','banco_horas_folgas_unidades_historico_unidade_idx',
         'banco_horas_movimentacoes_folga_unidade_uidx'))
  INTO v_m2;

  IF v_m1 NOT IN (0,7) OR v_m2 NOT IN (0,23) OR (v_m1=0 AND v_m2<>0) THEN
    RAISE EXCEPTION 'BH_FOLGAS_PREFLIGHT_ABORT|partial_or_inconsistent_migration_state';
  END IF;
  IF NOT pg_catalog.has_function_privilege('service_role',v_v2,'EXECUTE')
     OR (v_m2=0 AND (NOT pg_catalog.has_function_privilege('anon',v_v2,'EXECUTE')
                     OR NOT pg_catalog.has_function_privilege('authenticated',v_v2,'EXECUTE')))
     OR (v_m2=23 AND (pg_catalog.has_function_privilege('anon',v_v2,'EXECUTE')
                      OR pg_catalog.has_function_privilege('authenticated',v_v2,'EXECUTE')))
     OR NOT pg_catalog.has_function_privilege('service_role',v_v3,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_v3,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_v3,'EXECUTE')
     OR EXISTS (
       SELECT 1
       FROM (VALUES
         (v_v2,CASE WHEN v_m2=0 THEN ARRAY['anon','authenticated','postgres','service_role']::text[]
                    ELSE ARRAY['postgres','service_role']::text[] END),
         (v_v3,ARRAY['postgres','service_role']::text[])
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
    RAISE EXCEPTION 'BH_FOLGAS_PREFLIGHT_ABORT|rpc_acl_mismatch';
  END IF;
  IF v_m2=0 AND (
       pg_catalog.md5(pg_catalog.pg_get_functiondef(v_v2))<>'262a29c31bbb5dbcb116633209bb83ff'
       OR pg_catalog.md5(pg_catalog.pg_get_functiondef(v_v3))<>'8c328842e13d9e176646f596c56fa1a7'
     ) THEN
    RAISE EXCEPTION 'BH_FOLGAS_PREFLIGHT_ABORT|base_rpc_fingerprint';
  ELSIF v_m2=23 AND (
       pg_catalog.md5(pg_catalog.pg_get_functiondef(v_v2))<>'76638f61ba13764eba8939b29d790e34'
       OR pg_catalog.md5(pg_catalog.pg_get_functiondef(v_v3))<>'edc2b7bcc96abdb052eb20564fe61fa4'
     ) THEN
    RAISE EXCEPTION 'BH_FOLGAS_PREFLIGHT_ABORT|post_migration_rpc_fingerprint';
  END IF;
  IF v_m1=7 AND EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid=v_req AND NOT attisdropped AND (
      (attname='aplicacao_escala_status' AND atttypid<>'pg_catalog.text'::pg_catalog.regtype)
      OR (attname='aplicacao_escala_por' AND atttypid<>'pg_catalog.uuid'::pg_catalog.regtype)
      OR (attname='aplicacao_escala_em' AND atttypid<>'pg_catalog.timestamptz'::pg_catalog.regtype))) THEN
    RAISE EXCEPTION 'BH_FOLGAS_PREFLIGHT_ABORT|application_columns_type';
  END IF;

  SELECT count(*) INTO v_negative FROM (
    SELECT m.policial_id FROM public.banco_horas_movimentacoes m GROUP BY m.policial_id
    HAVING sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas
                    WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END)<0
  ) s;
  SELECT count(*) INTO v_pending_without_balance FROM (
    SELECT q.policial_id FROM public.banco_horas_solicitacoes q
    LEFT JOIN (
      SELECT m.policial_id,
        sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas
                 WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END)::integer AS saldo
      FROM public.banco_horas_movimentacoes m GROUP BY m.policial_id
    ) s ON s.policial_id=q.policial_id
    WHERE q.tipo='dispensa' AND q.origem_dispensa='folga' AND q.status='pendente'
    GROUP BY q.policial_id,s.saldo
    HAVING count(*)>coalesce(s.saldo,0)
  ) p;
  IF v_negative<>0 OR v_pending_without_balance<>0 THEN
    RAISE EXCEPTION 'BH_FOLGAS_PREFLIGHT_ABORT|legacy_balance_inconsistent';
  END IF;

  SELECT count(*) INTO v_locks
  FROM pg_catalog.pg_locks l
  WHERE l.pid<>pg_catalog.pg_backend_pid() AND l.granted
    AND l.database=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
    AND l.relation IN (v_req,v_mov,v_pol);
  IF v_locks<>0 THEN RAISE EXCEPTION 'BH_FOLGAS_PREFLIGHT_ABORT|conflicting_locks'; END IF;

  RAISE NOTICE 'BH_FOLGAS_PREFLIGHT|status=PASS|migration1=%|migration2=%|legacy_balance=consistent|locks=0',
    CASE WHEN v_m1=0 THEN 'absent' ELSE 'complete' END,
    CASE WHEN v_m2=0 THEN 'absent' ELSE 'complete' END;
END;
$preflight$;

ROLLBACK;
