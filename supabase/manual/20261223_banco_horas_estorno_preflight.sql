\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;

DO $preflight$
DECLARE
  v_v2 oid := pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)');
  v_apply oid := pg_catalog.to_regprocedure('public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid)');
  v_postgres oid := pg_catalog.to_regrole('postgres');
  v_legacy_unlinked_uses bigint;
BEGIN
  IF pg_catalog.current_setting('server_version_num')::integer <> 170006
     OR pg_catalog.to_regclass('public.banco_horas_movimentacoes') IS NULL
     OR pg_catalog.to_regclass('public.banco_horas_folgas_unidades') IS NULL
     OR pg_catalog.to_regclass('public.banco_horas_folgas_reservas') IS NULL
     OR pg_catalog.to_regclass('public.banco_horas_folgas_unidades_historico') IS NULL
     OR v_v2 IS NULL OR v_apply IS NULL OR v_postgres IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|required_application_schema_missing';
  END IF;
  IF current_user<>'postgres' AND NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=current_user AND rolsuper
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|migration_executor_not_postgres_or_superuser';
  END IF;
  IF NOT pg_catalog.has_schema_privilege(v_postgres,'public','CREATE')
     OR (SELECT count(*) FROM pg_catalog.pg_class c
         WHERE c.oid IN (
           'public.banco_horas_movimentacoes'::regclass,
           'public.banco_horas_folgas_unidades'::regclass,
           'public.banco_horas_folgas_reservas'::regclass
         ) AND c.relowner=v_postgres)<>3
     OR NOT pg_catalog.has_table_privilege(v_postgres,'public.policiais','REFERENCES')
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_class c
       WHERE c.oid='public.banco_horas_movimentacoes_folga_unidade_uidx'::regclass
         AND c.relowner=v_postgres
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|postgres_role_ddl_privileges_mismatch';
  END IF;
  IF pg_catalog.to_regclass('public.banco_horas_folgas_estornos') IS NOT NULL
     OR pg_catalog.to_regclass('public.banco_horas_folgas_utilizacoes_ativas') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.estornar_utilizacao_folga_banco_horas_v1(uuid,text,uuid,text)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.bloquear_alteracao_estorno_folga_v1()') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_ativa_banco_horas_v1()') IS NOT NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|target_already_applied';
  END IF;
  IF NOT EXISTS (
       SELECT 1
       FROM pg_catalog.pg_index i
       JOIN pg_catalog.pg_class ix ON ix.oid=i.indexrelid
       WHERE i.indrelid=pg_catalog.to_regclass('public.banco_horas_movimentacoes')
         AND ix.relname='banco_horas_movimentacoes_folga_unidade_uidx'
         AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnkeyatts=1
         AND i.indkey[0]=(
           SELECT attnum FROM pg_catalog.pg_attribute
           WHERE attrelid=i.indrelid AND attname='folga_unidade_id' AND NOT attisdropped
         )
         AND pg_catalog.pg_get_expr(i.indpred,i.indrelid)='(folga_unidade_id IS NOT NULL)'
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|source_unique_index_missing_or_changed';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.banco_horas_movimentacoes m
       LEFT JOIN public.banco_horas_folgas_unidades u ON u.id=m.folga_unidade_id
       WHERE m.tipo='utilizacao_folga'
         AND m.folga_unidade_id IS NOT NULL
         AND (u.id IS NULL OR u.policial_id<>m.policial_id OR u.situacao<>'utilizada')
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|active_use_source_mismatch';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.banco_horas_movimentacoes
       WHERE folga_unidade_id IS NOT NULL AND tipo<>'utilizacao_folga'
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|non_use_unit_link_present';
  END IF;
  IF EXISTS (
       SELECT 1
       FROM public.banco_horas_folgas_reservas r
       JOIN public.banco_horas_folgas_unidades u ON u.id=r.folga_unidade_id
       LEFT JOIN public.banco_horas_movimentacoes m
         ON m.solicitacao_id=r.solicitacao_id
        AND m.folga_unidade_id=r.folga_unidade_id
        AND m.policial_id=u.policial_id
        AND m.tipo='utilizacao_folga'
       WHERE r.situacao='consumida'
         AND (u.situacao<>'utilizada' OR m.id IS NULL)
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|consumed_reservation_movement_mismatch';
  END IF;
  IF EXISTS (
       SELECT 1
       FROM public.banco_horas_folgas_reservas r
       LEFT JOIN public.banco_horas_folgas_unidades u ON u.id=r.folga_unidade_id
       LEFT JOIN public.banco_horas_solicitacoes s ON s.id=r.solicitacao_id
       WHERE r.situacao='reservada'
         AND (u.id IS NULL OR u.situacao<>'reservada' OR u.policial_id<>r.solicitada_por
           OR s.id IS NULL OR s.tipo<>'dispensa' OR s.origem_dispensa<>'folga'
           OR s.status<>'pendente' OR s.policial_id<>u.policial_id)
     ) OR EXISTS (
       SELECT 1 FROM public.banco_horas_folgas_unidades u
       WHERE u.situacao='reservada'
         AND NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas r
                         WHERE r.folga_unidade_id=u.id AND r.situacao='reservada')
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|reservation_unit_state_mismatch';
  END IF;
  IF EXISTS (
       SELECT 1
       FROM public.banco_horas_folgas_unidades u
       WHERE u.situacao='utilizada'
         AND NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes m
                         WHERE m.tipo='utilizacao_folga' AND m.folga_unidade_id=u.id
                           AND m.policial_id=u.policial_id)
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|used_unit_without_linked_movement';
  END IF;
  IF EXISTS (
       WITH ledger AS (
         SELECT p.id AS policial_id,
           coalesce(sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas
                             WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END),0) AS saldo
         FROM public.policiais p
         LEFT JOIN public.banco_horas_movimentacoes m ON m.policial_id=p.id
         GROUP BY p.id
       ), units AS (
         SELECT p.id AS policial_id,
           count(u.id) FILTER (WHERE u.situacao IN ('disponivel','reservada')) AS saldo_unidades
         FROM public.policiais p
         LEFT JOIN public.banco_horas_folgas_unidades u ON u.policial_id=p.id
         GROUP BY p.id
       )
       SELECT 1 FROM ledger l JOIN units u USING (policial_id)
       WHERE l.saldo<>u.saldo_unidades
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|ledger_unit_balance_mismatch';
  END IF;
  SELECT count(*) INTO v_legacy_unlinked_uses
  FROM public.banco_horas_movimentacoes
  WHERE tipo='utilizacao_folga' AND folga_unidade_id IS NULL;
  IF pg_catalog.has_function_privilege('anon',v_v2,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_v2,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_v2,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_apply,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_apply,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_apply,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_PREFLIGHT|utilization_v2_acl_changed';
  END IF;
  RAISE NOTICE 'BH_FOLGA_ESTORNO_PREFLIGHT|status=PASS|postgresql=%|executor=%|postgres_superuser=%|postgres_public_create=%|postgres_core_owner=ok|linked_uses=ok|legacy_unlinked_uses=%|reservations=ok|ledger_units=consistent|acl=ok|target=absent',
    pg_catalog.current_setting('server_version'),current_user,
    (SELECT rolsuper FROM pg_catalog.pg_roles WHERE oid=v_postgres),
    pg_catalog.has_schema_privilege(v_postgres,'public','CREATE'),v_legacy_unlinked_uses;
END;
$preflight$;

ROLLBACK;
