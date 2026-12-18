\set ON_ERROR_STOP on
BEGIN READ ONLY;

DO $preflight$
DECLARE
  v_missing text[];
BEGIN
  IF current_setting('server_version_num')::integer < 170000
     OR current_setting('server_version_num')::integer >= 180000 THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT|condition=postgresql_version';
  END IF;

  IF to_regclass('public.viatura_checkins') IS NULL
     OR to_regclass('public.viaturas') IS NULL
     OR to_regclass('public.policiais') IS NULL
     OR to_regclass('public.macroareas_operacao') IS NULL THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT|condition=base_table_missing';
  END IF;
  IF to_regprocedure('public.viatura_checkin_criar(uuid,uuid,uuid,numeric,text,jsonb,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT|condition=checkin_rpc_signature_missing';
  END IF;

  SELECT array_agg(esperada.tabela || '.' || esperada.coluna ORDER BY esperada.tabela, esperada.coluna)
    INTO v_missing
  FROM (VALUES
    ('viatura_checkins','id','uuid'), ('viatura_checkins','viatura_id','uuid'),
    ('viatura_checkins','responsavel_id','uuid'), ('viatura_checkins','iniciado_por','uuid'),
    ('viatura_checkins','data_hora_inicio','timestamptz'), ('viatura_checkins','km_inicial','numeric'),
    ('viatura_checkins','tipo_entrada','text'), ('viatura_checkins','ativo','bool'),
    ('viatura_checkins','data_hora_fim','timestamptz'), ('viatura_checkins','responsavel_saida_id','uuid'),
    ('viatura_checkins','encerrado_por','uuid'), ('viatura_checkins','km_final','numeric'),
    ('viatura_checkins','tipo_saida','text'), ('viatura_checkins','observacoes_entrada','text'),
    ('viatura_checkins','observacoes_saida','text'),
    ('viaturas','id','uuid'), ('viaturas','ativo','bool'), ('viaturas','situacao','text'),
    ('viaturas','quilometragem_atual','numeric'),
    ('policiais','id','uuid'), ('policiais','status','text'),
    ('macroareas_operacao','id','uuid'), ('macroareas_operacao','ativa','bool')
  ) AS esperada(tabela, coluna, tipo)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
    WHERE n.nspname = 'public' AND c.relname = esperada.tabela
      AND a.attname = esperada.coluna AND a.attnum > 0 AND NOT a.attisdropped
      AND t.typname = esperada.tipo
  );
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT|condition=base_schema_mismatch|columns=%', array_to_string(v_missing, ',');
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
    WHERE a.attrelid = 'public.viatura_checkins'::regclass
      AND a.attname IN ('motorista_id','macroarea_id')
      AND a.attnum > 0 AND NOT a.attisdropped AND t.typname <> 'uuid'
  ) THEN RAISE EXCEPTION 'PREFLIGHT_ABORT|condition=service_column_type_mismatch'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index i
    WHERE i.indrelid = 'public.viatura_checkins'::regclass AND i.indisunique AND i.indisvalid
      AND i.indnkeyatts = 1 AND pg_catalog.pg_get_indexdef(i.indexrelid) ILIKE '%(viatura_id)%'
      AND pg_catalog.pg_get_expr(i.indpred, i.indrelid) = 'ativo'
  ) THEN RAISE EXCEPTION 'PREFLIGHT_ABORT|condition=active_service_indexes_missing'; END IF;

  IF EXISTS (SELECT 1 FROM public.viatura_checkins WHERE data_hora_fim IS NOT NULL AND data_hora_fim < data_hora_inicio)
     OR EXISTS (SELECT 1 FROM public.viatura_checkins WHERE km_final IS NOT NULL AND km_final < km_inicial)
     OR EXISTS (SELECT 1 FROM public.viatura_checkins WHERE ativo GROUP BY viatura_id HAVING count(*) > 1)
     OR EXISTS (SELECT 1 FROM public.viatura_checkins WHERE ativo GROUP BY responsavel_id HAVING responsavel_id IS NULL OR count(*) > 1) THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT|condition=existing_checkin_conflict';
  END IF;

  IF to_regclass('public.viatura_checkin_efetivo') IS NOT NULL THEN
    SELECT array_agg(esperada.coluna ORDER BY esperada.coluna) INTO v_missing
    FROM (VALUES ('checkin_id','uuid'), ('policial_id','uuid'), ('funcoes','_text'), ('ativo','bool'), ('created_at','timestamptz')) AS esperada(coluna,tipo)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
      WHERE a.attrelid='public.viatura_checkin_efetivo'::regclass AND a.attname=esperada.coluna
        AND a.attnum>0 AND NOT a.attisdropped AND t.typname=esperada.tipo
    );
    IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'PREFLIGHT_ABORT|condition=composition_table_mismatch'; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint c
      WHERE c.conrelid='public.viatura_checkin_efetivo'::regclass AND c.contype='p'
        AND pg_catalog.pg_get_constraintdef(c.oid) = 'PRIMARY KEY (checkin_id, policial_id)'
    ) OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint c
      WHERE c.conrelid='public.viatura_checkin_efetivo'::regclass AND c.contype='f'
        AND c.confrelid='public.viatura_checkins'::regclass AND c.confdeltype='r'
        AND c.conkey=ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid='public.viatura_checkin_efetivo'::regclass AND attname='checkin_id')]::smallint[]
    ) OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint c
      WHERE c.conrelid='public.viatura_checkin_efetivo'::regclass AND c.contype='f'
        AND c.confrelid='public.policiais'::regclass AND c.confdeltype='r'
        AND c.conkey=ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid='public.viatura_checkin_efetivo'::regclass AND attname='policial_id')]::smallint[]
    ) THEN
      RAISE EXCEPTION 'PREFLIGHT_ABORT|condition=composition_constraints_mismatch';
    END IF;
  END IF;
END;
$preflight$;

SELECT 'ENTRADA_SAIDA_PREFLIGHT|status=PASS|mode=read_only|conflicts=0' AS result;
ROLLBACK;
