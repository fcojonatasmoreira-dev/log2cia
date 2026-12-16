do $$
begin
  if (select count(*) from public.licencas_eventos
      where registro_id = '30000000-0000-4000-8000-000000000001' and tipo = 'ESTADO_ALTERADO') <> 1
    or (select estado from public.licencas_registros where id = '30000000-0000-4000-8000-000000000001') <> 'CONCLUIDO' then
    raise exception 'Corrida de conclusão produziu estado/auditoria incorretos.';
  end if;
  if (select count(*) from public.licencas_eventos
      where registro_id = '30000000-0000-4000-8000-000000000002' and tipo = 'ESTADO_ALTERADO') <> 1
    or (select estado from public.licencas_registros where id = '30000000-0000-4000-8000-000000000002') <> 'EM_ACOMPANHAMENTO' then
    raise exception 'Corrida de reabertura produziu estado/auditoria incorretos.';
  end if;
end;
$$;

