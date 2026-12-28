\set ON_ERROR_STOP on
DO $guard$
BEGIN
  IF current_user<>'postgres' OR current_database()<>'log2cia_bh_submission_sync_test'
     OR current_setting('server_version_num')::integer<>170006
     OR pg_catalog.to_regclass('public.banco_horas_solicitacoes') IS NOT NULL THEN
    RAISE EXCEPTION 'BH_SUBMISSION_FIXTURE|wrong_or_nonempty_database';
  END IF;
END
$guard$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE public.policiais(id uuid PRIMARY KEY,role text NOT NULL);
INSERT INTO public.policiais VALUES
 ('10000000-0000-4000-8000-000000000001','policial'),
 ('10000000-0000-4000-8000-000000000002','p1');
CREATE TABLE public.banco_horas_solicitacoes(
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  policial_id uuid NOT NULL REFERENCES public.policiais(id),
  tipo text NOT NULL,
  status text NOT NULL DEFAULT 'pendente',
  origem_dispensa text,
  chave_idempotencia uuid,
  hash_idempotencia text,
  analisada_por uuid,
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.banco_horas_solicitacoes ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.banco_horas_solicitacao_anexos(
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  solicitacao_id uuid NOT NULL UNIQUE REFERENCES public.banco_horas_solicitacoes(id),
  sha256 text NOT NULL,
  estado text NOT NULL CHECK(estado IN ('PENDENTE_UPLOAD','DISPONIVEL','REJEITADO','CANCELADO')),
  atualizado_em timestamptz DEFAULT now()
);
ALTER TABLE public.banco_horas_solicitacao_anexos ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.banco_horas_movimentacoes(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  solicitacao_id uuid NOT NULL UNIQUE REFERENCES public.banco_horas_solicitacoes(id),
  quantidade numeric NOT NULL
);
CREATE TABLE public.notificacoes_internas(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  destinatario_id uuid NOT NULL REFERENCES public.policiais(id),
  banco_horas_solicitacao_id uuid REFERENCES public.banco_horas_solicitacoes(id),
  tipo text NOT NULL
);
CREATE UNIQUE INDEX notificacoes_internas_banco_evento_uidx
  ON public.notificacoes_internas(destinatario_id,banco_horas_solicitacao_id,tipo)
  WHERE banco_horas_solicitacao_id IS NOT NULL;
GRANT SELECT,INSERT,UPDATE ON public.banco_horas_solicitacoes TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.banco_horas_solicitacao_anexos TO service_role;
GRANT SELECT,INSERT ON public.notificacoes_internas TO service_role;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

CREATE FUNCTION public.notificacoes_banco_horas_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_OP='INSERT' AND NEW.status='pendente' AND NEW.tipo IN ('inclusao_horas','dispensa') THEN
    INSERT INTO public.notificacoes_internas(destinatario_id,banco_horas_solicitacao_id,tipo)
    SELECT id,NEW.id,'BANCO_HORAS_NOVA' FROM public.policiais WHERE role IN ('master','p1','oficial')
    ON CONFLICT(destinatario_id,banco_horas_solicitacao_id,tipo) WHERE banco_horas_solicitacao_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.notificacoes_banco_horas_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notificacoes_banco_horas_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER notificacoes_banco_horas_v1 AFTER INSERT OR UPDATE OF status
ON public.banco_horas_solicitacoes FOR EACH ROW EXECUTE FUNCTION public.notificacoes_banco_horas_v1();

CREATE FUNCTION public.analisar_solicitacao_banco_horas_v3(p_solicitacao_id uuid,p_status text,p_parecer text,p_analisada_por uuid)
RETURNS public.banco_horas_solicitacoes LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_s public.banco_horas_solicitacoes;
BEGIN
  SELECT * INTO v_s FROM public.banco_horas_solicitacoes WHERE id=p_solicitacao_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SOLICITACAO_NAO_ENCONTRADA'; END IF;
  IF v_s.status<>'pendente' THEN RAISE EXCEPTION 'SOLICITACAO_NAO_PENDENTE'; END IF;
  UPDATE public.banco_horas_solicitacoes SET status=p_status,analisada_por=p_analisada_por,updated_at=now()
   WHERE id=p_solicitacao_id RETURNING * INTO v_s;
  IF p_status='deferida' AND v_s.tipo='inclusao_horas' THEN
    INSERT INTO public.banco_horas_movimentacoes(solicitacao_id,quantidade) VALUES(v_s.id,4);
  END IF;
  RETURN v_s;
END;
$$;
ALTER FUNCTION public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid) TO service_role;

CREATE FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(
 p_actor_id uuid,p_folga_unidade_id uuid,p_horas_solicitadas numeric,p_data_servico date,
 p_turno text,p_turno_descricao text,p_justificativa text,p_numero_ocorrencia text
) RETURNS public.banco_horas_solicitacoes LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_s public.banco_horas_solicitacoes;
BEGIN
 INSERT INTO public.banco_horas_solicitacoes(policial_id,tipo,status,origem_dispensa)
 VALUES(p_actor_id,'dispensa','pendente','folga') RETURNING * INTO v_s;
 RETURN v_s;
END;
$$;
ALTER FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(uuid,uuid,numeric,date,text,text,text,text) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(uuid,uuid,numeric,date,text,text,text,text) TO service_role;

CREATE FUNCTION public.solicitar_dispensa_folga_banco_horas_idempotente_v1(
 p_actor_id uuid,p_horas_solicitadas numeric,p_data_servico date,p_turno text,
 p_turno_descricao text,p_justificativa text,p_numero_ocorrencia text,
 p_chave_idempotencia uuid,p_hash_idempotencia text
) RETURNS public.banco_horas_solicitacoes LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_s public.banco_horas_solicitacoes;
BEGIN
 v_s:=public.solicitar_dispensa_folga_banco_horas_v1(p_actor_id,NULL,p_horas_solicitadas,p_data_servico,p_turno,p_turno_descricao,p_justificativa,p_numero_ocorrencia);
 UPDATE public.banco_horas_solicitacoes SET chave_idempotencia=p_chave_idempotencia,hash_idempotencia=p_hash_idempotencia
  WHERE id=v_s.id RETURNING * INTO v_s;
 RETURN v_s;
END;
$$;
ALTER FUNCTION public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text) TO service_role;

-- Solicitação legada: a migration deve preservá-la como elegível.
INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo)
VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','inclusao_horas');
INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo)
VALUES('20000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000001','inclusao_horas');
INSERT INTO public.banco_horas_solicitacao_anexos(solicitacao_id,sha256,estado)
VALUES('20000000-0000-4000-8000-000000000009',repeat('e',64),'PENDENTE_UPLOAD');
