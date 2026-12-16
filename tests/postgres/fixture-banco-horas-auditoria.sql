CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;

CREATE TABLE public.banco_horas_movimentacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policial_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('credito','debito','ajuste_zeragem','concessao_folga','utilizacao_folga')),
  horas numeric(7,2) NOT NULL,
  quantidade_folgas integer NOT NULL DEFAULT 0,
  horas_servico numeric(7,2),
  descricao text NOT NULL,
  data_referencia date,
  turno text,
  turno_descricao text,
  solicitacao_id uuid,
  registrado_por uuid NOT NULL,
  justificativa_ajuste text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (solicitacao_id)
);

CREATE FUNCTION public.registrar_utilizacao_folga_banco_horas_v2(
  p_policial_id uuid, p_data_referencia date, p_horas_servico numeric,
  p_turno text, p_turno_descricao text, p_descricao text, p_registrado_por uuid
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_row public.banco_horas_movimentacoes;
BEGIN
  INSERT INTO public.banco_horas_movimentacoes
    (policial_id,tipo,horas,quantidade_folgas,horas_servico,descricao,data_referencia,turno,turno_descricao,registrado_por)
  VALUES (p_policial_id,'utilizacao_folga',0,1,p_horas_servico,p_descricao,p_data_referencia,p_turno,p_turno_descricao,p_registrado_por)
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

CREATE TABLE public.banco_horas_solicitacoes (
  id uuid PRIMARY KEY,
  policial_id uuid NOT NULL,
  horas_solicitadas numeric(7,2) NOT NULL,
  status text NOT NULL DEFAULT 'pendente',
  parecer text,
  analisada_por uuid
);

INSERT INTO public.banco_horas_solicitacoes (id,policial_id,horas_solicitadas)
VALUES ('40000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000002',2);

CREATE FUNCTION public.analisar_solicitacao_banco_horas_v3(
  p_solicitacao_id uuid, p_status text, p_parecer text, p_analisada_por uuid
)
RETURNS public.banco_horas_solicitacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_solicitacao public.banco_horas_solicitacoes;
BEGIN
  UPDATE public.banco_horas_solicitacoes SET status=p_status,parecer=coalesce(p_parecer,parecer),
    analisada_por=p_analisada_por WHERE id=p_solicitacao_id RETURNING * INTO v_solicitacao;
  IF p_status='deferida' THEN
    INSERT INTO public.banco_horas_movimentacoes
      (policial_id,tipo,horas,quantidade_folgas,descricao,solicitacao_id,registrado_por)
    VALUES (v_solicitacao.policial_id,'credito',v_solicitacao.horas_solicitadas,0,
      'aprovação sintética',v_solicitacao.id,p_analisada_por);
  END IF;
  RETURN v_solicitacao;
END;
$$;
