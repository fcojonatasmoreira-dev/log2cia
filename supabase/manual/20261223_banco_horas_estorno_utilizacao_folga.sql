-- Estorno auditável de utilizações manuais de folga.
-- Aplicar somente após revisão e antes de publicar a API que chama a RPC.
BEGIN;

-- Bloqueia novos escritores de movimentações durante backfill + trigger +
-- substituição do índice, evitando uma janela sem registro de uso ativo.
LOCK TABLE public.banco_horas_movimentacoes IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.banco_horas_folgas_unidades IN SHARE ROW EXCLUSIVE MODE;

DO $preflight$
BEGIN
  IF current_user <> 'postgres' AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname=current_user AND rolsuper
  ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_REQUIRES_POSTGRES_OR_SUPERUSER';
  END IF;
  IF to_regclass('public.banco_horas_movimentacoes') IS NULL
     OR to_regclass('public.banco_horas_folgas_unidades') IS NULL
     OR to_regclass('public.banco_horas_folgas_reservas') IS NULL
     OR to_regclass('public.policiais') IS NULL
     OR to_regclass('public.banco_horas_folgas_unidades_historico') IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_SCHEMA_REQUIRED_MISSING';
  END IF;
  IF to_regclass('public.banco_horas_folgas_estornos') IS NOT NULL
     OR to_regclass('public.banco_horas_folgas_utilizacoes_ativas') IS NOT NULL
     OR to_regprocedure('public.estornar_utilizacao_folga_banco_horas_v1(uuid,text,uuid,text)') IS NOT NULL
     OR to_regprocedure('public.registrar_utilizacao_folga_ativa_banco_horas_v1()') IS NOT NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_OBJECT_COLLISION';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_attribute
       WHERE attrelid='public.banco_horas_movimentacoes'::regclass
         AND attname='folga_unidade_id' AND NOT attisdropped
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_ORIGINAL_UNIT_LINK_MISSING';
  END IF;
  IF NOT EXISTS (
       SELECT 1
       FROM pg_catalog.pg_index i
       JOIN pg_catalog.pg_class ix ON ix.oid=i.indexrelid
       WHERE i.indrelid='public.banco_horas_movimentacoes'::regclass
         AND ix.relname='banco_horas_movimentacoes_folga_unidade_uidx'
         AND i.indisunique AND i.indisvalid AND i.indisready
         AND i.indnkeyatts=1 AND i.indkey[0]=(
           SELECT attnum FROM pg_catalog.pg_attribute
           WHERE attrelid=i.indrelid AND attname='folga_unidade_id' AND NOT attisdropped
         )
         AND pg_catalog.pg_get_expr(i.indpred,i.indrelid)='(folga_unidade_id IS NOT NULL)'
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_SOURCE_UNIQUE_INDEX_MISMATCH';
  END IF;
  IF EXISTS (
       SELECT 1
       FROM public.banco_horas_movimentacoes m
       LEFT JOIN public.banco_horas_folgas_unidades u ON u.id=m.folga_unidade_id
       WHERE m.tipo='utilizacao_folga'
         AND m.folga_unidade_id IS NOT NULL
         AND (u.id IS NULL OR u.policial_id<>m.policial_id OR u.situacao<>'utilizada')
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_ACTIVE_USE_SOURCE_MISMATCH';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.banco_horas_movimentacoes
       WHERE folga_unidade_id IS NOT NULL AND tipo<>'utilizacao_folga'
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_NON_USE_UNIT_LINK_PRESENT';
  END IF;
END;
$preflight$;

CREATE TABLE public.banco_horas_folgas_estornos (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  movimentacao_original_id uuid NOT NULL
    REFERENCES public.banco_horas_movimentacoes(id) ON DELETE RESTRICT,
  folga_unidade_id uuid NOT NULL
    REFERENCES public.banco_horas_folgas_unidades(id) ON DELETE RESTRICT,
  policial_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  ator_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  ocorrido_em timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  justificativa text NOT NULL
    CHECK (length(pg_catalog.btrim(justificativa)) BETWEEN 1 AND 2000),
  CONSTRAINT banco_horas_folgas_estornos_original_uidx UNIQUE (movimentacao_original_id)
);
ALTER TABLE public.banco_horas_folgas_estornos OWNER TO postgres;
ALTER TABLE public.banco_horas_folgas_estornos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banco_horas_folgas_estornos FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.banco_horas_folgas_estornos TO service_role;

-- Histórico de movimentações permanece imutável. Esta tabela representa só
-- o uso vigente da unidade e sua chave impede dois consumos simultâneos.
CREATE TABLE public.banco_horas_folgas_utilizacoes_ativas (
  folga_unidade_id uuid PRIMARY KEY
    REFERENCES public.banco_horas_folgas_unidades(id) ON DELETE RESTRICT,
  movimentacao_id uuid NOT NULL UNIQUE
    REFERENCES public.banco_horas_movimentacoes(id) ON DELETE RESTRICT,
  policial_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  registrada_em timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
ALTER TABLE public.banco_horas_folgas_utilizacoes_ativas OWNER TO postgres;
ALTER TABLE public.banco_horas_folgas_utilizacoes_ativas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banco_horas_folgas_utilizacoes_ativas FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO public.banco_horas_folgas_utilizacoes_ativas
  (folga_unidade_id,movimentacao_id,policial_id)
SELECT m.folga_unidade_id,m.id,m.policial_id
FROM public.banco_horas_movimentacoes m
WHERE m.tipo='utilizacao_folga' AND m.folga_unidade_id IS NOT NULL;

CREATE FUNCTION public.registrar_utilizacao_folga_ativa_banco_horas_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_mov public.banco_horas_movimentacoes;
BEGIN
  -- Constraint triggers are deferred. Read the current row rather than the
  -- event image so a same-transaction M3 reassignment validates its final link.
  SELECT m.* INTO v_mov
  FROM public.banco_horas_movimentacoes m
  WHERE m.id=NEW.id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  IF v_mov.tipo<>'utilizacao_folga' THEN
    IF v_mov.folga_unidade_id IS NOT NULL THEN
      RAISE EXCEPTION 'BH_FOLGA_ESTORNO_NON_USE_UNIT_LINK_INVALID';
    END IF;
    RETURN NEW;
  END IF;
  IF v_mov.folga_unidade_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.banco_horas_folgas_unidades u
       WHERE u.id=v_mov.folga_unidade_id AND u.policial_id=v_mov.policial_id
         AND u.situacao='utilizada'
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_ACTIVE_UNIT_STATE_MISMATCH';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.banco_horas_folgas_reservas r
       WHERE r.folga_unidade_id=v_mov.folga_unidade_id
         AND (
           r.situacao='reservada'
           OR (r.situacao='consumida' AND r.solicitacao_id IS DISTINCT FROM v_mov.solicitacao_id)
         )
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_ACTIVE_UNIT_RESERVED_OR_CONSUMED';
  END IF;

  UPDATE public.banco_horas_folgas_utilizacoes_ativas
  SET folga_unidade_id=v_mov.folga_unidade_id,policial_id=v_mov.policial_id
  WHERE movimentacao_id=v_mov.id;
  IF NOT FOUND THEN
  INSERT INTO public.banco_horas_folgas_utilizacoes_ativas
    (folga_unidade_id,movimentacao_id,policial_id)
    VALUES (v_mov.folga_unidade_id,v_mov.id,v_mov.policial_id)
    ON CONFLICT DO NOTHING;
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas a
       WHERE a.folga_unidade_id=v_mov.folga_unidade_id
         AND a.movimentacao_id=v_mov.id AND a.policial_id=v_mov.policial_id
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_UNIDADE_JA_UTILIZADA';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.registrar_utilizacao_folga_ativa_banco_horas_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.registrar_utilizacao_folga_ativa_banco_horas_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE CONSTRAINT TRIGGER banco_horas_folga_utilizacao_ativa_v1
  AFTER INSERT OR UPDATE ON public.banco_horas_movimentacoes
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.registrar_utilizacao_folga_ativa_banco_horas_v1();

DROP INDEX public.banco_horas_movimentacoes_folga_unidade_uidx;

CREATE FUNCTION public.bloquear_alteracao_estorno_folga_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'BH_FOLGA_ESTORNO_APPEND_ONLY';
END;
$$;
ALTER FUNCTION public.bloquear_alteracao_estorno_folga_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.bloquear_alteracao_estorno_folga_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER banco_horas_folgas_estornos_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON public.banco_horas_folgas_estornos
  FOR EACH STATEMENT EXECUTE FUNCTION public.bloquear_alteracao_estorno_folga_v1();

CREATE FUNCTION public.estornar_utilizacao_folga_banco_horas_v1(
  p_actor_id uuid,
  p_actor_role text,
  p_movimentacao_id uuid,
  p_justificativa text
) RETURNS public.banco_horas_folgas_estornos
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_original public.banco_horas_movimentacoes;
  v_unidade public.banco_horas_folgas_unidades;
  v_estorno public.banco_horas_folgas_estornos;
  v_role text;
  v_reason text;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
  v_prev_justification text := current_setting('log2cia.bh_justification',true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','oficial')
     OR p_movimentacao_id IS NULL
     OR p_justificativa IS NULL
     OR length(pg_catalog.btrim(p_justificativa)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_DADOS_INVALIDOS';
  END IF;

  SELECT pg_catalog.lower(pg_catalog.btrim(p.role)) INTO v_role
  FROM public.policiais p WHERE p.id=p_actor_id;
  IF NOT FOUND OR v_role IS DISTINCT FROM p_actor_role THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_ATOR_NAO_AUTORIZADO';
  END IF;

  SELECT m.* INTO v_original
  FROM public.banco_horas_movimentacoes m
  WHERE m.id=p_movimentacao_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BH_FOLGA_ESTORNO_MOVIMENTACAO_NAO_ENCONTRADA'; END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_original.policial_id::text));
  SELECT m.* INTO v_original
  FROM public.banco_horas_movimentacoes m
  WHERE m.id=p_movimentacao_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BH_FOLGA_ESTORNO_MOVIMENTACAO_NAO_ENCONTRADA'; END IF;
  IF v_original.tipo<>'utilizacao_folga' THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TIPO_INVALIDO';
  END IF;
  IF v_original.solicitacao_id IS NOT NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_UTILIZACAO_VINCULADA';
  END IF;
  IF v_original.horas<>0 OR v_original.quantidade_folgas<>1 OR v_original.folga_unidade_id IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_MOVIMENTACAO_INCONSISTENTE';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.banco_horas_folgas_estornos e
    WHERE e.movimentacao_original_id=v_original.id
  ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_JA_REALIZADO';
  END IF;

  SELECT u.* INTO v_unidade
  FROM public.banco_horas_folgas_unidades u
  WHERE u.id=v_original.folga_unidade_id AND u.policial_id=v_original.policial_id
  FOR UPDATE;
  IF NOT FOUND OR v_unidade.situacao<>'utilizada' THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_UNIDADE_INCONSISTENTE';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.banco_horas_folgas_reservas r
    WHERE r.folga_unidade_id=v_unidade.id AND r.situacao IN ('reservada','consumida')
  ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_UNIDADE_RESERVADA';
  END IF;

  DELETE FROM public.banco_horas_folgas_utilizacoes_ativas
  WHERE folga_unidade_id=v_unidade.id AND movimentacao_id=v_original.id
    AND policial_id=v_original.policial_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BH_FOLGA_ESTORNO_UTILIZACAO_ATIVA_AUSENTE'; END IF;

  v_reason := 'Estorno autorizado da utilização '||v_original.id::text||': '||pg_catalog.btrim(p_justificativa);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_actor_id::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',p_actor_role,true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','api_estornar_utilizacao_folga',true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',pg_catalog.btrim(p_justificativa),true);

  UPDATE public.banco_horas_folgas_unidades
  SET situacao='disponivel',
      situacao_em=pg_catalog.clock_timestamp(),
      situacao_por=p_actor_id,
      motivo_situacao=v_reason
  WHERE id=v_unidade.id AND situacao='utilizada';
  IF NOT FOUND THEN RAISE EXCEPTION 'BH_FOLGA_ESTORNO_UNIDADE_INCONSISTENTE'; END IF;

  INSERT INTO public.banco_horas_folgas_estornos
    (movimentacao_original_id,folga_unidade_id,policial_id,ator_id,justificativa)
  VALUES
    (v_original.id,v_unidade.id,v_original.policial_id,p_actor_id,pg_catalog.btrim(p_justificativa))
  RETURNING * INTO v_estorno;

  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(v_prev_justification,''),true);
  RETURN v_estorno;
END;
$$;
ALTER FUNCTION public.estornar_utilizacao_folga_banco_horas_v1(uuid,text,uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.estornar_utilizacao_folga_banco_horas_v1(uuid,text,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.estornar_utilizacao_folga_banco_horas_v1(uuid,text,uuid,text) TO service_role;

COMMIT;
