CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;

CREATE TABLE public.policiais (id uuid PRIMARY KEY, status text NOT NULL);
CREATE TABLE public.macroareas_operacao (id uuid PRIMARY KEY, nome text NOT NULL, ativa boolean NOT NULL DEFAULT true);
CREATE TABLE public.viaturas (
  id uuid PRIMARY KEY, ativo boolean NOT NULL DEFAULT true, situacao text NOT NULL DEFAULT 'operando',
  quilometragem_atual numeric NOT NULL DEFAULT 0
);
CREATE TABLE public.viatura_checkins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), viatura_id uuid NOT NULL REFERENCES public.viaturas(id),
  responsavel_id uuid NOT NULL REFERENCES public.policiais(id), iniciado_por uuid NOT NULL REFERENCES public.policiais(id),
  data_hora_inicio timestamptz NOT NULL DEFAULT now(), km_inicial numeric NOT NULL, tipo_entrada text NOT NULL,
  ativo boolean NOT NULL DEFAULT true, data_hora_fim timestamptz,
  responsavel_saida_id uuid REFERENCES public.policiais(id), encerrado_por uuid REFERENCES public.policiais(id),
  km_final numeric, tipo_saida text, observacoes_entrada text, observacoes_saida text,
  checklist_entrada jsonb NOT NULL DEFAULT '{}'::jsonb, checklist_saida jsonb NOT NULL DEFAULT '{}'::jsonb,
  fotos_entrada jsonb NOT NULL DEFAULT '[]'::jsonb, fotos_saida jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE UNIQUE INDEX viatura_checkins_um_ativo_por_viatura ON public.viatura_checkins(viatura_id) WHERE ativo;

CREATE FUNCTION public.viatura_checkin_criar(uuid,uuid,uuid,numeric,text,jsonb,text,jsonb)
RETURNS public.viatura_checkins LANGUAGE plpgsql AS $fn$
DECLARE v public.viaturas%rowtype; c public.viatura_checkins%rowtype;
BEGIN
  SELECT * INTO v FROM public.viaturas WHERE id=$1 FOR UPDATE;
  IF NOT FOUND OR NOT v.ativo OR v.situacao <> 'operando' THEN RAISE EXCEPTION 'Viatura indisponível'; END IF;
  IF v.quilometragem_atual <> $4 THEN RAISE EXCEPTION 'Quilometragem divergente'; END IF;
  INSERT INTO public.viatura_checkins(viatura_id,responsavel_id,iniciado_por,km_inicial,tipo_entrada,observacoes_entrada,checklist_entrada)
  VALUES($1,$2,$3,$4,$5,$7,$6) RETURNING * INTO c;
  UPDATE public.viaturas SET situacao='em_servico' WHERE id=$1;
  RETURN c;
END $fn$;

CREATE FUNCTION public.viatura_checkout_fechar(uuid,uuid,uuid,numeric,text,jsonb,text,jsonb)
RETURNS public.viatura_checkins LANGUAGE plpgsql AS $fn$
DECLARE c public.viatura_checkins%rowtype;
BEGIN
  UPDATE public.viatura_checkins SET ativo=false,data_hora_fim=clock_timestamp(),km_final=$4,
    tipo_saida=$5,observacoes_saida=$7,responsavel_saida_id=$2,encerrado_por=$3
  WHERE id=$1 AND ativo RETURNING * INTO c;
  IF NOT FOUND THEN RAISE EXCEPTION 'Check-in ativo ausente'; END IF;
  UPDATE public.viaturas SET situacao='operando',quilometragem_atual=$4 WHERE id=c.viatura_id;
  RETURN c;
END $fn$;

INSERT INTO public.policiais(id,status) VALUES
 ('10000000-0000-4000-8000-000000000001','EM ATIVIDADE'),
 ('10000000-0000-4000-8000-000000000002','EM ATIVIDADE'),
 ('10000000-0000-4000-8000-000000000003','EM ATIVIDADE'),
 ('10000000-0000-4000-8000-000000000004','EM ATIVIDADE');
INSERT INTO public.policiais(id, status)
SELECT md5('large-team-' || integrante)::uuid, 'EM ATIVIDADE'
FROM generate_series(5, 30) AS integrante;
INSERT INTO public.macroareas_operacao(id,nome,ativa) VALUES ('20000000-0000-4000-8000-000000000001','Área sintética',true);
INSERT INTO public.viaturas(id,quilometragem_atual) VALUES
 ('30000000-0000-4000-8000-000000000001',100),
 ('30000000-0000-4000-8000-000000000002',200),
 ('30000000-0000-4000-8000-000000000003',300);
