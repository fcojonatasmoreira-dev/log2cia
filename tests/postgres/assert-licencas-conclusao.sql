-- Testes de integração SQL com dados sintéticos, executados somente no banco descartável.
\set ON_ERROR_STOP on

do $$
declare
  p1 constant uuid := '10000000-0000-4000-8000-000000000001';
  master_id constant uuid := '10000000-0000-4000-8000-000000000002';
  escalante constant uuid := '10000000-0000-4000-8000-000000000003';
  policial constant uuid := '10000000-0000-4000-8000-000000000004';
  outro_policial constant uuid := '10000000-0000-4000-8000-000000000005';
  r_futuro uuid;
  r_p1_pending uuid;
  r_elegivel uuid;
  r_master uuid;
  r_comparecimento uuid;
  r_comparecimento_dois_horarios uuid;
  r_lts uuid;
  r_periodo_estendido uuid;
  r_comparecimento_futuro uuid;
  r_fallback uuid;
  r_lts_cadeia uuid;
  r_master_pending uuid;
  r_anexo uuid;
  r_pericia uuid;
  v_entrega text;
  v_recebido_em timestamptz;
  v_eventos_recebimento integer;
  v_master_created boolean;
  antes_eventos integer;
  depois_eventos integer;
  v_estado text;
  agora_fortaleza date := (clock_timestamp() at time zone 'America/Fortaleza')::date;
  resposta jsonb;
