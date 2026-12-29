do $$
declare
  p1 uuid := '10000000-0000-4000-8000-000000000001';
  r_atestado uuid;
  r_lts uuid;
  resultado jsonb;
  v_crm text;
  v_estado text;
  v_data_fim date;
  v_retorno date;
  v_recebido_por uuid;
  v_recebido_em timestamptz;
  v_eventos integer;
begin
  resultado := public.licencas_operar_v2('criar', p1, jsonb_build_object(
    'modo_acesso', 'administrativo', 'origem', 'PRESENCIAL_P1',
    'policial_id', p1, 'data_emissao', '2026-12-01', 'data_inicio', '2026-12-02',
    'dias_prescritos', 1, 'medico_nome', 'Médica fixture', 'crm_uf', 'aB123 / ce'
  ));
  r_atestado := (resultado->>'id')::uuid;
  select crm_uf into v_crm from public.licencas_dados_restritos where registro_id = r_atestado;
  if v_crm <> 'AB123/CE' then raise exception 'CRM não foi normalizado/armazenado: %', v_crm; end if;

  resultado := public.licencas_operar_v5('editar_registro', p1, jsonb_build_object(
    'modo_acesso', 'administrativo', 'registro_id', r_atestado,
    'data_emissao', '2026-12-01', 'data_inicio', '2026-12-02',
    'data_fim', '2026-12-02', 'retorno_previsto', '2026-12-03',
    'observacao_administrativa', '', 'crm_uf', 'cd456/ce'
  ));
  select crm_uf into v_crm from public.licencas_dados_restritos where registro_id = r_atestado;
  if v_crm <> 'CD456/CE' then raise exception 'Edição de CRM não persistiu/normalizou: %', v_crm; end if;

  select r.data_fim, r.retorno_previsto into v_data_fim, v_retorno
  from public.licencas_registros r where r.id = r_atestado;
  perform public.licencas_operar_v5('receber', p1, jsonb_build_object(
    'modo_acesso', 'administrativo', 'registro_id', r_atestado
  ));
  select r.estado, r.recebido_por, r.recebido_em into v_estado, v_recebido_por, v_recebido_em
  from public.licencas_registros r where r.id = r_atestado;
  if v_estado <> 'CONCLUIDO' or v_recebido_por <> p1 or v_recebido_em is null then
    raise exception 'Recebimento não concluiu e preservou ator/data: %, %, %', v_estado, v_recebido_por, v_recebido_em;
  end if;
  if (select r.data_fim from public.licencas_registros r where r.id = r_atestado) <> v_data_fim
    or (select r.retorno_previsto from public.licencas_registros r where r.id = r_atestado) <> v_retorno then
    raise exception 'Conclusão alterou o período do afastamento.';
  end if;
  if exists (select 1 from public.licencas_pericias where registro_id = r_atestado) then
    raise exception 'Atestado recebeu perícia indevida.';
  end if;
  select count(*) into v_eventos from public.licencas_eventos
  where registro_id = r_atestado and dados->>'acao' = 'CONCLUSAO_AUTOMATICA_RECEBIMENTO_FISICO';
  if v_eventos <> 1 then raise exception 'Conclusão automática não gerou exatamente um evento: %', v_eventos; end if;

  perform public.licencas_operar_v5('receber', p1, jsonb_build_object(
    'modo_acesso', 'administrativo', 'registro_id', r_atestado
  ));
  select count(*) into v_eventos from public.licencas_eventos
  where registro_id = r_atestado and dados->>'acao' = 'CONCLUSAO_AUTOMATICA_RECEBIMENTO_FISICO';
  if v_eventos <> 1 then raise exception 'Repetição duplicou evento de conclusão: %', v_eventos; end if;

  resultado := public.licencas_operar_v2('criar', p1, jsonb_build_object(
    'modo_acesso', 'administrativo', 'origem', 'PRESENCIAL_P1',
    'policial_id', p1, 'data_emissao', '2026-12-01', 'data_inicio', '2026-12-02',
    'dias_prescritos', 4, 'medico_nome', 'Médica fixture', 'crm_uf', '7x9/ce'
  ));
  r_lts := (resultado->>'id')::uuid;
  perform public.licencas_operar_v5('receber', p1, jsonb_build_object(
    'modo_acesso', 'administrativo', 'registro_id', r_lts
  ));
  select r.estado into v_estado from public.licencas_registros r where r.id = r_lts;
  if v_estado <> 'EM_ACOMPANHAMENTO' then raise exception 'Recebimento concluiu LTS: %', v_estado; end if;
end;
$$;
