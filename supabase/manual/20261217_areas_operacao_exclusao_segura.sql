BEGIN;

DO $preflight$
DECLARE
  v_ref record;
  v_rel oid;
  v_alvo oid;
  v_coluna smallint;
  v_id smallint;
BEGIN
  IF to_regclass('public.macroareas_operacao') IS NULL
     OR to_regclass('public.microareas_operacao') IS NULL
     OR to_regclass('public.viaturas') IS NULL THEN
    RAISE EXCEPTION 'Estrutura necessária à exclusão segura não encontrada.';
  END IF;

  FOREACH v_alvo IN ARRAY ARRAY[
    to_regclass('public.macroareas_operacao'),
    to_regclass('public.microareas_operacao')
  ] LOOP
    SELECT attnum INTO v_id FROM pg_attribute
    WHERE attrelid = v_alvo AND attname = 'id' AND NOT attisdropped AND atttypid = 'uuid'::regtype;
    IF v_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_constraint c
      WHERE c.conrelid = v_alvo AND c.contype IN ('p', 'u')
        AND c.conkey = ARRAY[v_id]::smallint[]
    ) THEN
      RAISE EXCEPTION 'Identificador UUID único ausente; exclusão segura não habilitada.';
    END IF;
  END LOOP;

  FOR v_ref IN
    SELECT * FROM (VALUES
      ('public', 'microareas_operacao', 'macroarea_id', 'macroareas_operacao'),
      ('public', 'viaturas', 'macroarea_id', 'macroareas_operacao'),
      ('public', 'drso_escalas_areas', 'macroarea_id', 'macroareas_operacao'),
      ('public', 'drso_escalas_areas', 'microarea_id', 'microareas_operacao')
    ) AS refs(schema_name, table_name, column_name, target_name)
  LOOP
    v_rel := to_regclass(format('%I.%I', v_ref.schema_name, v_ref.table_name));
    IF v_rel IS NULL THEN
      IF v_ref.table_name = 'drso_escalas_areas' THEN CONTINUE; END IF;
      RAISE EXCEPTION 'Estrutura de referência necessária não encontrada.';
    END IF;
    SELECT attnum INTO v_coluna FROM pg_attribute
      WHERE attrelid = v_rel AND attname = v_ref.column_name AND NOT attisdropped;
    IF v_coluna IS NULL THEN
      IF v_ref.table_name = 'drso_escalas_areas' THEN CONTINUE; END IF;
      RAISE EXCEPTION 'Coluna de referência necessária não encontrada.';
    END IF;
    v_alvo := to_regclass(format('%I.%I', v_ref.schema_name, v_ref.target_name));
    SELECT attnum INTO v_id FROM pg_attribute
      WHERE attrelid = v_alvo AND attname = 'id' AND NOT attisdropped;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
      WHERE c.contype = 'f' AND c.conrelid = v_rel AND c.confrelid = v_alvo
        AND c.conkey @> ARRAY[v_coluna]::smallint[]
        AND c.confkey @> ARRAY[v_id]::smallint[]
        AND c.confdeltype IN ('a', 'r', 'n')
    ) THEN
      RAISE EXCEPTION 'Vínculo sem proteção referencial; exclusão segura não habilitada.';
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE contype = 'f'
      AND confrelid IN ('public.macroareas_operacao'::regclass, 'public.microareas_operacao'::regclass)
      AND confdeltype IN ('c', 'd')
  ) THEN
    RAISE EXCEPTION 'Há vínculo com cascata ou valor padrão automático; nenhuma exclusão foi habilitada.';
  END IF;

  IF to_regclass('public.areas_operacao_exclusao_autorizacoes') IS NOT NULL
     OR to_regprocedure('public.area_operacao_tem_vinculos_v1(text,uuid)') IS NOT NULL
     OR to_regprocedure('public.area_operacao_exclusao_guard_v1()') IS NOT NULL
     OR to_regprocedure('public.area_operacao_truncate_guard_v1()') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_trigger
       WHERE tgrelid IN ('public.macroareas_operacao'::regclass, 'public.microareas_operacao'::regclass)
         AND tgname IN (
           'macroareas_operacao_exclusao_guard', 'microareas_operacao_exclusao_guard',
           'macroareas_operacao_truncate_guard', 'microareas_operacao_truncate_guard'
         )
         AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'Objetos do guard de exclusão já existem; confira a instalação antes de prosseguir.';
  END IF;
