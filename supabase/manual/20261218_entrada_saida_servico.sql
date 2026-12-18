-- Evolui o check-in de viaturas existente para registrar a composição e a área
-- de serviço. Aplicação exclusivamente após o preflight e a validação isolada.
BEGIN;

DO $preflight$
DECLARE
  v_missing text[];
  v_wrong_types text[];
BEGIN
  IF to_regclass('public.viatura_checkins') IS NULL
     OR to_regclass('public.viaturas') IS NULL
     OR to_regclass('public.policiais') IS NULL
     OR to_regclass('public.macroareas_operacao') IS NULL THEN
    RAISE EXCEPTION 'Pré-condição ausente: schema de check-ins, viaturas, policiais e macroáreas precisa existir.';
  END IF;

  SELECT array_agg(tabela || '.' || coluna ORDER BY tabela, coluna)
    INTO v_missing
  FROM (VALUES
    ('viatura_checkins','id'), ('viatura_checkins','viatura_id'),
    ('viatura_checkins','responsavel_id'), ('viatura_checkins','iniciado_por'),
    ('viatura_checkins','data_hora_inicio'), ('viatura_checkins','km_inicial'),
    ('viatura_checkins','tipo_entrada'), ('viatura_checkins','ativo'),
    ('viatura_checkins','data_hora_fim'), ('viatura_checkins','responsavel_saida_id'),
    ('viatura_checkins','encerrado_por'), ('viatura_checkins','km_final'),
    ('viatura_checkins','tipo_saida'), ('viatura_checkins','observacoes_entrada'),
    ('viatura_checkins','observacoes_saida'),
    ('viaturas','id'), ('viaturas','ativo'), ('viaturas','situacao'),
    ('viaturas','quilometragem_atual'),
    ('policiais','id'), ('policiais','status'),
    ('macroareas_operacao','id'), ('macroareas_operacao','ativa')
  ) AS esperada(tabela, coluna)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = esperada.tabela
      AND a.attname = esperada.coluna AND a.attnum > 0 AND NOT a.attisdropped
  );
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Pré-condição incompatível; colunas ausentes: %', array_to_string(v_missing, ', ');
  END IF;

  SELECT array_agg(format('%s.%s esperado=%s encontrado=%s', esperado.tabela, esperado.coluna, esperado.tipo, coalesce(t.typname, 'ausente')) ORDER BY esperado.tabela, esperado.coluna)
    INTO v_wrong_types
  FROM (VALUES
    ('viatura_checkins','id','uuid'), ('viatura_checkins','viatura_id','uuid'),
    ('viatura_checkins','responsavel_id','uuid'), ('viatura_checkins','iniciado_por','uuid'),
    ('viatura_checkins','data_hora_inicio','timestamptz'), ('viatura_checkins','km_inicial','numeric'),
    ('viatura_checkins','ativo','bool'), ('viatura_checkins','data_hora_fim','timestamptz'),
    ('viatura_checkins','responsavel_saida_id','uuid'), ('viatura_checkins','km_final','numeric'),
    ('viaturas','id','uuid'), ('viaturas','quilometragem_atual','numeric'),
    ('policiais','id','uuid'), ('macroareas_operacao','id','uuid')
  ) AS esperado(tabela, coluna, tipo)
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = 'public'::regnamespace AND c.relname = esperado.tabela
  LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attname = esperado.coluna AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
  WHERE t.typname IS DISTINCT FROM esperado.tipo;
  IF v_wrong_types IS NOT NULL THEN
    RAISE EXCEPTION 'Pré-condição incompatível; tipos de coluna divergentes: %', array_to_string(v_wrong_types, ', ');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
    WHERE i.indrelid = 'public.viatura_checkins'::regclass
      AND i.indisunique AND i.indisvalid
      AND i.indnkeyatts = 1
      AND pg_catalog.pg_get_indexdef(i.indexrelid) ILIKE '%(viatura_id)%'
      AND pg_catalog.pg_get_expr(i.indpred, i.indrelid) = 'ativo'
  ) THEN
    RAISE EXCEPTION 'Pré-condição incompatível: falta índice único válido para uma movimentação ativa por viatura.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.viatura_checkins
    WHERE data_hora_fim IS NOT NULL AND data_hora_fim < data_hora_inicio
  ) OR EXISTS (
    SELECT 1 FROM public.viatura_checkins
    WHERE km_final IS NOT NULL AND km_final < km_inicial
  ) THEN
    RAISE EXCEPTION 'Pré-condição incompatível: existem movimentações históricas com data/hora ou quilometragem final anterior à inicial.';
  END IF;

  IF EXISTS (
    SELECT responsavel_id FROM public.viatura_checkins
    WHERE ativo GROUP BY responsavel_id HAVING responsavel_id IS NULL OR count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Pré-condição incompatível: um responsável consta em mais de um check-in ativo.';
  END IF;
END;
$preflight$;

ALTER TABLE public.viatura_checkins
  ADD COLUMN IF NOT EXISTS motorista_id uuid,
  ADD COLUMN IF NOT EXISTS macroarea_id uuid;

DO $additional_column_types$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
    WHERE a.attrelid='public.viatura_checkins'::regclass AND a.attname IN ('motorista_id','macroarea_id')
      AND a.attnum > 0 AND NOT a.attisdropped AND t.typname <> 'uuid'
  ) THEN RAISE EXCEPTION 'Pré-condição incompatível: motorista_id e macroarea_id devem ser UUID.'; END IF;
