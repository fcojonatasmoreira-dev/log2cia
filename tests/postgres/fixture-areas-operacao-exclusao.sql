CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;

CREATE TABLE public.macroareas_operacao (
  id uuid PRIMARY KEY,
  nome text NOT NULL,
  ativa boolean NOT NULL DEFAULT true
);
CREATE TABLE public.microareas_operacao (
  id uuid PRIMARY KEY,
  macroarea_id uuid NOT NULL REFERENCES public.macroareas_operacao(id) ON DELETE RESTRICT,
  nome text NOT NULL
);
CREATE TABLE public.viaturas (
  id uuid PRIMARY KEY,
  macroarea_id uuid REFERENCES public.macroareas_operacao(id) ON DELETE SET NULL
);
CREATE TABLE public.drso_escalas_areas (
  id uuid PRIMARY KEY,
  macroarea_id uuid REFERENCES public.macroareas_operacao(id) ON DELETE RESTRICT,
  microarea_id uuid REFERENCES public.microareas_operacao(id) ON DELETE RESTRICT
);
CREATE TABLE public.registros_sinteticos_vinculados (
  id uuid PRIMARY KEY,
  area_id uuid NOT NULL REFERENCES public.macroareas_operacao(id) ON DELETE RESTRICT
);
CREATE TABLE public.policiais (
  id uuid PRIMARY KEY
);
CREATE TABLE public.solicitacoes_eventos (
  id uuid PRIMARY KEY,
  equipe_responsavel text
);
GRANT ALL ON public.macroareas_operacao, public.microareas_operacao TO service_role;
-- A concessão sintética permite que TRUNCATE ... CASCADE alcance cada relação
-- dependente e que o teste prove a execução do guard da macroárea.
GRANT TRUNCATE ON public.viaturas, public.drso_escalas_areas,
  public.registros_sinteticos_vinculados, public.solicitacoes_eventos TO service_role;

INSERT INTO public.macroareas_operacao (id, nome) VALUES
  ('10000000-0000-4000-8000-000000000001', 'Com microárea'),
  ('10000000-0000-4000-8000-000000000002', 'Com viatura'),
  ('10000000-0000-4000-8000-000000000003', 'Com DRSO'),
  ('10000000-0000-4000-8000-000000000004', 'Com outro registro'),
  ('10000000-0000-4000-8000-000000000005', 'Sem vínculos'),
  ('10000000-0000-4000-8000-000000000006', 'Autorização service_role'),
  ('10000000-0000-4000-8000-000000000007', 'Concorrência com viatura'),
  ('10000000-0000-4000-8000-000000000008', 'Com evento'),
  ('10000000-0000-4000-8000-000000000009', 'Concorrência com evento');
INSERT INTO public.microareas_operacao (id, macroarea_id, nome) VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Microárea vinculada'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', 'Microárea DRSO'),
  ('20000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000005', 'Microárea livre');
INSERT INTO public.viaturas (id, macroarea_id) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002');
INSERT INTO public.policiais (id) VALUES
  ('60000000-0000-4000-8000-000000000001');
INSERT INTO public.drso_escalas_areas (id, macroarea_id, microarea_id) VALUES
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002');
INSERT INTO public.registros_sinteticos_vinculados (id, area_id) VALUES
  ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004');