begin
  if current_user <> 'postgres' then raise exception 'Execute as assertions como postgres local.'; end if;

  -- Registro sintético foi inserido após a migration 12/03 e antes de 12/08.
  if not exists (select 1 from public.licencas_registros where id = '20000000-0000-4000-8000-000000000001'
      and tipo_documental = 'LICENCA_ATESTADO' and data_fim = agora_fortaleza - 10
      and categoria = 'ATESTADO' and estado = 'EM_ACOMPANHAMENTO') then
    raise exception 'Registro criado antes da migration não preservou os campos esperados.';
  end if;

  resposta := public.licencas_operar_v2('criar', p1, jsonb_build_object(
    'policial_id', policial, 'data_emissao', agora_fortaleza - 10,
    'data_inicio', agora_fortaleza + 2, 'dias_prescritos', 2,
    'origem', 'PRESENCIAL_P1', 'modo_acesso', 'administrativo',
    'medico_nome', 'Fixture médica', 'crm_uf', '12345/CE'));
  r_futuro := (resposta->>'id')::uuid;
  select entrega_fisica_status into v_entrega from public.licencas_registros where id = r_futuro;
  select count(*) into v_eventos_recebimento from public.licencas_eventos
    where registro_id = r_futuro and tipo = 'ENTREGA_FISICA_RECEBIDA';
  insert into public.licencas_test_results(check_name, outcome, observed)
  values ('p1_presencial_create_delivery_pending',
    case when v_entrega = 'PENDENTE' and v_eventos_recebimento = 0 then 'PASS' else 'FAIL' end,
    v_entrega || ';eventos_recebimento=' || v_eventos_recebimento::text);
  -- Não usar a resposta JSON da v1 para este gate: ela não contém o status.
  perform public.licencas_operar_v3('receber', p1, jsonb_build_object('registro_id', r_futuro, 'modo_acesso', 'administrativo'));
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_futuro, 'modo_acesso', 'administrativo'));
    raise exception 'Período futuro foi concluído.';
  exception when sqlstate '55000' then null;
  end;
  update public.licencas_registros set data_inicio = agora_fortaleza - 1 where id = r_futuro;
  update public.licencas_periodos set data_inicio = agora_fortaleza - 1, data_fim = agora_fortaleza
    where registro_id = r_futuro;
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_futuro, 'modo_acesso', 'administrativo'));
    raise exception 'Período que termina hoje foi concluído.';
  exception when sqlstate '55000' then null;
  end;

  -- Fluxo com entrega realmente pendente: digital do titular, recebimento
  -- explícito pelo P1, retry idempotente e notificações do evento.
  resposta := public.licencas_operar_v2('criar', policial, jsonb_build_object(
    'policial_id', policial, 'data_emissao', agora_fortaleza - 12,
    'data_inicio', agora_fortaleza - 11, 'dias_prescritos', 2,
    'origem', 'DIGITAL_POLICIAL', 'modo_acesso', 'policial',
    'medico_nome', 'Fixture médica', 'crm_uf', '12345/CE'));
  r_p1_pending := (resposta->>'id')::uuid;
  if (select entrega_fisica_status from public.licencas_registros where id = r_p1_pending) <> 'PENDENTE'
    or exists (select 1 from public.licencas_eventos where registro_id = r_p1_pending and tipo = 'ENTREGA_FISICA_RECEBIDA')
    or (select count(*) from public.notificacoes_internas where licenca_registro_id = r_p1_pending and tipo = 'LICENCA_ENTREGA_FISICA_PENDENTE') <> 2 then
    raise exception 'Cadastro digital confirmou entrega automaticamente ou não notificou a pendência.';
  end if;
  begin
    perform public.licencas_operar_v2('receber', policial,
      jsonb_build_object('registro_id', r_p1_pending, 'modo_acesso', 'administrativo'));
    raise exception 'Policial sem perfil administrativo recebeu entrega.';
  exception when sqlstate '42501' then null;
  end;
  perform public.licencas_operar_v3('receber', p1,
    jsonb_build_object('registro_id', r_p1_pending, 'modo_acesso', 'administrativo'));
  select recebido_em into v_recebido_em from public.licencas_registros where id = r_p1_pending;
  resposta := public.licencas_operar_v2('receber', p1,
    jsonb_build_object('registro_id', r_p1_pending, 'modo_acesso', 'administrativo'));
  if resposta->>'ja_confirmada' is distinct from 'true'
    or (select count(*) from public.licencas_eventos where registro_id = r_p1_pending and tipo = 'ENTREGA_FISICA_RECEBIDA') <> 1
    or (select count(*) from public.notificacoes_internas where licenca_registro_id = r_p1_pending and tipo = 'LICENCA_ENTREGA_FISICA_RECEBIDA') <> 2 then
    raise exception 'Recebimento P1 repetido não foi idempotente/auditado/notificado.';
  end if;
  if (select recebido_por from public.licencas_registros where id = r_p1_pending) <> p1
    or v_recebido_em is null
    or (select recebido_em from public.licencas_registros where id = r_p1_pending) is distinct from v_recebido_em then
    raise exception 'Retry alterou a auditoria do recebimento P1.';
  end if;

  resposta := public.licencas_operar_v2('criar', policial, jsonb_build_object(
    'policial_id', policial, 'data_emissao', agora_fortaleza - 12,
    'data_inicio', agora_fortaleza - 11, 'dias_prescritos', 2,
    'origem', 'DIGITAL_POLICIAL', 'modo_acesso', 'policial',
    'medico_nome', 'Fixture médica', 'crm_uf', '12345/CE'));
  r_elegivel := (resposta->>'id')::uuid;
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
    raise exception 'Conclusão sem entrega física foi aceita.';
  exception when sqlstate '55000' then null;
  end;
  perform public.licencas_operar_v3('receber', p1, jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', policial,
      jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
    raise exception 'Policial concluiu registro administrativamente.';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', escalante,
      jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
    raise exception 'P1 escalante concluiu registro.';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'policial'));
    raise exception 'P1 fora do modo administrativo concluiu registro.';
  exception when sqlstate '42501' then null;
  end;

  -- Anexo pendente bloqueia conclusão.
  insert into public.licencas_anexos(registro_id, objeto_path, nome_original, mime_type, tamanho_bytes, criado_por)
  values (r_elegivel, 'fixture/' || gen_random_uuid(), 'fixture.pdf', 'application/pdf', 32, policial)
  returning id into r_anexo;
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
    raise exception 'Anexo pendente não bloqueou conclusão.';
  exception when sqlstate '55000' then null;
  end;
  update public.licencas_anexos set estado = 'VALIDADO', validado_em = clock_timestamp() where id = r_anexo;

  -- Cadastro administrativo pelo Master passa pela criação direta da v2;
  -- o recebimento posterior deve delegar à v1 ampliada pela migration extra.
  resposta := public.licencas_operar_v2('criar', master_id, jsonb_build_object(
    'policial_id', policial, 'data_emissao', agora_fortaleza - 12,
    'data_inicio', agora_fortaleza - 11, 'dias_prescritos', 2,
    'origem', 'PRESENCIAL_P1', 'modo_acesso', 'administrativo',
    'medico_nome', 'Fixture médica', 'crm_uf', '12345/CE'));
  r_master := (resposta->>'id')::uuid;
  select criado_por = master_id, entrega_fisica_status
    into v_master_created, v_entrega from public.licencas_registros where id = r_master;
  select count(*) into v_eventos_recebimento from public.licencas_eventos
    where registro_id = r_master and tipo = 'ENTREGA_FISICA_RECEBIDA';
  insert into public.licencas_test_results(check_name, outcome, observed)
  values ('master_admin_create',
    case when v_master_created and v_entrega = 'PENDENTE' and v_eventos_recebimento = 0 then 'PASS' else 'FAIL' end,
    'created_by_master=' || v_master_created::text || ';delivery=' || v_entrega || ';receipt_events=' || v_eventos_recebimento::text);
  if v_entrega = 'PENDENTE' then
    perform public.licencas_operar_v3('receber', master_id,
      jsonb_build_object('registro_id', r_master, 'modo_acesso', 'administrativo'));
  end if;
  if (select count(*) from public.notificacoes_internas where licenca_registro_id = r_master and tipo = 'LICENCA_REGISTRO_CRIADO') <> 1
    or (select count(*) from public.notificacoes_internas where licenca_registro_id = r_master and tipo = 'LICENCA_ENTREGA_FISICA_PENDENTE') <> 2
    or (select count(*) from public.notificacoes_internas where licenca_registro_id = r_master and tipo = 'LICENCA_ENTREGA_FISICA_RECEBIDA') <> 2 then
    raise exception 'Cadastro Master não produziu notificações de registro/entrega.';
  end if;
  perform public.licencas_operar_v2('periodo', master_id, jsonb_build_object(
    'registro_id', r_master, 'data_inicio', agora_fortaleza - 11,
    'data_fim', agora_fortaleza - 10, 'origem', 'RETIFICACAO', 'modo_acesso', 'administrativo'));
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', master_id,
      jsonb_build_object('registro_id', r_master, 'modo_acesso', 'policial'));
    raise exception 'Master concluiu fora do modo administrativo.';
  exception when sqlstate '42501' then null;
  end;
  perform public.licencas_operar_v3('concluir_acompanhamento', master_id,
    jsonb_build_object('registro_id', r_master, 'modo_acesso', 'administrativo', 'observacao_administrativa', 'encerramento local'));
  if (select estado from public.licencas_registros where id = r_master) <> 'CONCLUIDO' then raise exception 'Master não concluiu.'; end if;

  -- Master recebe uma solicitação digital pendente via v2→v1 e o retry não
  -- cria novo evento nem altera o responsável/data do recebimento.
  resposta := public.licencas_operar_v2('criar', policial, jsonb_build_object(
    'policial_id', policial, 'data_emissao', agora_fortaleza - 12,
    'data_inicio', agora_fortaleza - 11, 'dias_prescritos', 2,
    'origem', 'DIGITAL_POLICIAL', 'modo_acesso', 'policial',
    'medico_nome', 'Fixture médica', 'crm_uf', '12345/CE'));
  r_master_pending := (resposta->>'id')::uuid;
  begin
    perform public.licencas_operar_v2('receber', master_id,
      jsonb_build_object('registro_id', r_master_pending, 'modo_acesso', 'policial'));
    raise exception 'Master recebeu fora do modo administrativo.';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.licencas_operar_v2('receber', escalante,
      jsonb_build_object('registro_id', r_master_pending, 'modo_acesso', 'administrativo'));
    raise exception 'P1 escalante recebeu entrega física.';
  exception when sqlstate '42501' then null;
  end;
  perform public.licencas_operar_v3('receber', master_id,
    jsonb_build_object('registro_id', r_master_pending, 'modo_acesso', 'administrativo'));
  select recebido_em into v_recebido_em from public.licencas_registros where id = r_master_pending;
  resposta := public.licencas_operar_v2('receber', master_id,
    jsonb_build_object('registro_id', r_master_pending, 'modo_acesso', 'administrativo'));
  if resposta->>'ja_confirmada' is distinct from 'true'
    or (select recebido_por from public.licencas_registros where id = r_master_pending) <> master_id
    or v_recebido_em is null
    or (select recebido_em from public.licencas_registros where id = r_master_pending) is distinct from v_recebido_em
    or (select count(*) from public.licencas_eventos where registro_id = r_master_pending and tipo = 'ENTREGA_FISICA_RECEBIDA') <> 1
    or (select count(*) from public.notificacoes_internas where licenca_registro_id = r_master_pending and tipo = 'LICENCA_ENTREGA_FISICA_PENDENTE') <> 2
    or (select count(*) from public.notificacoes_internas where licenca_registro_id = r_master_pending and tipo = 'LICENCA_ENTREGA_FISICA_RECEBIDA') <> 2 then
    raise exception 'Recebimento Master v2→v1 repetido não foi idempotente/auditado/notificado.';
  end if;

  -- P1 conclui elegível; auditoria deve ser atômica e conter a transição.
  perform public.licencas_operar_v3('concluir_acompanhamento', p1,
    jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
  if (select estado from public.licencas_registros where id = r_elegivel) <> 'CONCLUIDO' then raise exception 'P1 não concluiu.'; end if;
  select count(*) into antes_eventos from public.licencas_eventos where registro_id = r_elegivel and tipo = 'ESTADO_ALTERADO';
  if antes_eventos <> 1 then raise exception 'Auditoria de conclusão ausente ou duplicada.'; end if;
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
    raise exception 'Conclusão duplicada foi aceita.';
  exception when sqlstate '40001' then null;
  end;
  begin
    perform public.licencas_operar_v3('reabrir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo', 'justificativa', '   '));
    raise exception 'Reabertura sem justificativa foi aceita.';
  exception when sqlstate '22023' then null;
  end;
  perform public.licencas_operar_v3('reabrir_acompanhamento', p1,
    jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo', 'justificativa', 'Revisão administrativa local'));
  select count(*) into depois_eventos from public.licencas_eventos where registro_id = r_elegivel and tipo = 'ESTADO_ALTERADO';
  if depois_eventos <> 2 or (select estado from public.licencas_registros where id = r_elegivel) <> 'EM_ACOMPANHAMENTO' then
    raise exception 'Reabertura não preservou histórico ou estado.';
  end if;
  if (select entrega_fisica_status from public.licencas_registros where id = r_elegivel) <> 'RECEBIDA'
    or not exists (select 1 from public.licencas_anexos where registro_id = r_elegivel and estado = 'VALIDADO')
    or not exists (select 1 from public.licencas_periodos where registro_id = r_elegivel) then
    raise exception 'Reabertura alterou entrega, anexo ou período preexistente.';
  end if;
  perform public.licencas_operar_v3('concluir_acompanhamento', p1,
    jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
  begin
    perform public.licencas_operar_v3('receber', p1,
      jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
    raise exception 'Operação de recebimento foi aceita após conclusão.';
  exception when sqlstate '55000' then null;
  end;
  begin
    perform public.licencas_operar_v3('periodo', p1,
      jsonb_build_object('registro_id', r_elegivel, 'data_inicio', agora_fortaleza - 2,
        'data_fim', agora_fortaleza - 1, 'origem', 'RETIFICACAO', 'modo_acesso', 'administrativo'));
    raise exception 'Alteração de período foi aceita após conclusão.';
  exception when sqlstate '55000' then null;
  end;
  begin
    perform public.licencas_operar_v3('anexo_reservar', p1,
      jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
    raise exception 'Reserva de anexo foi aceita após conclusão.';
  exception when sqlstate '55000' then null;
  end;
  begin
    perform public.licencas_operar_v3('pericia_agendar_v2', p1,
      jsonb_build_object('registro_id', r_elegivel, 'modo_acesso', 'administrativo'));
    raise exception 'Agendamento de perícia foi aceito após conclusão.';
  exception when sqlstate '55000' then null;
  end;

  -- Declaração pontual: um e dois horários; não cria períodos de afastamento.
  resposta := public.licencas_operar_v2('criar', p1, jsonb_build_object(
    'tipo_documental', 'DECLARACAO_COMPARECIMENTO', 'policial_id', policial,
    'data_comparecimento', agora_fortaleza - 1, 'horario_chegada', '09:00',
    'origem', 'PRESENCIAL_P1', 'modo_acesso', 'administrativo'));
  r_comparecimento := (resposta->>'id')::uuid;
  resposta := public.licencas_operar_v2('criar', p1, jsonb_build_object(
    'tipo_documental', 'DECLARACAO_COMPARECIMENTO', 'policial_id', policial,
    'data_comparecimento', agora_fortaleza - 1, 'horario_chegada', '09:00', 'horario_saida', '10:00',
    'origem', 'PRESENCIAL_P1', 'modo_acesso', 'administrativo'));
  r_comparecimento_dois_horarios := (resposta->>'id')::uuid;
  if exists (select 1 from public.licencas_periodos where registro_id in (r_comparecimento, r_comparecimento_dois_horarios)) then
    raise exception 'Declaração pontual criou período de afastamento.';
  end if;
  perform public.licencas_operar_v2('receber', p1, jsonb_build_object('registro_id', r_comparecimento, 'modo_acesso', 'administrativo'));
  perform public.licencas_operar_v3('concluir_acompanhamento', p1,
    jsonb_build_object('registro_id', r_comparecimento, 'modo_acesso', 'administrativo'));
  resposta := public.licencas_operar_v2('criar', p1, jsonb_build_object(
    'tipo_documental', 'DECLARACAO_COMPARECIMENTO', 'policial_id', policial,
    'data_comparecimento', agora_fortaleza + 1, 'horario_saida', '10:00',
    'origem', 'PRESENCIAL_P1', 'modo_acesso', 'administrativo'));
  r_comparecimento_futuro := (resposta->>'id')::uuid;
  perform public.licencas_operar_v2('receber', p1, jsonb_build_object('registro_id', r_comparecimento_futuro, 'modo_acesso', 'administrativo'));
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_comparecimento_futuro, 'modo_acesso', 'administrativo'));
    raise exception 'Comparecimento futuro foi concluído.';
  exception when sqlstate '55000' then null;
  end;

  -- Prorrogação mais recente decide o limite temporal.
  resposta := public.licencas_operar_v2('criar', p1, jsonb_build_object(
    'policial_id', policial, 'data_emissao', agora_fortaleza - 12,
    'data_inicio', agora_fortaleza - 11, 'dias_prescritos', 4,
    'origem', 'PRESENCIAL_P1', 'modo_acesso', 'administrativo',
    'medico_nome', 'Fixture médica', 'crm_uf', '12345/CE'));
  r_lts := (resposta->>'id')::uuid;
  perform public.licencas_operar_v2('receber', p1, jsonb_build_object('registro_id', r_lts, 'modo_acesso', 'administrativo'));
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_lts, 'modo_acesso', 'administrativo'));
    raise exception 'LTS sem perícia não bloqueou conclusão.';
  exception when sqlstate '55000' then null;
  end;
  insert into public.licencas_pericias(registro_id, data_hora, local, estado, criado_por)
  values (r_lts, clock_timestamp() + interval '2 days', 'Unidade fictícia', 'AGENDADA', p1) returning id into r_pericia;
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_lts, 'modo_acesso', 'administrativo'));
    raise exception 'LTS com perícia agendada não resolvida foi concluída.';
  exception when sqlstate '55000' then null;
  end;
  foreach v_estado in array array['FALTA', 'CANCELADA', 'REAGENDADA', 'REALIZADA'] loop
    update public.licencas_pericias set estado = v_estado where id = r_pericia;
    if v_estado <> 'REALIZADA' then
      begin
        perform public.licencas_operar_v3('concluir_acompanhamento', p1,
          jsonb_build_object('registro_id', r_lts, 'modo_acesso', 'administrativo'));
        raise exception 'Folha LTS % não resolvida permitiu conclusão.', v_estado;
      exception when sqlstate '55000' then null;
      end;
    end if;
  end loop;
  perform public.licencas_operar_v3('concluir_acompanhamento', p1,
    jsonb_build_object('registro_id', r_lts, 'modo_acesso', 'administrativo'));

  -- Uma cadeia resolvida não encobre outra folha ainda pendente.
  resposta := public.licencas_operar_v2('criar', p1, jsonb_build_object(
    'policial_id', policial, 'data_emissao', agora_fortaleza - 12,
    'data_inicio', agora_fortaleza - 11, 'dias_prescritos', 4,
    'origem', 'PRESENCIAL_P1', 'modo_acesso', 'administrativo',
    'medico_nome', 'Fixture médica', 'crm_uf', '12345/CE'));
  r_lts_cadeia := (resposta->>'id')::uuid;
  perform public.licencas_operar_v2('receber', p1,
    jsonb_build_object('registro_id', r_lts_cadeia, 'modo_acesso', 'administrativo'));
  insert into public.licencas_pericias(registro_id, data_hora, local, estado, criado_por)
  values (r_lts_cadeia, clock_timestamp() - interval '4 days', 'Unidade fictícia', 'FALTA', p1)
  returning id into r_pericia;
  insert into public.licencas_pericias(registro_id, data_hora, local, estado, substitui_pericia_id, criado_por)
  values (r_lts_cadeia, clock_timestamp() - interval '2 days', 'Unidade fictícia', 'REALIZADA', r_pericia, p1);
  insert into public.licencas_pericias(registro_id, data_hora, local, estado, criado_por)
  values (r_lts_cadeia, clock_timestamp() - interval '1 day', 'Unidade fictícia', 'FALTA', p1)
  returning id into r_pericia;
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_lts_cadeia, 'modo_acesso', 'administrativo'));
    raise exception 'Folha pendente em cadeia mista não bloqueou conclusão.';
  exception when sqlstate '55000' then null;
  end;
  insert into public.licencas_pericias(registro_id, data_hora, local, estado, substitui_pericia_id, criado_por)
  values (r_lts_cadeia, clock_timestamp(), 'Unidade fictícia', 'REALIZADA', r_pericia, p1);
  perform public.licencas_operar_v3('concluir_acompanhamento', p1,
    jsonb_build_object('registro_id', r_lts_cadeia, 'modo_acesso', 'administrativo'));

  resposta := public.licencas_operar_v2('criar', p1, jsonb_build_object(
    'policial_id', policial, 'data_emissao', agora_fortaleza - 12,
    'data_inicio', agora_fortaleza - 11, 'dias_prescritos', 2,
    'origem', 'PRESENCIAL_P1', 'modo_acesso', 'administrativo',
    'medico_nome', 'Fixture médica', 'crm_uf', '12345/CE'));
  r_periodo_estendido := (resposta->>'id')::uuid;
  perform public.licencas_operar_v2('receber', p1, jsonb_build_object('registro_id', r_periodo_estendido, 'modo_acesso', 'administrativo'));
  perform public.licencas_operar_v2('periodo', p1, jsonb_build_object(
    'registro_id', r_periodo_estendido, 'data_inicio', agora_fortaleza - 2,
    'data_fim', agora_fortaleza + 3, 'origem', 'PRORROGACAO', 'modo_acesso', 'administrativo'));
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', p1,
      jsonb_build_object('registro_id', r_periodo_estendido, 'modo_acesso', 'administrativo'));
    raise exception 'Prorrogação vigente não bloqueou conclusão.';
  exception when sqlstate '55000' then null;
  end;

  -- Sem período de histórico, o gate usa data_fim gerado do registro.
  resposta := public.licencas_operar_v2('criar', p1, jsonb_build_object(
    'policial_id', policial, 'data_emissao', agora_fortaleza - 12,
    'data_inicio', agora_fortaleza - 11, 'dias_prescritos', 2,
    'origem', 'PRESENCIAL_P1', 'modo_acesso', 'administrativo',
    'medico_nome', 'Fixture médica', 'crm_uf', '12345/CE'));
  r_fallback := (resposta->>'id')::uuid;
  perform public.licencas_operar_v2('receber', p1,
    jsonb_build_object('registro_id', r_fallback, 'modo_acesso', 'administrativo'));
  delete from public.licencas_periodos where registro_id = r_fallback;
  perform public.licencas_operar_v3('concluir_acompanhamento', p1,
    jsonb_build_object('registro_id', r_fallback, 'modo_acesso', 'administrativo'));

  -- Autorização de exclusão lógica e imutabilidade dos eventos comuns.
  begin
    perform public.licencas_operar_v2('excluir', p1, jsonb_build_object('registro_id', r_periodo_estendido,
      'modo_acesso', 'administrativo', 'justificativa', 'justificativa local válida'));
    raise exception 'P1 excluiu registro logicamente.';
  exception when sqlstate '42501' then null;
  end;
  perform public.licencas_operar_v2('excluir', master_id, jsonb_build_object('registro_id', r_periodo_estendido,
    'modo_acesso', 'administrativo', 'justificativa', 'fixture administrativa'));
  if not exists (select 1 from public.licencas_registros where id = r_periodo_estendido and excluido_em is not null)
     or not exists (select 1 from public.licencas_exclusoes where registro_id = r_periodo_estendido) then
    raise exception 'Exclusão lógica ou auditoria Master ausente.';
  end if;
  begin
    perform public.licencas_operar_v3('reabrir_acompanhamento', master_id,
      jsonb_build_object('registro_id', r_periodo_estendido, 'modo_acesso', 'administrativo',
        'justificativa', 'Tentativa em registro excluído'));
    raise exception 'Reabertura de registro excluído foi aceita.';
  exception when sqlstate 'P0002' then null;
  end;
