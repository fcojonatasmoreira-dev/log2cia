-- Preflight único, catalog-only e somente leitura para aplicar em sequência:
-- 1) 20261217_eventos_macroarea_responsavel.sql
-- 2) 20261217_areas_operacao_exclusao_segura.sql
BEGIN READ ONLY;

DO $preflight$
DECLARE
  v_ref record;
  v_rel oid;
  v_alvo oid;
  v_coluna smallint;
  v_id smallint;
  v_tipo oid;
  v_lock_count integer;
BEGIN
  IF current_setting('server_version_num')::integer / 10000 <> 17 THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=postgresql_major_version';
  END IF;

  IF to_regclass('public.macroareas_operacao') IS NULL
     OR to_regclass('public.microareas_operacao') IS NULL
     OR to_regclass('public.viaturas') IS NULL
     OR to_regclass('public.solicitacoes_eventos') IS NULL
     OR to_regclass('public.policiais') IS NULL THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=required_relation_missing';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=api_role_missing';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.solicitacoes_eventos'::regclass
      AND attname = 'macroarea_responsavel_id' AND attnum > 0 AND NOT attisdropped
  ) OR to_regclass('public.solicitacao_evento_areas_historico') IS NOT NULL
    OR to_regprocedure('public.solicitacao_evento_definir_area(uuid,uuid,uuid)') IS NOT NULL
    OR to_regprocedure('public.excluir_area_operacao_v1(text,uuid,boolean)') IS NOT NULL
    OR to_regprocedure('public.area_operacao_tem_vinculos_v1(text,uuid)') IS NOT NULL
    OR to_regprocedure('public.area_operacao_exclusao_guard_v1()') IS NOT NULL
    OR to_regprocedure('public.area_operacao_truncate_guard_v1()') IS NOT NULL
    OR to_regclass('public.areas_operacao_exclusao_autorizacoes') IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgrelid IN ('public.macroareas_operacao'::regclass, 'public.microareas_operacao'::regclass)
        AND tgname IN (
          'macroareas_operacao_exclusao_guard', 'microareas_operacao_exclusao_guard',
          'macroareas_operacao_truncate_guard', 'microareas_operacao_truncate_guard'
        )
        AND NOT tgisinternal
    ) THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=migration_objects_already_present';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.solicitacoes_eventos'::regclass
      AND conname = 'solicitacoes_eventos_macroarea_responsavel_id_fkey'
  ) OR to_regclass('public.solicitacoes_eventos_macroarea_responsavel_idx') IS NOT NULL THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=event_fk_or_index_name_conflict';
  END IF;

  IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.macroareas_operacao'::regclass AND attname = 'id' AND attnum > 0 AND NOT attisdropped) <> 'uuid'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.macroareas_operacao'::regclass AND attname = 'nome' AND attnum > 0 AND NOT attisdropped) <> 'text'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.macroareas_operacao'::regclass AND attname = 'ativa' AND attnum > 0 AND NOT attisdropped) <> 'bool'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'id' AND attnum > 0 AND NOT attisdropped) <> 'uuid'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'macroarea_id' AND attnum > 0 AND NOT attisdropped) <> 'uuid'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'nome' AND attnum > 0 AND NOT attisdropped) <> 'text'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.solicitacoes_eventos'::regclass AND attname = 'id' AND attnum > 0 AND NOT attisdropped) <> 'uuid'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.solicitacoes_eventos'::regclass AND attname = 'equipe_responsavel' AND attnum > 0 AND NOT attisdropped) <> 'text'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.policiais'::regclass AND attname = 'id' AND attnum > 0 AND NOT attisdropped) <> 'uuid'::regtype THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=column_type_mismatch';
  END IF;

  FOREACH v_alvo IN ARRAY ARRAY[
    'public.macroareas_operacao'::regclass,
    'public.microareas_operacao'::regclass
  ] LOOP
    SELECT attnum INTO v_id FROM pg_attribute
    WHERE attrelid = v_alvo AND attname = 'id' AND attnum > 0 AND NOT attisdropped AND atttypid = 'uuid'::regtype;
    IF v_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_constraint c
      WHERE c.conrelid = v_alvo AND c.contype IN ('p', 'u')
        AND c.conkey = ARRAY[v_id]::smallint[] AND c.convalidated
    ) THEN
      RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=area_id_not_unique';
    END IF;
  END LOOP;

  FOR v_ref IN
    SELECT * FROM (VALUES
      ('public', 'microareas_operacao', 'macroarea_id', 'macroareas_operacao', false, ARRAY['a','r']::"char"[]),
      ('public', 'viaturas', 'macroarea_id', 'macroareas_operacao', false, ARRAY['n']::"char"[]),
      ('public', 'drso_escalas_areas', 'macroarea_id', 'macroareas_operacao', true, ARRAY['a','r']::"char"[]),
      ('public', 'drso_escalas_areas', 'microarea_id', 'microareas_operacao', true, ARRAY['a','r']::"char"[])
    ) AS refs(schema_name, table_name, column_name, target_name, optional_ref, allowed_actions)
  LOOP
    v_rel := to_regclass(format('%I.%I', v_ref.schema_name, v_ref.table_name));
    IF v_rel IS NULL THEN
      IF v_ref.optional_ref THEN CONTINUE; END IF;
      RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=reference_table_missing';
    END IF;
    SELECT attnum INTO v_coluna FROM pg_attribute
    WHERE attrelid = v_rel AND attname = v_ref.column_name AND attnum > 0 AND NOT attisdropped;
    IF v_coluna IS NULL THEN
      IF v_ref.optional_ref THEN CONTINUE; END IF;
      RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=reference_column_missing';
    END IF;
    v_alvo := to_regclass(format('%I.%I', v_ref.schema_name, v_ref.target_name));
    SELECT attnum INTO v_id FROM pg_attribute
    WHERE attrelid = v_alvo AND attname = 'id' AND attnum > 0 AND NOT attisdropped;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
      WHERE c.contype = 'f' AND c.conrelid = v_rel AND c.confrelid = v_alvo
        AND c.conkey @> ARRAY[v_coluna]::smallint[]
        AND c.confkey @> ARRAY[v_id]::smallint[]
        AND c.confdeltype = ANY(v_ref.allowed_actions)
        AND c.convalidated
    ) THEN
      IF v_ref.optional_ref THEN CONTINUE; END IF;
      RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=reference_fk_mismatch';
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE contype = 'f'
      AND confrelid IN ('public.macroareas_operacao'::regclass, 'public.microareas_operacao'::regclass)
      AND confdeltype IN ('c', 'd')
  ) THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=automatic_cascade_or_default';
  END IF;

  SELECT count(*) INTO v_lock_count
  FROM pg_locks l
  WHERE l.pid <> pg_backend_pid()
    AND l.relation IN (
      'public.macroareas_operacao'::regclass,
      'public.microareas_operacao'::regclass,
      'public.viaturas'::regclass,
      'public.solicitacoes_eventos'::regclass,
      'public.policiais'::regclass
    );
  IF to_regclass('public.drso_escalas_areas') IS NOT NULL THEN
    SELECT v_lock_count + count(*) INTO v_lock_count
    FROM pg_locks l
    WHERE l.pid <> pg_backend_pid()
      AND l.relation = 'public.drso_escalas_areas'::regclass;
  END IF;
  IF v_lock_count > 0 THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED|condition=relation_locks_present';
  END IF;
END
$preflight$;

SELECT 'EVENTS_AREAS_EXCLUSION_PREFLIGHT|status=PASS|mode=read_only|postgresql=17|viaturas_set_null=preserved|locks=0' AS result;
ROLLBACK;
