\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;

DO $preflight$
DECLARE
  v_turno_solicitacoes text;
  v_turno_movimentacoes text;
  v_legado_inconsistente bigint;
  v_rpc oid := pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)');
BEGIN
  IF pg_catalog.to_regclass('public.banco_horas_solicitacoes') IS NULL
     OR pg_catalog.to_regclass('public.banco_horas_movimentacoes') IS NULL
     OR v_rpc IS NULL THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_PREFLIGHT|required_objects_missing';
  END IF;
  SELECT pg_catalog.pg_get_constraintdef(oid,false) INTO v_turno_solicitacoes
  FROM pg_catalog.pg_constraint WHERE conrelid='public.banco_horas_solicitacoes'::regclass
    AND conname='banco_horas_solicitacoes_turno_check' AND contype='c';
  SELECT pg_catalog.pg_get_constraintdef(oid,false) INTO v_turno_movimentacoes
  FROM pg_catalog.pg_constraint WHERE conrelid='public.banco_horas_movimentacoes'::regclass
    AND conname='banco_horas_movimentacoes_turno_check' AND contype='c';
  IF pg_catalog.regexp_replace(pg_catalog.lower(coalesce(v_turno_solicitacoes,'')),'[[:space:]()]','','g')
       <> 'checkturnoisnullorturno=anyarray[''a''::text,''b''::text,''outro''::text]'
     OR pg_catalog.regexp_replace(pg_catalog.lower(coalesce(v_turno_movimentacoes,'')),'[[:space:]()]','','g')
       <> 'checkturnoisnullorturno=anyarray[''a''::text,''b''::text,''outro''::text]' THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_PREFLIGHT|turno_constraints_not_at_expected_baseline';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.banco_horas_solicitacoes'::regclass
      AND conname='banco_horas_solicitacoes_dispensa_carga_turno_check') THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_PREFLIGHT|migration_already_present';
  END IF;
  SELECT count(*) INTO v_legado_inconsistente
  FROM public.banco_horas_solicitacoes
  WHERE tipo::text='dispensa' AND (
    turno IS NULL OR NOT (
      (turno::text IN ('A','B') AND horas_solicitadas=12)
      OR (turno::text='A+B' AND origem_dispensa::text='banco_horas' AND horas_solicitadas=24)
      OR (turno::text='OUTRO' AND horas_solicitadas>0 AND horas_solicitadas<>24)
    )
  );
  RAISE NOTICE 'BH_DISPENSA_CARGA_PREFLIGHT|status=PASS|executor=%|migration=absent|rpc=present|historical_rows_preserved|legacy_combo_count=%',
    current_user,v_legado_inconsistente;
END;
$preflight$;

ROLLBACK;