end;
$$;

-- Policy RESTRICTIVE deve negar mesmo diante de policy permissiva preexistente.
insert into storage.objects(bucket_id, name) values ('licencas-medicas', 'fixture-privada');
set role authenticated;
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'licencas-medicas') then
    raise exception 'authenticated consegue ler objeto do bucket médico.';
  end if;
  begin
    insert into storage.objects(bucket_id, name) values ('licencas-medicas', 'fixture-bloqueada');
    raise exception 'authenticated consegue gravar objeto do bucket médico.';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

-- Verificações independentes de ACL, RLS e proteção do histórico.
do $$
begin
  if has_function_privilege('anon', 'public.licencas_operar_v3(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.licencas_operar_v3(text,uuid,jsonb)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.licencas_operar_v3(text,uuid,jsonb)', 'EXECUTE') then
    raise exception 'ACL inesperada para RPC v3.';
  end if;
  if exists (select 1 from (values
      ('public.licencas_registros'::regclass), ('public.licencas_dados_restritos'::regclass),
      ('public.licencas_anexos'::regclass), ('public.licencas_periodos'::regclass),
      ('public.licencas_pericias'::regclass), ('public.licencas_eventos'::regclass),
      ('public.licencas_exclusoes'::regclass)) as t(rel)
      where has_table_privilege('anon', rel, 'SELECT')
        or has_table_privilege('authenticated', rel, 'SELECT')
        or has_table_privilege('service_role', rel, 'INSERT')) then
    raise exception 'ACL inesperada nas tabelas de Licenças.';
  end if;
  if has_function_privilege('anon', 'public.licencas_operar_v1(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.licencas_operar_v1(text,uuid,jsonb)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.licencas_operar_v1(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('anon', 'public.licencas_operar_v2(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.licencas_operar_v2(text,uuid,jsonb)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.licencas_operar_v2(text,uuid,jsonb)', 'EXECUTE') then
    raise exception 'ACL inesperada para RPC v1/v2.';
  end if;
  if has_sequence_privilege('anon', 'public.licencas_eventos_id_seq', 'USAGE')
    or has_sequence_privilege('authenticated', 'public.licencas_eventos_id_seq', 'USAGE')
    or has_sequence_privilege('service_role', 'public.licencas_eventos_id_seq', 'USAGE') then
    raise exception 'Sequence de eventos exposta.';
  end if;
  if not (select rolbypassrls from pg_roles where rolname = 'service_role') then
    raise exception 'service_role da fixture não possui BYPASSRLS.';
  end if;
  if exists (select 1 from (values
      ('public.licencas_registros'::regclass), ('public.licencas_dados_restritos'::regclass),
      ('public.licencas_anexos'::regclass), ('public.licencas_periodos'::regclass),
      ('public.licencas_pericias'::regclass), ('public.licencas_eventos'::regclass),
      ('public.licencas_exclusoes'::regclass)) as t(rel)
      where not (select relrowsecurity from pg_class where oid = t.rel)) then
    raise exception 'RLS ausente em tabela de Licenças.';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'licencas_medicas_sem_acesso_direto' and permissive = 'RESTRICTIVE') then
    raise exception 'Policy restritiva do Storage ausente.';
  end if;
  begin
    update public.licencas_eventos set tipo = tipo where id = (select min(id) from public.licencas_eventos);
    raise exception 'Atualização simulada da auditoria não bloqueou.';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.licencas_eventos where id = (select min(id) from public.licencas_eventos);
    raise exception 'Exclusão simulada da auditoria não bloqueou.';
  exception when insufficient_privilege then null;
  end;
  begin
    execute 'truncate public.licencas_eventos, public.notificacoes_internas';
    raise exception 'TRUNCATE simulado da auditoria não bloqueou.';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- Rollback integral: força falha na inserção do evento e verifica estado sem alteração.
alter table public.licencas_eventos add constraint licencas_test_force_event_failure
  check (tipo <> 'ESTADO_ALTERADO') not valid;
do $$
declare
  v_registro uuid;
  v_before integer;
  v_after integer;
begin
  select id into v_registro from public.licencas_registros
    where estado = 'EM_ACOMPANHAMENTO' and excluido_em is null and tipo_documental = 'LICENCA_ATESTADO'
      and entrega_fisica_status = 'RECEBIDA' and data_fim < (clock_timestamp() at time zone 'America/Fortaleza')::date
    order by criado_em limit 1;
  select count(*) into v_before from public.licencas_eventos where registro_id = v_registro and tipo = 'ESTADO_ALTERADO';
  begin
    perform public.licencas_operar_v3('concluir_acompanhamento', '10000000-0000-4000-8000-000000000001',
      jsonb_build_object('registro_id', v_registro, 'modo_acesso', 'administrativo'));
    raise exception 'Falha forçada de auditoria não ocorreu.';
  exception when check_violation then null;
  end;
  select count(*) into v_after from public.licencas_eventos where registro_id = v_registro and tipo = 'ESTADO_ALTERADO';
  if (select estado from public.licencas_registros where id = v_registro) <> 'EM_ACOMPANHAMENTO' or v_before <> v_after then
    raise exception 'Rollback da operação deixou estado ou auditoria parcial.';
  end if;
end;
$$;
alter table public.licencas_eventos drop constraint licencas_test_force_event_failure;

-- Executa a superfície pública com a role técnica prevista pelo gateway.
insert into public.licencas_registros
  (id, policial_id, data_emissao, data_inicio, dias_prescritos, origem,
   entrega_fisica_status, recebido_por, recebido_em, criado_por)
values ('40000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000004', current_date - 12, current_date - 11, 2,
  'PRESENCIAL_P1', 'RECEBIDA', '10000000-0000-4000-8000-000000000001', clock_timestamp(),
  '10000000-0000-4000-8000-000000000001');
insert into public.licencas_periodos(registro_id, data_inicio, data_fim, origem, criado_por)
values ('40000000-0000-4000-8000-000000000001', current_date - 11, current_date - 10,
  'INICIAL', '10000000-0000-4000-8000-000000000001');
set role service_role;
select public.licencas_operar_v3('concluir_acompanhamento', '10000000-0000-4000-8000-000000000001',
  jsonb_build_object('registro_id', '40000000-0000-4000-8000-000000000001', 'modo_acesso', 'administrativo'));
reset role;
do $$
begin
  if (select estado from public.licencas_registros where id = '40000000-0000-4000-8000-000000000001') <> 'CONCLUIDO'
    or (select count(*) from public.licencas_eventos where registro_id = '40000000-0000-4000-8000-000000000001' and tipo = 'ESTADO_ALTERADO') <> 1 then
    raise exception 'Chamada com service_role não persistiu conclusão e auditoria.';
  end if;
end;
$$;