END;
$additional_column_types$;

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.viatura_checkins'::regclass AND conname='viatura_checkins_motorista_fk') THEN
    ALTER TABLE public.viatura_checkins ADD CONSTRAINT viatura_checkins_motorista_fk
      FOREIGN KEY (motorista_id) REFERENCES public.policiais(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.viatura_checkins'::regclass AND conname='viatura_checkins_macroarea_fk') THEN
    ALTER TABLE public.viatura_checkins ADD CONSTRAINT viatura_checkins_macroarea_fk
      FOREIGN KEY (macroarea_id) REFERENCES public.macroareas_operacao(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.viatura_checkins'::regclass AND conname='viatura_checkins_intervalo_tempo_check') THEN
    ALTER TABLE public.viatura_checkins ADD CONSTRAINT viatura_checkins_intervalo_tempo_check
      CHECK (data_hora_fim IS NULL OR data_hora_fim >= data_hora_inicio) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.viatura_checkins'::regclass AND conname='viatura_checkins_intervalo_km_check') THEN
    ALTER TABLE public.viatura_checkins ADD CONSTRAINT viatura_checkins_intervalo_km_check
      CHECK (km_final IS NULL OR km_final >= km_inicial) NOT VALID;
  END IF;
END;
$constraints$;
ALTER TABLE public.viatura_checkins VALIDATE CONSTRAINT viatura_checkins_intervalo_tempo_check;
ALTER TABLE public.viatura_checkins VALIDATE CONSTRAINT viatura_checkins_intervalo_km_check;
CREATE INDEX IF NOT EXISTS viatura_checkins_macroarea_historico_idx
  ON public.viatura_checkins (macroarea_id, data_hora_inicio DESC);
CREATE INDEX IF NOT EXISTS viatura_checkins_motorista_historico_idx
  ON public.viatura_checkins (motorista_id, data_hora_inicio DESC);

CREATE TABLE IF NOT EXISTS public.viatura_checkin_efetivo (
  checkin_id uuid NOT NULL REFERENCES public.viatura_checkins(id) ON DELETE RESTRICT,
  policial_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  funcoes text[] NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (checkin_id, policial_id),
  CONSTRAINT viatura_checkin_efetivo_funcoes_check
    CHECK (cardinality(funcoes) > 0 AND funcoes <@ ARRAY['comandante','motorista','integrante']::text[])
);

ALTER TABLE public.viatura_checkin_efetivo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.viatura_checkin_efetivo FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.viatura_checkin_efetivo TO service_role;
DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy
    WHERE polrelid = 'public.viatura_checkin_efetivo'::regclass
      AND polname = 'viatura_checkin_efetivo_service_role_read'
  ) THEN
    CREATE POLICY viatura_checkin_efetivo_service_role_read
      ON public.viatura_checkin_efetivo FOR SELECT TO service_role USING (true);
  END IF;
END;
$policy$;
CREATE UNIQUE INDEX IF NOT EXISTS viatura_checkin_efetivo_policial_ativo_uidx
  ON public.viatura_checkin_efetivo (policial_id) WHERE ativo;
CREATE INDEX IF NOT EXISTS viatura_checkin_efetivo_checkin_idx
  ON public.viatura_checkin_efetivo (checkin_id, ativo);

-- Registros ativos anteriores já reservam o responsável registrado, sem
-- fabricar motorista ou composição histórica que não existia no schema.
INSERT INTO public.viatura_checkin_efetivo (checkin_id, policial_id, funcoes, ativo)
SELECT c.id, c.responsavel_id, ARRAY['comandante']::text[], true
FROM public.viatura_checkins c
WHERE c.ativo
ON CONFLICT (checkin_id, policial_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.viatura_checkin_efetivo_sincronizar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.ativo AND OLD.responsavel_id IS DISTINCT FROM NEW.responsavel_id THEN
    UPDATE public.viatura_checkin_efetivo e
       SET funcoes = array_remove(e.funcoes, 'comandante'),
           ativo = CASE WHEN cardinality(array_remove(e.funcoes, 'comandante')) = 0 THEN false ELSE e.ativo END
     WHERE e.checkin_id = NEW.id AND e.policial_id = OLD.responsavel_id;
  END IF;

  IF NEW.ativo THEN
    INSERT INTO public.viatura_checkin_efetivo AS existente (checkin_id, policial_id, funcoes, ativo)
    VALUES (NEW.id, NEW.responsavel_id, ARRAY['comandante']::text[], true)
    ON CONFLICT (checkin_id, policial_id) DO UPDATE
      SET funcoes = ARRAY(SELECT DISTINCT unnest(existente.funcoes || EXCLUDED.funcoes)),
          ativo = true;
  ELSE
    UPDATE public.viatura_checkin_efetivo SET ativo = false WHERE checkin_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS viatura_checkin_efetivo_sincronizar ON public.viatura_checkins;
CREATE TRIGGER viatura_checkin_efetivo_sincronizar
AFTER INSERT OR UPDATE OF ativo, responsavel_id ON public.viatura_checkins
FOR EACH ROW EXECUTE FUNCTION public.viatura_checkin_efetivo_sincronizar();

CREATE OR REPLACE FUNCTION public.viatura_servico_entrada_v1(
  p_viatura_id uuid,
  p_comandante_id uuid,
  p_motorista_id uuid,
  p_integrantes_ids uuid[],
  p_macroarea_id uuid,
  p_data_hora_inicio timestamptz,
  p_km_inicial numeric,
  p_observacoes text
) RETURNS public.viatura_checkins
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_checkin public.viatura_checkins%rowtype;
  v_ids uuid[];
  v_distintos uuid[];
BEGIN
  IF p_comandante_id IS NULL OR p_motorista_id IS NULL OR p_macroarea_id IS NULL
     OR p_data_hora_inicio IS NULL OR p_km_inicial IS NULL OR p_km_inicial < 0
     OR p_data_hora_inicio > clock_timestamp() THEN
    RAISE EXCEPTION 'Dados de entrada do serviço inválidos';
  END IF;
  IF length(coalesce(p_observacoes, '')) > 3000 THEN
    RAISE EXCEPTION 'Observações excedem o limite permitido';
  END IF;
  IF coalesce(cardinality(p_integrantes_ids), 0) <> (
    SELECT count(DISTINCT integrante_id) FROM unnest(coalesce(p_integrantes_ids, ARRAY[]::uuid[])) integrante_id
  ) THEN
    RAISE EXCEPTION 'A guarnição contém policiais duplicados';
  END IF;
  IF p_comandante_id = p_motorista_id
     OR p_comandante_id = ANY(coalesce(p_integrantes_ids, ARRAY[]::uuid[]))
     OR p_motorista_id = ANY(coalesce(p_integrantes_ids, ARRAY[]::uuid[])) THEN
    RAISE EXCEPTION 'Um policial não pode ocupar mais de uma função na mesma guarnição';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.policiais WHERE id = p_comandante_id AND status = 'EM ATIVIDADE') THEN
    RAISE EXCEPTION 'Comandante inexistente ou inativo';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.policiais WHERE id = p_motorista_id AND status = 'EM ATIVIDADE') THEN
    RAISE EXCEPTION 'Motorista inexistente ou inativo';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(coalesce(p_integrantes_ids, ARRAY[]::uuid[])) AS x(id)
    LEFT JOIN public.policiais p ON p.id = x.id AND p.status = 'EM ATIVIDADE'
    WHERE p.id IS NULL
  ) THEN RAISE EXCEPTION 'Integrante da guarnição inexistente ou inativo'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.macroareas_operacao WHERE id = p_macroarea_id AND ativa IS TRUE) THEN
    RAISE EXCEPTION 'Macroárea inexistente ou inativa';
  END IF;

  SELECT array_agg(DISTINCT id) INTO v_ids FROM (
    SELECT p_comandante_id AS id UNION ALL SELECT p_motorista_id
    UNION ALL SELECT unnest(coalesce(p_integrantes_ids, ARRAY[]::uuid[]))
  ) participantes;

  -- A RPC existente mantém o mesmo controle de viatura e quilometragem;
  -- a chamada e os campos adicionais permanecem na mesma transação.
  v_checkin := public.viatura_checkin_criar(
    p_viatura_id, p_comandante_id, p_comandante_id, p_km_inicial,
    'inicio_servico', '{}'::jsonb, nullif(btrim(coalesce(p_observacoes, '')), ''), '[]'::jsonb
  );

  UPDATE public.viatura_checkins
     SET data_hora_inicio = p_data_hora_inicio,
         motorista_id = p_motorista_id,
         macroarea_id = p_macroarea_id
   WHERE id = v_checkin.id
   RETURNING * INTO v_checkin;

  SELECT array_agg(DISTINCT x.id) INTO v_distintos FROM unnest(v_ids) AS x(id);
  INSERT INTO public.viatura_checkin_efetivo AS existente (checkin_id, policial_id, funcoes, ativo)
  SELECT v_checkin.id, pessoa.id,
         array_remove(ARRAY[
           CASE WHEN pessoa.id = p_comandante_id THEN 'comandante' END,
           CASE WHEN pessoa.id = p_motorista_id THEN 'motorista' END,
           CASE WHEN pessoa.id = ANY(coalesce(p_integrantes_ids, ARRAY[]::uuid[])) THEN 'integrante' END
         ]::text[], NULL),
         true
  FROM unnest(v_distintos) AS pessoa(id)
  ON CONFLICT (checkin_id, policial_id) DO UPDATE
    SET funcoes = ARRAY(SELECT DISTINCT unnest(existente.funcoes || EXCLUDED.funcoes)),
        ativo = true;

  RETURN v_checkin;
