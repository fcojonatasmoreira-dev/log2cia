-- Persistência aditiva de limites geográficos importados.
-- Aplicação manual e transacional após revisar o preflight; não altera cadastros existentes.
BEGIN;

DO $preflight$
BEGIN
  IF current_setting('server_encoding') <> 'UTF8' THEN
    RAISE EXCEPTION 'Áreas de Operação: a normalização exige banco UTF8; migration abortada.';
  END IF;
  IF to_regclass('public.macroareas_operacao') IS NULL
     OR to_regclass('public.microareas_operacao') IS NULL THEN
    RAISE EXCEPTION 'Áreas de Operação: tabelas-base ausentes; migration abortada.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.macroareas_operacao'::regclass AND attname = 'nome' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'nome' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'macroarea_id' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Áreas de Operação: estrutura-base incompatível; migration abortada.';
  END IF;
  IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.macroareas_operacao'::regclass AND attname = 'nome' AND NOT attisdropped) <> 'text'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'nome' AND NOT attisdropped) <> 'text'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'macroarea_id' AND NOT attisdropped) <> 'uuid'::regtype THEN
    RAISE EXCEPTION 'Áreas de Operação: tipos da estrutura-base incompatíveis; migration abortada.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid IN ('public.macroareas_operacao'::regclass, 'public.microareas_operacao'::regclass) AND attname = 'geometria_geojson' AND NOT attisdropped AND atttypid <> 'jsonb'::regtype) THEN
    RAISE EXCEPTION 'Áreas de Operação: geometria_geojson existe com tipo incompatível; migration abortada.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'google_maps_url' AND atttypid = 'text'::regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'comentario' AND atttypid = 'text'::regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'latitude' AND atttypid IN ('numeric'::regtype, 'real'::regtype, 'double precision'::regtype) AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.microareas_operacao'::regclass AND attname = 'longitude' AND atttypid IN ('numeric'::regtype, 'real'::regtype, 'double precision'::regtype) AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Áreas de Operação: colunas existentes de link, comentário ou coordenadas incompatíveis; migration abortada.';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION public.normalizar_nome_area_operacao(p_nome text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
SET search_path = pg_catalog
AS $normalizar$
  SELECT lower(btrim(regexp_replace(
    regexp_replace(normalize(p_nome, NFD), U&'[\0300-\036F]', '', 'g'),
    '[[:space:]]+', ' ', 'g'
  )))
$normalizar$;

DO $duplicidades$
DECLARE
  v_macro bigint;
  v_micro bigint;
  v_vazias bigint;
BEGIN
  SELECT count(*) INTO v_macro FROM (
    SELECT public.normalizar_nome_area_operacao(nome)
    FROM public.macroareas_operacao GROUP BY 1 HAVING count(*) > 1
  ) duplicadas;
  SELECT count(*) INTO v_micro FROM (
    SELECT macroarea_id, public.normalizar_nome_area_operacao(nome)
    FROM public.microareas_operacao GROUP BY 1, 2 HAVING count(*) > 1
  ) duplicadas;
  SELECT (SELECT count(*) FROM public.macroareas_operacao WHERE public.normalizar_nome_area_operacao(nome) = '')
       + (SELECT count(*) FROM public.microareas_operacao WHERE public.normalizar_nome_area_operacao(nome) = '')
    INTO v_vazias;
  IF v_macro > 0 OR v_micro > 0 OR v_vazias > 0 THEN
    RAISE EXCEPTION 'Áreas de Operação: encontrados grupos duplicados (macroáreas %, microáreas %) ou nomes vazios normalizados (%); nenhum registro foi alterado.', v_macro, v_micro, v_vazias;
  END IF;
END
$duplicidades$;

CREATE UNIQUE INDEX IF NOT EXISTS macroareas_operacao_nome_normalizado_uidx
  ON public.macroareas_operacao (public.normalizar_nome_area_operacao(nome));
