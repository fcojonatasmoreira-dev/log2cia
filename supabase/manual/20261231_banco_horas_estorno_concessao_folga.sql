-- Estorno auditável de concessões de folga ainda disponíveis.
-- Preserva o lançamento original, chaves de idempotência, anexos e histórico.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.banco_horas_movimentacoes') IS NULL
     OR to_regclass('public.banco_horas_folgas_unidades') IS NULL
     OR to_regclass('public.banco_horas_folgas_unidades_historico') IS NULL
     OR to_regprocedure('public.registrar_historico_unidade_folga_v1()') IS NULL
     OR to_regprocedure('public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text)') IS NULL
     OR to_regprocedure('public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'Preflight: estrutura de folgas individuais ausente.';
  END IF;
  IF to_regclass('public.banco_horas_folgas_concessao_estornos') IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight: tabela de estornos já existe; revisar antes de continuar.';
  END IF;
END;
$$;

CREATE TABLE public.banco_horas_folgas_concessao_estornos (
  movimentacao_id uuid PRIMARY KEY REFERENCES public.banco_horas_movimentacoes(id) ON DELETE RESTRICT,
  policial_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  quantidade_folgas integer NOT NULL CHECK (quantidade_folgas > 0),
  estornado_por uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  ocorrido_em timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  justificativa text
);
ALTER TABLE public.banco_horas_folgas_concessao_estornos OWNER TO postgres;
ALTER TABLE public.banco_horas_folgas_concessao_estornos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banco_horas_folgas_concessao_estornos FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.banco_horas_folgas_concessao_estornos TO service_role;

CREATE TRIGGER banco_horas_folgas_concessao_estornos_append_only
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.banco_horas_folgas_concessao_estornos
FOR EACH STATEMENT EXECUTE FUNCTION public.bloquear_alteracao_historico_folga_v1();

CREATE FUNCTION public.estornar_concessao_folga_banco_horas_v1(
  p_actor_id uuid, p_actor_role text, p_movimentacao_id uuid, p_justificativa text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_mov public.banco_horas_movimentacoes;
  v_disponiveis integer;
  v_bloqueadas integer;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
  v_prev_justification text := current_setting('log2cia.bh_justification',true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','p1','oficial') THEN
    RAISE EXCEPTION 'BH_AUDIT_INVALID_ACTOR';
  END IF;
  SELECT * INTO v_mov FROM public.banco_horas_movimentacoes WHERE id=p_movimentacao_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_mov.policial_id::text));
  SELECT * INTO v_mov FROM public.banco_horas_movimentacoes WHERE id=p_movimentacao_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_mov.tipo IS DISTINCT FROM 'concessao_folga' THEN
    RAISE EXCEPTION 'MOVIMENTACAO_NAO_E_CONCESSAO_FOLGA';
  END IF;
  IF EXISTS (SELECT 1 FROM public.banco_horas_folgas_concessao_estornos WHERE movimentacao_id=p_movimentacao_id) THEN
    RAISE EXCEPTION 'CONCESSAO_FOLGA_JA_ESTORNADA';
  END IF;
  PERFORM 1 FROM public.banco_horas_folgas_unidades
    WHERE origem_movimentacao_uuid=p_movimentacao_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades
      WHERE origem_movimentacao_uuid=p_movimentacao_id
        AND situacao IN ('reservada','utilizada','legado_nao_reconciliado')) THEN
    RAISE EXCEPTION 'FOLGA_COM_RESERVA_OU_UTILIZACAO';
  END IF;
  SELECT count(*) FILTER (WHERE situacao='disponivel'), count(*) FILTER (WHERE situacao<>'revogada')
    INTO v_disponiveis, v_bloqueadas
  FROM public.banco_horas_folgas_unidades
  WHERE origem_movimentacao_uuid=p_movimentacao_id;
  IF v_disponiveis=0 THEN
    RAISE EXCEPTION 'CONCESSAO_FOLGA_SEM_UNIDADES_DISPONIVEIS';
  END IF;
  IF v_disponiveis<>v_bloqueadas THEN
    RAISE EXCEPTION 'FOLGA_COM_RESERVA_OU_UTILIZACAO';
  END IF;

  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_actor_id::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',p_actor_role,true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','api_estorno_concessao_folga',true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(p_justificativa,''),true);
  INSERT INTO public.banco_horas_folgas_concessao_estornos
    (movimentacao_id,policial_id,quantidade_folgas,estornado_por,justificativa)
  VALUES (p_movimentacao_id,v_mov.policial_id,v_disponiveis,p_actor_id,nullif(pg_catalog.btrim(p_justificativa),''));
  UPDATE public.banco_horas_folgas_unidades
  SET situacao='revogada',situacao_em=pg_catalog.clock_timestamp(),situacao_por=p_actor_id,
      motivo_situacao=coalesce(nullif(pg_catalog.btrim(p_justificativa),''),'Concessão estornada por operação autorizada')
  WHERE origem_movimentacao_uuid=p_movimentacao_id AND situacao='disponivel';
  IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_COM_RESERVA_OU_UTILIZACAO'; END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(v_prev_justification,''),true);
  RETURN p_movimentacao_id;
