-- Auditoria append-only das movimentações do Banco de Horas.
-- Executar somente após revisão e em janela própria; esta migration não foi aplicada.
BEGIN;

DO $preflight$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'BH_AUDIT_MIGRATION_REQUIRES_POSTGRES_OWNER';
  END IF;
  IF to_regclass('public.banco_horas_movimentacoes') IS NULL THEN
    RAISE EXCEPTION 'BH_AUDIT_MOVIMENTATIONS_TABLE_MISSING';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'banco_horas_movimentacoes'
        AND column_name IN ('id','policial_id','tipo','horas','quantidade_folgas',
          'horas_servico','descricao','data_referencia','turno','turno_descricao',
          'solicitacao_id','registrado_por','justificativa_ajuste','created_at')) <> 14 THEN
    RAISE EXCEPTION 'BH_AUDIT_MOVIMENTATIONS_SCHEMA_MISMATCH';
  END IF;
END;
$preflight$;

CREATE TABLE IF NOT EXISTS public.banco_horas_movimentacoes_auditoria (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  movimentacao_id uuid NOT NULL,
  policial_id uuid NOT NULL,
  operacao text NOT NULL CHECK (operacao IN ('INSERT','UPDATE','DELETE')),
  ocorrido_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  ator_id uuid,
  ator_tipo text NOT NULL CHECK (ator_tipo IN ('humano_autenticado','tecnico')),
  ator_perfil text,
  origem text NOT NULL,
  justificativa text,
  valores_anteriores jsonb,
  valores_posteriores jsonb
);
ALTER TABLE public.banco_horas_movimentacoes_auditoria OWNER TO postgres;

CREATE INDEX IF NOT EXISTS banco_horas_movimentacoes_auditoria_policial_tempo_idx
  ON public.banco_horas_movimentacoes_auditoria (policial_id, ocorrido_em DESC, id DESC);
CREATE INDEX IF NOT EXISTS banco_horas_movimentacoes_auditoria_operacao_tempo_idx
  ON public.banco_horas_movimentacoes_auditoria (operacao, ocorrido_em DESC, id DESC);

REVOKE ALL ON public.banco_horas_movimentacoes_auditoria FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.banco_horas_movimentacoes_auditoria TO service_role;
REVOKE ALL ON SEQUENCE public.banco_horas_movimentacoes_auditoria_id_seq FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.banco_horas_movimentacoes_auditoria ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.impedir_alteracao_auditoria_banco_horas()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'BH_AUDIT_APPEND_ONLY';
END;
$$;
ALTER FUNCTION public.impedir_alteracao_auditoria_banco_horas() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impedir_alteracao_auditoria_banco_horas() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS banco_horas_auditoria_append_only ON public.banco_horas_movimentacoes_auditoria;
CREATE TRIGGER banco_horas_auditoria_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON public.banco_horas_movimentacoes_auditoria
  FOR EACH STATEMENT EXECUTE FUNCTION public.impedir_alteracao_auditoria_banco_horas();