END;
$function$;

CREATE OR REPLACE FUNCTION public.viatura_servico_saida_v1(
  p_checkin_id uuid,
  p_comandante_id uuid,
  p_km_final numeric,
  p_observacoes text
) RETURNS public.viatura_checkins
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_checkin public.viatura_checkins%rowtype;
BEGIN
  IF p_comandante_id IS NULL OR p_km_final IS NULL OR p_km_final < 0
     OR length(coalesce(p_observacoes, '')) > 3000 THEN
    RAISE EXCEPTION 'Dados de encerramento do serviço inválidos';
  END IF;
  SELECT * INTO v_checkin
  FROM public.viatura_checkins
  WHERE id = p_checkin_id AND ativo AND tipo_entrada = 'inicio_servico'
    AND responsavel_id = p_comandante_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Serviço ativo não encontrado para o comandante autenticado'; END IF;
  IF p_km_final < v_checkin.km_inicial THEN RAISE EXCEPTION 'Quilometragem final inferior à inicial'; END IF;

  v_checkin := public.viatura_checkout_fechar(
    p_checkin_id, p_comandante_id, p_comandante_id, p_km_final,
    'fim_servico', '{}'::jsonb, nullif(btrim(coalesce(p_observacoes, '')), ''), '[]'::jsonb
  );
  RETURN v_checkin;
END;
$function$;

REVOKE ALL ON FUNCTION public.viatura_checkin_efetivo_sincronizar() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.viatura_servico_entrada_v1(uuid,uuid,uuid,uuid[],uuid,timestamptz,numeric,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.viatura_servico_saida_v1(uuid,uuid,numeric,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.viatura_servico_entrada_v1(uuid,uuid,uuid,uuid[],uuid,timestamptz,numeric,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.viatura_servico_saida_v1(uuid,uuid,numeric,text) TO service_role;

COMMIT;
