do $$
declare v_pre uuid; v_alternativa uuid; v_vinculo uuid; v_status text; v_prazo_bloqueou boolean;
begin
  if public.prazo_voluntariedade_drso_v1(date '2049-01-04') <> timestamp '2049-01-01 10:00:00' then raise exception 'ASSERT_DEADLINE_MONDAY'; end if;
  if public.prazo_voluntariedade_drso_v1(date '2049-01-03') <> timestamp '2049-01-01 10:00:00' then raise exception 'ASSERT_DEADLINE_SUNDAY'; end if;
  if public.voluntariedade_drso_bloqueada_v1(date '2049-01-05',timestamp '2049-01-04 09:59:59') then raise exception 'ASSERT_BEFORE_DEADLINE_BLOCKED'; end if;
  if not public.voluntariedade_drso_bloqueada_v1(date '2049-01-05',timestamp '2049-01-04 10:00:00') then raise exception 'ASSERT_AT_DEADLINE_ALLOWED'; end if;

  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values('10000000-0000-4000-8000-000000000001',date '2000-01-01','10_16',time '10:00',time '16:00') returning id into v_pre;
  v_prazo_bloqueou := false;
  begin
    perform public.cancelar_drso_disponibilidades_v1('10000000-0000-4000-8000-000000000001',null,v_pre,null,false);
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'PRAZO_VOLUNTARIADO_ENCERRADO' then raise; end if;
    v_prazo_bloqueou := true;
  end;
  if not v_prazo_bloqueou then raise exception 'ASSERT_DATABASE_INDIVIDUAL_CANCEL_AFTER_DEADLINE_ACCEPTED'; end if;
  if (select situacao from public.drso_disponibilidades where id=v_pre)<>'DISPONIVEL' then raise exception 'ASSERT_DATABASE_INDIVIDUAL_CANCEL_AFTER_DEADLINE_CHANGED'; end if;

  insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas)
  values('20000000-0000-4000-8000-000000000020',date '2048-01-01',time '10:00',time '12:00',1);
  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values('10000000-0000-4000-8000-000000000001',date '2048-01-01','10_16',time '10:00',time '16:00') returning id into v_pre;
  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values('10000000-0000-4000-8000-000000000001',date '2048-01-01','OUTRO',time '09:00',time '13:00') returning id into v_alternativa;
  perform public.selecionar_drso_disponibilidade_v1(v_pre,'20000000-0000-4000-8000-000000000020','10000000-0000-4000-8000-000000000002');
  perform public.cancelar_drso_disponibilidades_v1('10000000-0000-4000-8000-000000000001',null,v_pre,null,false);
  if (select situacao from public.drso_disponibilidades where id=v_pre)<>'CANCELADA' then raise exception 'ASSERT_INDIVIDUAL_CANCEL_STATUS'; end if;
  if (select situacao from public.drso_disponibilidades where id=v_alternativa)<>'SELECIONADA' then raise exception 'ASSERT_COMPATIBLE_AVAILABILITY_NOT_REUSED'; end if;
  select id into v_vinculo from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000020' and status='selecionado';
  if (select disponibilidade_id from public.drso_voluntarios where id=v_vinculo)<>v_alternativa then raise exception 'ASSERT_PRESELECTION_NOT_RELINKED'; end if;
  perform public.cancelar_drso_disponibilidades_v1('10000000-0000-4000-8000-000000000001',null,v_alternativa,null,false);
  if (select status from public.drso_voluntarios where id=v_vinculo)<>'retirado' then raise exception 'ASSERT_PRESELECTION_NOT_REMOVED'; end if;
  if (select status from public.drso_escalas where id='20000000-0000-4000-8000-000000000020')<>'aberta' then raise exception 'ASSERT_OPEN_SCALE_CHANGED'; end if;

  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values('10000000-0000-4000-8000-000000000002',date '2048-01-02','10_16',time '10:00',time '16:00'),
        ('10000000-0000-4000-8000-000000000002',date '2048-01-02','OUTRO',time '18:00',time '21:00');
  select id into v_pre from public.drso_disponibilidades where policial_id='10000000-0000-4000-8000-000000000002' and data_servico=date '2048-01-02' and tipo_horario='10_16';
  select id into v_alternativa from public.drso_disponibilidades where policial_id='10000000-0000-4000-8000-000000000002' and data_servico=date '2048-01-02' and tipo_horario='OUTRO';
  perform public.cancelar_drso_disponibilidades_v1('10000000-0000-4000-8000-000000000002',null,v_pre,null,false);
  if (select situacao from public.drso_disponibilidades where id=v_alternativa)<>'DISPONIVEL' then raise exception 'ASSERT_INDIVIDUAL_CHANGED_OTHER_HOUR'; end if;

  insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas)
  values('20000000-0000-4000-8000-000000000021',date '2049-01-05',time '10:00',time '12:00',1);
  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values('10000000-0000-4000-8000-000000000002',date '2049-01-05','10_16',time '10:00',time '16:00'),
        ('10000000-0000-4000-8000-000000000002',date '2049-01-05','OUTRO',time '09:00',time '13:00');
  select id into v_pre from public.drso_disponibilidades where policial_id='10000000-0000-4000-8000-000000000002' and data_servico=date '2049-01-05' and tipo_horario='10_16';
  perform public.selecionar_drso_disponibilidade_v1(v_pre,'20000000-0000-4000-8000-000000000021','10000000-0000-4000-8000-000000000001');
  perform public.cancelar_drso_disponibilidades_v1('10000000-0000-4000-8000-000000000002',null,null,date '2049-01-05',true);
  if (select count(*) from public.drso_disponibilidades where policial_id='10000000-0000-4000-8000-000000000002' and data_servico=date '2049-01-05' and situacao='CANCELADA')<>2 then raise exception 'ASSERT_GROUP_CANCEL_COUNT'; end if;
  if exists(select 1 from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000021' and status='selecionado') then raise exception 'ASSERT_GROUP_PRESELECTION_REMAINS'; end if;

  insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas)
  values('20000000-0000-4000-8000-000000000022',date '2050-01-05',time '10:00',time '12:00',1);
  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values('10000000-0000-4000-8000-000000000001',date '2050-01-05','10_16',time '10:00',time '16:00') returning id into v_pre;
  perform public.selecionar_drso_disponibilidade_v1(v_pre,'20000000-0000-4000-8000-000000000022','10000000-0000-4000-8000-000000000002');
  perform public.publicar_drso_escala_v1('20000000-0000-4000-8000-000000000022','10000000-0000-4000-8000-000000000002');
  begin
    perform public.cancelar_drso_disponibilidades_v1('10000000-0000-4000-8000-000000000001',null,v_pre,null,false);
    raise exception 'ASSERT_CLOSED_SCALE_CANCEL_ACCEPTED';
  exception when raise_exception then
    if sqlerrm='ASSERT_CLOSED_SCALE_CANCEL_ACCEPTED' then raise; end if;
  end;
  if (select situacao from public.drso_disponibilidades where id=v_pre)<>'SELECIONADA' then raise exception 'ASSERT_CLOSED_AVAILABILITY_CHANGED'; end if;
  select realizacao_status into v_status from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000022';
  if v_status<>'PROGRAMADO' then raise exception 'ASSERT_CLOSED_VAR_HISTORY_CHANGED'; end if;
  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values('10000000-0000-4000-8000-000000000001',date '2050-01-05','OUTRO',time '18:00',time '21:00') returning id into v_alternativa;
  begin
    perform public.cancelar_drso_disponibilidades_v1('10000000-0000-4000-8000-000000000001',null,null,date '2050-01-05',true);
    raise exception 'ASSERT_GROUP_CANCEL_PARTIAL_CLOSED_SCALE';
  exception when raise_exception then
    if sqlerrm='ASSERT_GROUP_CANCEL_PARTIAL_CLOSED_SCALE' then raise; end if;
  end;
  if (select situacao from public.drso_disponibilidades where id=v_alternativa)<>'DISPONIVEL' then raise exception 'ASSERT_GROUP_CANCEL_CHANGED_OTHER_ROW'; end if;
  if (select situacao from public.drso_disponibilidades where id=v_pre)<>'SELECIONADA' then raise exception 'ASSERT_GROUP_CANCEL_CHANGED_CLOSED_ROW'; end if;

  insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas)
  values('20000000-0000-4000-8000-000000000023',date '2052-01-05',time '10:00',time '12:00',1);
  perform public.registrar_drso_vinculo_voluntario_v1('20000000-0000-4000-8000-000000000023','10000000-0000-4000-8000-000000000002',null);
  if (select count(*) from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000023' and status='voluntario')<>1 then raise exception 'ASSERT_SCALE_VOLUNTEER_REGISTRATION'; end if;
  perform public.retirar_drso_vinculo_voluntario_v1('20000000-0000-4000-8000-000000000023','10000000-0000-4000-8000-000000000002',null);
  if exists(select 1 from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000023' and status='voluntario') then raise exception 'ASSERT_SCALE_VOLUNTEER_WITHDRAWAL'; end if;

  insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas)
  values('20000000-0000-4000-8000-000000000024',date '2052-01-06',time '10:00',time '12:00',1);
  perform public.registrar_drso_vinculo_voluntario_v1('20000000-0000-4000-8000-000000000024','10000000-0000-4000-8000-000000000002',null);
  update public.drso_escalas set data_servico=date '2000-01-01' where id='20000000-0000-4000-8000-000000000024';
  v_prazo_bloqueou := false;
  begin
    perform public.retirar_drso_vinculo_voluntario_v1('20000000-0000-4000-8000-000000000024','10000000-0000-4000-8000-000000000002',null);
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'PRAZO_VOLUNTARIADO_ENCERRADO' then raise; end if;
    v_prazo_bloqueou := true;
  end;
  if not v_prazo_bloqueou then raise exception 'ASSERT_DATABASE_WITHDRAWAL_AFTER_DEADLINE_ACCEPTED'; end if;
  if not exists(select 1 from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000024' and policial_id='10000000-0000-4000-8000-000000000002' and status='voluntario') then raise exception 'ASSERT_DATABASE_WITHDRAWAL_AFTER_DEADLINE_CHANGED'; end if;
end $$;
select 'DRSO_CANCELAMENTO_ASSERTIONS|status=PASS|deadline_edge=10:00_inclusive|database_individual_cancel=blocked|database_withdrawal=blocked|group_atomic=pass|compatible_relink=pass|closed_scale_preserved=pass|var_preserved=pass';
