do $$
declare v_id uuid; v_status text; v_ator uuid;
begin
  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values('10000000-0000-4000-8000-000000000001',date '2020-01-01','OUTRO',time '06:00',time '12:00') returning id into v_id;
  perform public.selecionar_drso_disponibilidade_v1(v_id,'20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002');
  if (select count(*) from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000001' and status='selecionado')<>1 then raise exception 'ASSERT_SELECTION_COUNT'; end if;
  begin
    perform public.incluir_drso_diretamente_v1('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',false,'Motorista','10000000-0000-4000-8000-000000000002');
    raise exception 'ASSERT_VACANCY_BYPASS';
  exception when raise_exception then if sqlerrm='ASSERT_VACANCY_BYPASS' then raise; end if; end;
  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario)
  values('10000000-0000-4000-8000-000000000001',date '2020-01-01','QUALQUER') returning id into v_id;
  begin
    perform public.selecionar_drso_disponibilidade_v1(v_id,'20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002');
    raise exception 'ASSERT_CONFLICT_BYPASS';
  exception when raise_exception then if sqlerrm='ASSERT_CONFLICT_BYPASS' then raise; end if; end;
  perform public.publicar_drso_escala_v1('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002');
  select realizacao_status into v_status from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000001';
  if v_status<>'PROGRAMADO' then raise exception 'ASSERT_CLOSED_SELECTED_NOT_PROGRAMMED'; end if;
  select realizacao_por into v_ator from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000001';
  if v_ator<>'10000000-0000-4000-8000-000000000002' then raise exception 'ASSERT_CLOSURE_ACTOR_NOT_RECORDED'; end if;
  select realizacao_status into v_status from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000002';
  if v_status<>'LEGADO_NAO_CONFIRMADO' then raise exception 'ASSERT_LEGACY_NOT_COUNTED'; end if;
  select modalidade_servico into v_status from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000002';
  if v_status<>'COMPULSORIA' then raise exception 'ASSERT_COMPULSORY_SNAPSHOT'; end if;
  insert into public.drso_disponibilidades(policial_id,data_servico,tipo_horario,horario_inicio,horario_fim)
  values('10000000-0000-4000-8000-000000000001',date '2030-01-01','OUTRO',time '06:00',time '12:00') returning id into v_id;
  perform public.selecionar_drso_disponibilidade_v1(v_id,'20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002');
  perform public.publicar_drso_escala_v1('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002');
  select realizacao_status into v_status from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000004';
  if v_status<>'PROGRAMADO' then raise exception 'ASSERT_NEW_CLOSURE_NOT_PROGRAMMED'; end if;
  select realizacao_por into v_ator from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000004';
  if v_ator<>'10000000-0000-4000-8000-000000000002' then raise exception 'ASSERT_DEFAULT_PROGRAMMED_ACTOR_NOT_RECORDED'; end if;
  if (select realizacao_atualizada_em from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000004') is null then raise exception 'ASSERT_DEFAULT_PROGRAMMED_TIMESTAMP_NOT_RECORDED'; end if;
  if (select count(*) from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000004' and realizacao_status='PROGRAMADO')<>1 then raise exception 'ASSERT_CLOSURE_NOT_IDEMPOTENT'; end if;
  begin
    perform public.registrar_realizacao_drso_v1((select id from public.drso_voluntarios where escala_id='20000000-0000-4000-8000-000000000004'),'REALIZADO','10000000-0000-4000-8000-000000000002',null);
    raise exception 'ASSERT_EARLY_REALIZATION';
  exception when raise_exception then if sqlerrm='ASSERT_EARLY_REALIZATION' then raise; end if; end;
end $$;
select 'DRSO_SYNTHETIC_ASSERTIONS|status=PASS|selection=atomic|vacancy=protected|conflict=protected|legacy=not_counted|modality=separated|realization=guarded';
