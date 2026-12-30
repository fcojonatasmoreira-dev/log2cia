do $$
declare
  v_first uuid;
  v_second uuid;
  v_vinculo uuid;
  v_blocked boolean;
begin
  insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas)
  values
    ('21000000-0000-4000-8000-000000000001',date '2061-01-10',time '06:00',time '12:00',1),
    ('21000000-0000-4000-8000-000000000002',date '2061-01-10',time '17:00',time '23:00',1),
    ('21000000-0000-4000-8000-000000000003',date '2062-01-10',time '06:00',time '12:00',1),
    ('21000000-0000-4000-8000-000000000004',date '2063-01-10',time '06:00',time '12:00',1),
    ('21000000-0000-4000-8000-000000000005',date '2062-01-10',time '17:00',time '23:00',1),
    ('21000000-0000-4000-8000-000000000006',date '2065-01-10',time '06:00',time '12:00',1),
    ('21000000-0000-4000-8000-000000000007',date '2065-01-10',time '17:00',time '23:00',1);

  -- Multiple availabilities per date remain valid and do not consume a selection.
  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values ('10000000-0000-4000-8000-000000000001',date '2061-01-10','OUTRO',time '06:00',time '12:00')
  returning id into v_first;
  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values ('10000000-0000-4000-8000-000000000001',date '2061-01-10','OUTRO',time '17:00',time '23:00')
  returning id into v_second;
  if (select count(*) from public.drso_disponibilidades
      where policial_id='10000000-0000-4000-8000-000000000001' and data_servico=date '2061-01-10')<>2 then
    raise exception 'DRSO_SINGLE_DAY_ASSERT|multiple_availability_blocked';
  end if;

  perform public.selecionar_drso_disponibilidade_v1(v_first,'21000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002');
  v_blocked:=false;
  begin
    perform public.selecionar_drso_disponibilidade_v1(v_second,'21000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002');
  exception when sqlstate 'P0001' then
    if sqlerrm='CONFLITO_DRSO_NO_DIA' then v_blocked:=true; else raise; end if;
  end;
  if not v_blocked then raise exception 'DRSO_SINGLE_DAY_ASSERT|different_hours_selection_bypassed'; end if;

  -- Closing and reopening preserve the selected link and keep the day occupied.
  perform public.publicar_drso_escala_v1('21000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002');
  perform public.reabrir_drso_escala_v1('21000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002');
  if (select status from public.drso_voluntarios where escala_id='21000000-0000-4000-8000-000000000001' and policial_id='10000000-0000-4000-8000-000000000001')<>'selecionado' then
    raise exception 'DRSO_SINGLE_DAY_ASSERT|reopen_removed_active_link';
  end if;
  v_blocked:=false;
  begin
    perform public.selecionar_drso_disponibilidade_v1(v_second,'21000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002');
  exception when sqlstate 'P0001' then
    if sqlerrm='CONFLITO_DRSO_NO_DIA' then v_blocked:=true; else raise; end if;
  end;
  if not v_blocked then raise exception 'DRSO_SINGLE_DAY_ASSERT|reopened_selection_did_not_keep_day'; end if;
  v_blocked:=false;
  begin
    insert into public.drso_voluntarios(escala_id,policial_id,status,origem)
    values('21000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','voluntario','voluntariado');
  exception when unique_violation then v_blocked:=true;
  end;
  if not v_blocked or (select count(*) from public.drso_voluntarios
      where escala_id='21000000-0000-4000-8000-000000000001'
        and policial_id='10000000-0000-4000-8000-000000000001')<>1 then
    raise exception 'DRSO_SINGLE_DAY_ASSERT|same_scale_duplicate_not_blocked';
  end if;

  select id into v_vinculo from public.drso_voluntarios
  where escala_id='21000000-0000-4000-8000-000000000001' and policial_id='10000000-0000-4000-8000-000000000001';
  perform public.selecionar_vinculo_drso_v1('21000000-0000-4000-8000-000000000001',v_vinculo,false,'10000000-0000-4000-8000-000000000002');
  perform public.selecionar_drso_disponibilidade_v1(v_second,'21000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002');

  -- Legacy volunteer and manual direct inclusion share the same daily guard.
  insert into public.drso_voluntarios(escala_id,policial_id,status,origem)
  values('21000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','voluntario','voluntariado')
  returning id into v_vinculo;
  perform public.selecionar_vinculo_drso_v1('21000000-0000-4000-8000-000000000003',v_vinculo,true,'10000000-0000-4000-8000-000000000001');
  v_blocked:=false;
  begin
    perform public.incluir_drso_diretamente_v1('21000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000002',false,'Motorista','10000000-0000-4000-8000-000000000001');
  exception when sqlstate 'P0001' then
    if sqlerrm='CONFLITO_DRSO_NO_DIA' then v_blocked:=true; else raise; end if;
  end;
  if not v_blocked then raise exception 'DRSO_SINGLE_DAY_ASSERT|manual_internal_bypassed'; end if;

  insert into public.drso_policiais_externos(id,ativo,tipo)
  values('11000000-0000-4000-8000-000000000001',true,'policial');
  perform public.incluir_drso_diretamente_v1('21000000-0000-4000-8000-000000000006','11000000-0000-4000-8000-000000000001',true,'Patrulheiro','10000000-0000-4000-8000-000000000001');
  insert into public.drso_voluntarios(escala_id,policial_externo_id,status,origem)
  values('21000000-0000-4000-8000-000000000007','11000000-0000-4000-8000-000000000001','voluntario','voluntariado')
  returning id into v_vinculo;
  v_blocked:=false;
  begin
    perform public.selecionar_vinculo_drso_v1('21000000-0000-4000-8000-000000000007',v_vinculo,true,'10000000-0000-4000-8000-000000000001');
  exception when sqlstate 'P0001' then
    if sqlerrm='CONFLITO_DRSO_NO_DIA' then v_blocked:=true; else raise; end if;
  end;
  if not v_blocked then raise exception 'DRSO_SINGLE_DAY_ASSERT|external_volunteer_bypassed'; end if;

  -- A scale date edit cannot move an active selection onto another active day.
  insert into public.drso_voluntarios(escala_id,policial_id,status,origem)
  values('21000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','selecionado','direto')
  returning id into v_vinculo;
  v_blocked:=false;
  begin
    update public.drso_escalas set data_servico=date '2061-01-10'
    where id='21000000-0000-4000-8000-000000000004';
  exception when sqlstate 'P0001' then
    if sqlerrm='CONFLITO_DRSO_NO_DIA' then v_blocked:=true; else raise; end if;
  end;
  if not v_blocked then raise exception 'DRSO_SINGLE_DAY_ASSERT|scale_date_edit_bypassed'; end if;

  update public.drso_escalas set data_servico=date '2068-01-10'
  where id='21000000-0000-4000-8000-000000000004';
  if (select data_servico from public.drso_selecoes_diarias where vinculo_id=v_vinculo)<>date '2068-01-10' then
    raise exception 'DRSO_SINGLE_DAY_ASSERT|nonconflicting_date_edit_claim_not_synchronized';
  end if;
end;
$$;

select 'DRSO_SINGLE_SELECTION_DAY|status=PASS|availabilities=multiple|hours=different|close_reopen=preserved|withdraw=allows_reselection|manual=blocked|date_edit=blocked';
