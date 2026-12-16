-- Dados descartáveis e trigger de atraso usados apenas para forçar overlap.
insert into public.licencas_registros
  (id, policial_id, data_emissao, data_inicio, dias_prescritos, origem,
   entrega_fisica_status, recebido_por, recebido_em, criado_por)
values
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004',
   current_date - 12, current_date - 11, 2, 'PRESENCIAL_P1', 'RECEBIDA',
   '10000000-0000-4000-8000-000000000001', clock_timestamp(), '10000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000004',
   current_date - 12, current_date - 11, 2, 'PRESENCIAL_P1', 'RECEBIDA',
   '10000000-0000-4000-8000-000000000001', clock_timestamp(), '10000000-0000-4000-8000-000000000001');
insert into public.licencas_periodos(registro_id, data_inicio, data_fim, origem, criado_por)
values
  ('30000000-0000-4000-8000-000000000001', current_date - 11, current_date - 10, 'INICIAL', '10000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000002', current_date - 11, current_date - 10, 'INICIAL', '10000000-0000-4000-8000-000000000001');
update public.licencas_registros set estado = 'CONCLUIDO'
where id = '30000000-0000-4000-8000-000000000002';

create function public.licencas_test_delay_update()
returns trigger language plpgsql as $$
begin
  if old.id in ('30000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000002'::uuid) then
    perform pg_sleep(2);
  end if;
  return new;
end;
$$;
create trigger licencas_test_delay_update before update on public.licencas_registros
for each row execute function public.licencas_test_delay_update();

