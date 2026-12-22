-- Casos anteriores à M2: uma concessão única, múltiplas concessões e consumo.
INSERT INTO public.policiais(id,role) VALUES
  ('10000000-0000-4000-8000-000000000010','policial'),
  ('10000000-0000-4000-8000-000000000011','policial'),
  ('10000000-0000-4000-8000-000000000012','policial');

INSERT INTO public.banco_horas_movimentacoes
  (id,policial_id,tipo,horas,quantidade_folgas,descricao,registrado_por,created_at)
VALUES
  ('30000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000010','concessao_folga',0,2,'Concessão única sintética — caso reconciliável','10000000-0000-4000-8000-000000000001','2026-12-01T12:00:00Z'),
  ('30000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000011','concessao_folga',0,1,'Primeira concessão sintética — ambígua','10000000-0000-4000-8000-000000000001','2026-12-02T12:00:00Z'),
  ('30000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000011','concessao_folga',0,1,'Segunda concessão sintética — ambígua','10000000-0000-4000-8000-000000000001','2026-12-03T12:00:00Z'),
  ('30000000-0000-4000-8000-000000000013','10000000-0000-4000-8000-000000000012','concessao_folga',0,2,'Concessão com uso sintética','10000000-0000-4000-8000-000000000001','2026-12-04T12:00:00Z');
