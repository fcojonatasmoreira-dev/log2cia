INSERT INTO public.solicitacoes_eventos (id)
VALUES ('70000000-0000-4000-8000-000000000008');

SELECT public.solicitacao_evento_definir_area(
  '70000000-0000-4000-8000-000000000008',
  '60000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000008'
);
GRANT TRUNCATE ON public.solicitacao_evento_areas_historico TO service_role;
