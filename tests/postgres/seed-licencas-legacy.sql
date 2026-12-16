-- Registro sintético criado no schema anterior às migrations de 08/12.
insert into public.licencas_registros
  (id, policial_id, data_emissao, data_inicio, dias_prescritos, origem,
   entrega_fisica_status, recebido_por, recebido_em, criado_por)
values
  ('20000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000004',
   (clock_timestamp() at time zone 'America/Fortaleza')::date - 12,
   (clock_timestamp() at time zone 'America/Fortaleza')::date - 11, 2,
   'PRESENCIAL_P1', 'RECEBIDA', '10000000-0000-4000-8000-000000000001', clock_timestamp(),
   '10000000-0000-4000-8000-000000000001');
insert into public.licencas_dados_restritos(registro_id, medico_nome, crm_uf, atualizado_por)
values ('20000000-0000-4000-8000-000000000001', 'Fixture legada', '12345/CE', '10000000-0000-4000-8000-000000000001');
insert into public.licencas_periodos(registro_id, data_inicio, data_fim, origem, criado_por)
values ('20000000-0000-4000-8000-000000000001',
  (clock_timestamp() at time zone 'America/Fortaleza')::date - 11,
  (clock_timestamp() at time zone 'America/Fortaleza')::date - 10,
  'INICIAL', '10000000-0000-4000-8000-000000000001');
insert into public.licencas_eventos(registro_id, ator_id, tipo)
values ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'REGISTRO_CRIADO');