END;
$$;
ALTER FUNCTION public.estornar_concessao_folga_banco_horas_v1(uuid,text,uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.estornar_concessao_folga_banco_horas_v1(uuid,text,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.estornar_concessao_folga_banco_horas_v1(uuid,text,uuid,text) TO service_role;

-- Impede edição posterior de concessões estornadas, que poderia recriar unidades.
CREATE OR REPLACE FUNCTION public.editar_movimentacao_banco_horas_audit_v1(
  p_actor_id uuid, p_actor_role text, p_movimentacao_id uuid, p_payload jsonb, p_justificativa text DEFAULT NULL
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_row public.banco_horas_movimentacoes;
  v_policial_id uuid;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
  v_prev_justification text := current_setting('log2cia.bh_justification',true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','p1') OR p_payload IS NULL
     OR pg_catalog.jsonb_typeof(p_payload)<>'object' THEN
    RAISE EXCEPTION 'BH_AUDIT_INVALID_ACTOR_OR_PAYLOAD';
  END IF;
  SELECT m.policial_id INTO v_policial_id FROM public.banco_horas_movimentacoes m WHERE m.id=p_movimentacao_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_policial_id::text));
  SELECT * INTO v_row FROM public.banco_horas_movimentacoes m WHERE m.id=p_movimentacao_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.banco_horas_folgas_concessao_estornos WHERE movimentacao_id=p_movimentacao_id) THEN
    RAISE EXCEPTION 'CONCESSAO_FOLGA_ESTORNADA_IMUTAVEL';
  END IF;
  IF v_row.tipo='utilizacao_folga' OR v_row.folga_unidade_id IS NOT NULL THEN
    RAISE EXCEPTION 'UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL';
  END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_actor_id::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',p_actor_role,true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','api_manual_update',true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(p_justificativa,''),true);
  UPDATE public.banco_horas_movimentacoes SET
    tipo=p_payload->>'tipo', horas=(p_payload->>'horas')::numeric,
    quantidade_folgas=coalesce((p_payload->>'quantidade_folgas')::integer,0),
    descricao=p_payload->>'descricao',data_referencia=nullif(p_payload->>'data_referencia','')::date,
    turno=p_payload->>'turno',turno_descricao=p_payload->>'turno_descricao'
  WHERE id=p_movimentacao_id RETURNING * INTO v_row;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(v_prev_justification,''),true);
  RETURN v_row;
END;
$$;
ALTER FUNCTION public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text) OWNER TO postgres;

-- Impede que uma chamada direta ao RPC antigo contorne o novo estorno.
CREATE OR REPLACE FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(
  p_actor_id uuid, p_actor_role text, p_movimentacao_id uuid, p_justificativa text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_id uuid;
  v_row public.banco_horas_movimentacoes;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
  v_prev_justification text := current_setting('log2cia.bh_justification',true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','p1','oficial') THEN
    RAISE EXCEPTION 'BH_AUDIT_INVALID_ACTOR';
  END IF;
  SELECT * INTO v_row FROM public.banco_horas_movimentacoes WHERE id=p_movimentacao_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_row.policial_id::text));
  SELECT * INTO v_row FROM public.banco_horas_movimentacoes WHERE id=p_movimentacao_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_row.tipo='concessao_folga' THEN RAISE EXCEPTION 'CONCESSAO_FOLGA_DEVE_SER_ESTORNADA'; END IF;
  IF v_row.tipo='utilizacao_folga' OR v_row.folga_unidade_id IS NOT NULL THEN
    RAISE EXCEPTION 'UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL';
  END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_actor_id::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',p_actor_role,true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','api_manual_delete',true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(p_justificativa,''),true);
  DELETE FROM public.banco_horas_movimentacoes WHERE id=p_movimentacao_id RETURNING id INTO v_id;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(v_prev_justification,''),true);
  RETURN v_id;
END;
$$;
ALTER FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text) OWNER TO postgres;

COMMIT;
