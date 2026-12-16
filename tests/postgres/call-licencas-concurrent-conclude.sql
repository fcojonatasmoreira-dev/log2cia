do $$
begin
  perform public.licencas_operar_v3('concluir_acompanhamento',
    '10000000-0000-4000-8000-000000000001',
    jsonb_build_object('registro_id', '30000000-0000-4000-8000-000000000001', 'modo_acesso', 'administrativo'));
  raise notice 'LIC_TEST=SUCCESS';
exception when sqlstate '40001' then
  raise notice 'LIC_TEST=CONFLICT';
end;
$$;