CREATE OR REPLACE FUNCTION public.auditar_movimentacao_banco_horas()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_before jsonb;
  v_after jsonb;
  v_actor uuid;
  v_actor_role text;
  v_origin text;
  v_request_path text := nullif(current_setting('request.path', true), '');
  v_justification text;
  v_operation text := TG_OP;
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') THEN v_before := to_jsonb(OLD); END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN v_after := to_jsonb(NEW); END IF;
  BEGIN v_actor := nullif(current_setting('log2cia.bh_actor_id', true), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN v_actor := NULL; END;
  v_actor_role := nullif(current_setting('log2cia.bh_actor_role', true), '');
  v_origin := nullif(current_setting('log2cia.bh_origin', true), '');
  IF v_origin IS NULL THEN
    v_origin := CASE
      WHEN v_request_path IN (
        '/rpc/analisar_solicitacao_banco_horas',
        '/rpc/analisar_solicitacao_banco_horas_v2',
        '/rpc/analisar_solicitacao_banco_horas_v3',
        '/rpc/analisar_solicitacao_banco_horas_v4'
      ) THEN 'supabase_rpc_analisar_solicitacao'
      WHEN v_request_path IN (
        '/rpc/registrar_utilizacao_folga_banco_horas',
        '/rpc/registrar_utilizacao_folga_banco_horas_v2'
      ) THEN 'supabase_rpc_utilizar_folga'
      WHEN v_request_path = '/banco_horas_movimentacoes' THEN 'supabase_rest_movimentacoes'
      ELSE 'database_writer_unclassified'
    END;
  END IF;
  v_justification := nullif(current_setting('log2cia.bh_justification', true), '');
  INSERT INTO public.banco_horas_movimentacoes_auditoria
    (movimentacao_id, policial_id, operacao, ator_id, ator_tipo, ator_perfil, origem, justificativa,
     valores_anteriores, valores_posteriores)
  VALUES (
    coalesce(NEW.id, OLD.id), coalesce(NEW.policial_id, OLD.policial_id), v_operation, v_actor,
    CASE WHEN v_actor IS NULL THEN 'tecnico' ELSE 'humano_autenticado' END,
    CASE WHEN v_actor IS NULL THEN NULL ELSE v_actor_role END,
    v_origin, v_justification, v_before, v_after
  );
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.auditar_movimentacao_banco_horas() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.auditar_movimentacao_banco_horas() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS banco_horas_movimentacoes_audit_row ON public.banco_horas_movimentacoes;
CREATE TRIGGER banco_horas_movimentacoes_audit_row
  AFTER INSERT OR UPDATE OR DELETE ON public.banco_horas_movimentacoes
  FOR EACH ROW EXECUTE FUNCTION public.auditar_movimentacao_banco_horas();

-- As RPCs abaixo são a única forma do backend registrar ator humano confiável.
-- O backend envia p_actor_id a partir da sessão validada; nunca do body.
CREATE OR REPLACE FUNCTION public.registrar_movimentacao_banco_horas_audit_v1(
  p_actor_id uuid, p_actor_role text, p_payload jsonb
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_row public.banco_horas_movimentacoes;
  v_prev_actor text := current_setting('log2cia.bh_actor_id', true);
  v_prev_role text := current_setting('log2cia.bh_actor_role', true);
  v_prev_origin text := current_setting('log2cia.bh_origin', true);
  v_prev_justification text := current_setting('log2cia.bh_justification', true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','p1') OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'BH_AUDIT_INVALID_ACTOR_OR_PAYLOAD';
  END IF;
  PERFORM set_config('log2cia.bh_actor_id', p_actor_id::text, true);
  PERFORM set_config('log2cia.bh_actor_role', p_actor_role, true);
  PERFORM set_config('log2cia.bh_origin',
    CASE WHEN p_payload->>'tipo' = 'concessao_folga' THEN 'api_conceder_folga' ELSE 'api_movimentar' END, true);
  INSERT INTO public.banco_horas_movimentacoes
    (policial_id,tipo,horas,quantidade_folgas,horas_servico,descricao,data_referencia,
     turno,turno_descricao,registrado_por)
  VALUES (
    (p_payload->>'policial_id')::uuid, p_payload->>'tipo', (p_payload->>'horas')::numeric,
    coalesce((p_payload->>'quantidade_folgas')::integer,0),
    nullif(p_payload->>'horas_servico','')::numeric, p_payload->>'descricao',
    nullif(p_payload->>'data_referencia','')::date, p_payload->>'turno',
    p_payload->>'turno_descricao', p_actor_id
  ) RETURNING * INTO v_row;
  PERFORM set_config('log2cia.bh_actor_id', coalesce(v_prev_actor,''), true);
  PERFORM set_config('log2cia.bh_actor_role', coalesce(v_prev_role,''), true);
  PERFORM set_config('log2cia.bh_origin', coalesce(v_prev_origin,''), true);
  PERFORM set_config('log2cia.bh_justification', coalesce(v_prev_justification,''), true);
  RETURN v_row;
END;
$$;
ALTER FUNCTION public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.editar_movimentacao_banco_horas_audit_v1(
  p_actor_id uuid, p_actor_role text, p_movimentacao_id uuid, p_payload jsonb, p_justificativa text DEFAULT NULL
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_row public.banco_horas_movimentacoes;
  v_prev_actor text := current_setting('log2cia.bh_actor_id', true);
  v_prev_role text := current_setting('log2cia.bh_actor_role', true);
  v_prev_origin text := current_setting('log2cia.bh_origin', true);
  v_prev_justification text := current_setting('log2cia.bh_justification', true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','p1') OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'BH_AUDIT_INVALID_ACTOR_OR_PAYLOAD';
  END IF;
  PERFORM set_config('log2cia.bh_actor_id', p_actor_id::text, true);
  PERFORM set_config('log2cia.bh_actor_role', p_actor_role, true);
  PERFORM set_config('log2cia.bh_origin', 'api_manual_update', true);
  PERFORM set_config('log2cia.bh_justification', coalesce(p_justificativa,''), true);
  UPDATE public.banco_horas_movimentacoes SET
    tipo=p_payload->>'tipo', horas=(p_payload->>'horas')::numeric,
    quantidade_folgas=coalesce((p_payload->>'quantidade_folgas')::integer,0),
    descricao=p_payload->>'descricao', data_referencia=nullif(p_payload->>'data_referencia','')::date,
    turno=p_payload->>'turno', turno_descricao=p_payload->>'turno_descricao'
  WHERE id=p_movimentacao_id RETURNING * INTO v_row;
  IF NOT FOUND THEN
    PERFORM set_config('log2cia.bh_actor_id', coalesce(v_prev_actor,''), true);
    PERFORM set_config('log2cia.bh_actor_role', coalesce(v_prev_role,''), true);
    PERFORM set_config('log2cia.bh_origin', coalesce(v_prev_origin,''), true);
    PERFORM set_config('log2cia.bh_justification', coalesce(v_prev_justification,''), true);
    RETURN NULL;
  END IF;
  PERFORM set_config('log2cia.bh_actor_id', coalesce(v_prev_actor,''), true);
  PERFORM set_config('log2cia.bh_actor_role', coalesce(v_prev_role,''), true);
  PERFORM set_config('log2cia.bh_origin', coalesce(v_prev_origin,''), true);
  PERFORM set_config('log2cia.bh_justification', coalesce(v_prev_justification,''), true);
  RETURN v_row;
END;
$$;
ALTER FUNCTION public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(
  p_actor_id uuid, p_actor_role text, p_movimentacao_id uuid, p_justificativa text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid;
  v_prev_actor text := current_setting('log2cia.bh_actor_id', true);
  v_prev_role text := current_setting('log2cia.bh_actor_role', true);
  v_prev_origin text := current_setting('log2cia.bh_origin', true);
  v_prev_justification text := current_setting('log2cia.bh_justification', true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','p1','oficial') THEN
    RAISE EXCEPTION 'BH_AUDIT_INVALID_ACTOR';
  END IF;
  PERFORM set_config('log2cia.bh_actor_id', p_actor_id::text, true);
  PERFORM set_config('log2cia.bh_actor_role', p_actor_role, true);
  PERFORM set_config('log2cia.bh_origin', 'api_manual_delete', true);
  PERFORM set_config('log2cia.bh_justification', coalesce(p_justificativa,''), true);
  DELETE FROM public.banco_horas_movimentacoes WHERE id=p_movimentacao_id RETURNING id INTO v_id;
  PERFORM set_config('log2cia.bh_actor_id', coalesce(v_prev_actor,''), true);
  PERFORM set_config('log2cia.bh_actor_role', coalesce(v_prev_role,''), true);
  PERFORM set_config('log2cia.bh_origin', coalesce(v_prev_origin,''), true);
  PERFORM set_config('log2cia.bh_justification', coalesce(v_prev_justification,''), true);
  RETURN v_id;
END;
$$;
ALTER FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.conceder_folga_banco_horas_audit_v1(
  p_actor_id uuid, p_actor_role text, p_payload jsonb
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_payload jsonb := p_payload || jsonb_build_object('tipo','concessao_folga','horas',0,'turno',NULL,'turno_descricao',NULL);
BEGIN
  RETURN public.registrar_movimentacao_banco_horas_audit_v1(p_actor_id,p_actor_role,v_payload);
END;
$$;
ALTER FUNCTION public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.utilizar_folga_banco_horas_audit_v1(
  p_actor_id uuid, p_actor_role text, p_policial_id uuid, p_data_referencia date,
  p_horas_servico numeric, p_turno text, p_turno_descricao text, p_descricao text
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_row public.banco_horas_movimentacoes;
  v_prev_actor text := current_setting('log2cia.bh_actor_id', true);
  v_prev_role text := current_setting('log2cia.bh_actor_role', true);
  v_prev_origin text := current_setting('log2cia.bh_origin', true);
  v_prev_justification text := current_setting('log2cia.bh_justification', true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','p1') THEN RAISE EXCEPTION 'BH_AUDIT_INVALID_ACTOR'; END IF;
  PERFORM set_config('log2cia.bh_actor_id', p_actor_id::text, true);
  PERFORM set_config('log2cia.bh_actor_role', p_actor_role, true);
  PERFORM set_config('log2cia.bh_origin', 'api_utilizacao_folga', true);
  SELECT * INTO v_row FROM public.registrar_utilizacao_folga_banco_horas_v2(
    p_policial_id => p_policial_id, p_data_referencia => p_data_referencia,
    p_horas_servico => p_horas_servico, p_turno => p_turno,
    p_turno_descricao => p_turno_descricao, p_descricao => p_descricao,
    p_registrado_por => p_actor_id
  );
  PERFORM set_config('log2cia.bh_actor_id', coalesce(v_prev_actor,''), true);
  PERFORM set_config('log2cia.bh_actor_role', coalesce(v_prev_role,''), true);
  PERFORM set_config('log2cia.bh_origin', coalesce(v_prev_origin,''), true);
  PERFORM set_config('log2cia.bh_justification', coalesce(v_prev_justification,''), true);
  RETURN v_row;
END;
$$;
ALTER FUNCTION public.utilizar_folga_banco_horas_audit_v1(uuid,text,uuid,date,numeric,text,text,text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.utilizar_folga_banco_horas_audit_v1(uuid,text,uuid,date,numeric,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.utilizar_folga_banco_horas_audit_v1(uuid,text,uuid,date,numeric,text,text,text) TO service_role;

COMMIT;