END
$preflight$;

-- Mantém os grants históricos da service_role, mas exige que qualquer DELETE
-- passe pela RPC, que verifica todos os vínculos e cria uma autorização de uso
-- único consumida pelo trigger na mesma transação.
CREATE TABLE public.areas_operacao_exclusao_autorizacoes (
  transaction_id bigint NOT NULL,
  tabela text NOT NULL CHECK (tabela IN ('macroareas_operacao', 'microareas_operacao')),
  area_id uuid NOT NULL,
  PRIMARY KEY (transaction_id, tabela, area_id)
);
ALTER TABLE public.areas_operacao_exclusao_autorizacoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.areas_operacao_exclusao_autorizacoes FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.area_operacao_tem_vinculos_v1(p_tipo text, p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $vinculos$
DECLARE
  v_tabela text;
  v_alvo regclass;
  v_fk record;
  v_juncao text;
  v_sql text;
  v_tem_vinculos boolean;
BEGIN
  IF p_tipo IS NULL OR p_tipo NOT IN ('macroarea', 'microarea') OR p_id IS NULL THEN
    RAISE EXCEPTION 'Tipo ou identificador de área inválido.' USING ERRCODE = '22023';
  END IF;
  v_tabela := CASE p_tipo WHEN 'macroarea' THEN 'macroareas_operacao' ELSE 'microareas_operacao' END;
  v_alvo := to_regclass(format('public.%I', v_tabela));
  IF v_alvo IS NULL THEN
    RAISE EXCEPTION 'Tabela de áreas não encontrada.' USING ERRCODE = '42P01';
  END IF;

  FOR v_fk IN
    SELECT ns.nspname AS schema_name, rel.relname AS table_name, c.conkey, c.confkey
    FROM pg_constraint c
    JOIN pg_class rel ON rel.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = rel.relnamespace
    WHERE c.contype = 'f' AND c.confrelid = v_alvo
    ORDER BY ns.nspname, rel.relname, c.conname
  LOOP
    SELECT string_agg(format('c.%I = p.%I', child_att.attname, parent_att.attname), ' AND ' ORDER BY keys.ordinality)
      INTO v_juncao
    FROM unnest(v_fk.conkey, v_fk.confkey) WITH ORDINALITY AS keys(child_attnum, parent_attnum, ordinality)
    JOIN pg_attribute child_att ON child_att.attrelid = format('%I.%I', v_fk.schema_name, v_fk.table_name)::regclass AND child_att.attnum = keys.child_attnum
    JOIN pg_attribute parent_att ON parent_att.attrelid = v_alvo AND parent_att.attnum = keys.parent_attnum;

    v_sql := format(
      'SELECT EXISTS (SELECT 1 FROM %I.%I AS c JOIN public.%I AS p ON %s WHERE p.id = $1)',
      v_fk.schema_name, v_fk.table_name, v_tabela, v_juncao
    );
    EXECUTE v_sql INTO v_tem_vinculos USING p_id;
    IF v_tem_vinculos THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END
$vinculos$;

CREATE OR REPLACE FUNCTION public.area_operacao_exclusao_guard_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $guard$
DECLARE
  v_autorizacoes integer;
BEGIN
  DELETE FROM public.areas_operacao_exclusao_autorizacoes
   WHERE transaction_id = txid_current()
     AND tabela = TG_TABLE_NAME::text
     AND area_id = OLD.id;
  GET DIAGNOSTICS v_autorizacoes = ROW_COUNT;
  IF v_autorizacoes <> 1 THEN
    RAISE EXCEPTION 'Exclusão direta não autorizada; utilize a operação segura de áreas.'
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END
$guard$;

CREATE OR REPLACE FUNCTION public.area_operacao_truncate_guard_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $truncate_guard$
BEGIN
  RAISE EXCEPTION 'TRUNCATE não é permitido para cadastros de áreas.'
    USING ERRCODE = '42501';
END
$truncate_guard$;

ALTER FUNCTION public.area_operacao_tem_vinculos_v1(text, uuid) OWNER TO postgres;
ALTER FUNCTION public.area_operacao_exclusao_guard_v1() OWNER TO postgres;
ALTER FUNCTION public.area_operacao_truncate_guard_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.area_operacao_tem_vinculos_v1(text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.area_operacao_exclusao_guard_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.area_operacao_truncate_guard_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER macroareas_operacao_exclusao_guard
  BEFORE DELETE ON public.macroareas_operacao
  FOR EACH ROW EXECUTE FUNCTION public.area_operacao_exclusao_guard_v1();
CREATE TRIGGER microareas_operacao_exclusao_guard
  BEFORE DELETE ON public.microareas_operacao
  FOR EACH ROW EXECUTE FUNCTION public.area_operacao_exclusao_guard_v1();
CREATE TRIGGER macroareas_operacao_truncate_guard
  BEFORE TRUNCATE ON public.macroareas_operacao
  FOR EACH STATEMENT EXECUTE FUNCTION public.area_operacao_truncate_guard_v1();
CREATE TRIGGER microareas_operacao_truncate_guard
  BEFORE TRUNCATE ON public.microareas_operacao
  FOR EACH STATEMENT EXECUTE FUNCTION public.area_operacao_truncate_guard_v1();

CREATE OR REPLACE FUNCTION public.excluir_area_operacao_v1(
  p_tipo text,
  p_id uuid,
  p_confirmado boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $excluir$
DECLARE
  v_tabela text;
  v_alvo regclass;
  v_id uuid;
  v_linhas_afetadas integer;
BEGIN
  -- A verificação de FKs e o DELETE precisam usar snapshots READ COMMITTED.
  -- Em isolamento com snapshot fixo, uma inserção que termine enquanto o
  -- bloqueio da linha-pai é aguardado poderia ficar invisível à varredura.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Exclusão segura requer transação READ COMMITTED.'
      USING ERRCODE = '25000';
  END IF;
  IF p_confirmado IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Confirmação explícita obrigatória.' USING ERRCODE = '22023';
  END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('macroarea', 'microarea') OR p_id IS NULL THEN
    RAISE EXCEPTION 'Tipo ou identificador de área inválido.' USING ERRCODE = '22023';
  END IF;

  v_tabela := CASE p_tipo WHEN 'macroarea' THEN 'macroareas_operacao' ELSE 'microareas_operacao' END;
  v_alvo := to_regclass(format('public.%I', v_tabela));
  IF v_alvo IS NULL THEN
    RAISE EXCEPTION 'Tabela de áreas não encontrada.' USING ERRCODE = '42P01';
  END IF;

  EXECUTE format('SELECT id FROM public.%I WHERE id = $1 FOR UPDATE', v_tabela)
    INTO v_id USING p_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('excluida', false, 'motivo', 'nao_encontrada');
  END IF;

  -- FOR UPDATE conflita com o KEY SHARE obtido pela verificação das FKs.
  -- Referências concorrentes terminam antes da varredura, ou aguardam o
  -- DELETE e falham pela FK depois do commit; nunca são desvinculadas.

  IF public.area_operacao_tem_vinculos_v1(p_tipo, p_id) THEN
    RETURN jsonb_build_object('excluida', false, 'motivo', 'vinculada');
  END IF;

  INSERT INTO public.areas_operacao_exclusao_autorizacoes (transaction_id, tabela, area_id)
  VALUES (txid_current(), v_tabela, p_id);

  EXECUTE format('DELETE FROM public.%I WHERE id = $1', v_tabela) USING p_id;
  GET DIAGNOSTICS v_linhas_afetadas = ROW_COUNT;
  IF v_linhas_afetadas <> 1 THEN
    RETURN jsonb_build_object('excluida', false, 'motivo', 'nao_encontrada');
  END IF;
  RETURN jsonb_build_object('excluida', true);
END
$excluir$;

ALTER FUNCTION public.excluir_area_operacao_v1(text, uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.excluir_area_operacao_v1(text, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.excluir_area_operacao_v1(text, uuid, boolean) TO service_role;

COMMIT;
