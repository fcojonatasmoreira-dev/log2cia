do $$
declare v_ids uuid[]; v_count integer;
begin
  v_ids := public.registrar_drso_disponibilidades_v1(
    '10000000-0000-4000-8000-000000000001', null, date '2045-01-01',
    '[{"tipo_horario":"06_12_FEIRA","horario_inicio":"06:00","horario_fim":"12:00"},{"tipo_horario":"OUTRO","horario_inicio":"20:15","horario_fim":"23:45"},{"tipo_horario":"QUALQUER"}]'::jsonb
  );
  if cardinality(v_ids) <> 3 then raise exception 'ASSERT_BATCH_RESULT_COUNT'; end if;
  select count(*) into v_count from public.drso_disponibilidades where id=any(v_ids) and situacao='DISPONIVEL';
  if v_count <> 3 then raise exception 'ASSERT_BATCH_NOT_ATOMIC_OR_PERSISTED'; end if;
  begin
    perform public.registrar_drso_disponibilidades_v1(
      '10000000-0000-4000-8000-000000000002', null, date '2046-01-01',
      '[{"tipo_horario":"QUALQUER"},{"tipo_horario":"QUALQUER"}]'::jsonb
    );
    raise exception 'ASSERT_DUPLICATE_BATCH_ACCEPTED';
  exception when sqlstate '22023' then
    if sqlerrm='ASSERT_DUPLICATE_BATCH_ACCEPTED' then raise; end if;
  end;
  select count(*) into v_count from public.drso_disponibilidades where policial_id='10000000-0000-4000-8000-000000000002' and data_servico=date '2046-01-01';
  if v_count <> 0 then raise exception 'ASSERT_DUPLICATE_BATCH_PARTIAL_WRITE'; end if;
  begin
    perform public.registrar_drso_disponibilidades_v1(
      '10000000-0000-4000-8000-000000000002', null, date '2047-01-01',
      '[{"tipo_horario":"10_16","horario_inicio":"10:00","horario_fim":"16:00"},{"tipo_horario":"OUTRO","horario_inicio":"10:00","horario_fim":"16:00"}]'::jsonb
    );
    raise exception 'ASSERT_SEMANTIC_DUPLICATE_ACCEPTED';
  exception when sqlstate '22023' then
    if sqlerrm='ASSERT_SEMANTIC_DUPLICATE_ACCEPTED' then raise; end if;
  end;
  select count(*) into v_count from public.drso_disponibilidades where policial_id='10000000-0000-4000-8000-000000000002' and data_servico=date '2047-01-01';
  if v_count <> 0 then raise exception 'ASSERT_SEMANTIC_DUPLICATE_PARTIAL_WRITE'; end if;
end $$;
select 'DRSO_VOLUNTARIEDADE_ASSERTIONS|status=PASS|batch=atomic|custom_time=accepted|any_time=accepted|duplicate=blocked';