CREATE UNIQUE INDEX IF NOT EXISTS microareas_operacao_macroarea_nome_normalizado_uidx
  ON public.microareas_operacao (macroarea_id, public.normalizar_nome_area_operacao(nome));

ALTER TABLE public.macroareas_operacao
  ADD COLUMN IF NOT EXISTS geometria_geojson jsonb;
ALTER TABLE public.microareas_operacao
  ADD COLUMN IF NOT EXISTS geometria_geojson jsonb;

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.macroareas_operacao'::regclass AND conname = 'macroareas_operacao_geometria_tipo_ck') THEN
    ALTER TABLE public.macroareas_operacao ADD CONSTRAINT macroareas_operacao_geometria_tipo_ck
      CHECK (geometria_geojson IS NULL OR (jsonb_typeof(geometria_geojson) = 'object' AND geometria_geojson->>'type' IN ('Polygon', 'MultiPolygon')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.microareas_operacao'::regclass AND conname = 'microareas_operacao_geometria_tipo_ck') THEN
    ALTER TABLE public.microareas_operacao ADD CONSTRAINT microareas_operacao_geometria_tipo_ck
      CHECK (geometria_geojson IS NULL OR (jsonb_typeof(geometria_geojson) = 'object' AND geometria_geojson->>'type' IN ('Polygon', 'MultiPolygon')));
  END IF;
END
$constraints$;

CREATE OR REPLACE FUNCTION public.registrar_importacao_areas_operacao_v1(p_feicoes jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $importar$
DECLARE
  v_feicao jsonb;
  v_nome text;
  v_tipo text;
  v_criadas integer := 0;
  v_macroarea_id uuid;
  v_ativa boolean;
BEGIN
  IF jsonb_typeof(p_feicoes) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Seleção de áreas inválida.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_feicoes) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Seleção de áreas inválida.' USING ERRCODE = '22023';
  END IF;
  FOR v_feicao IN SELECT value FROM jsonb_array_elements(p_feicoes)
  LOOP
    v_nome := btrim(v_feicao->>'nome');
    v_tipo := v_feicao->>'destino';
    IF v_nome IS NULL OR v_nome = '' OR length(v_nome) > 120
       OR jsonb_typeof(v_feicao->'geometria_geojson') <> 'object'
       OR v_feicao->'geometria_geojson'->>'type' NOT IN ('Polygon', 'MultiPolygon') THEN
      RAISE EXCEPTION 'Uma feição importada é inválida.' USING ERRCODE = '22023';
    END IF;
    IF v_tipo = 'macroarea' THEN
      INSERT INTO public.macroareas_operacao (nome, geometria_geojson)
      VALUES (v_nome, v_feicao->'geometria_geojson');
    ELSIF v_tipo = 'microarea' THEN
      BEGIN
        v_macroarea_id := (v_feicao->>'macroarea_id')::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'Macroárea de destino inválida.' USING ERRCODE = '22023';
      END;
      SELECT ativa INTO v_ativa FROM public.macroareas_operacao WHERE id = v_macroarea_id FOR KEY SHARE;
      IF v_ativa IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'A macroárea de destino não está ativa.' USING ERRCODE = '23503';
      END IF;
      INSERT INTO public.microareas_operacao (macroarea_id, nome, geometria_geojson)
      VALUES (v_macroarea_id, v_nome, v_feicao->'geometria_geojson');
    ELSE
      RAISE EXCEPTION 'Destino de área inválido.' USING ERRCODE = '22023';
    END IF;
    v_criadas := v_criadas + 1;
  END LOOP;
  RETURN v_criadas;
END
$importar$;

REVOKE ALL ON FUNCTION public.registrar_importacao_areas_operacao_v1(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_importacao_areas_operacao_v1(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.normalizar_nome_area_operacao(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.normalizar_nome_area_operacao(text) TO service_role;

COMMIT;
