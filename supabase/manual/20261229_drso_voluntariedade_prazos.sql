begin;

do $$
begin
  if to_regclass('public.drso_disponibilidades') is null then
    raise exception 'Pré-condição ausente: public.drso_disponibilidades não existe.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='policial_id' and data_type='uuid')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='policial_externo_id' and data_type='uuid')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='data_servico' and data_type='date')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='tipo_horario' and data_type='text')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='situacao' and data_type='text')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='cancelado_em' and data_type='timestamp with time zone')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='selecionado_por' and data_type='uuid')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_voluntarios' and column_name='disponibilidade_id' and data_type='uuid')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_voluntarios' and column_name='status' and data_type='text')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_escalas' and column_name='status' and data_type='text') then
    raise exception 'Schema incompatível: confira as colunas de disponibilidade, vínculo e escala DRSO.';
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname='service_role' and rolbypassrls) then
    raise exception 'Pré-condição ausente: service_role com BYPASSRLS.';
  end if;
end;
$$;

create or replace function public.prazo_voluntariedade_drso_v1(p_data_servico date)
returns timestamp without time zone
language sql immutable strict
set search_path=pg_catalog,public,pg_temp
as $$
  select (p_data_servico - case extract(dow from p_data_servico)::integer when 1 then 3 when 0 then 2 else 1 end) + time '10:00'
$$;

create or replace function public.voluntariedade_drso_bloqueada_v1(
  p_data_servico date,
  p_agora_fortaleza timestamp without time zone
) returns boolean
language sql immutable strict
set search_path=pg_catalog,public,pg_temp
as $$ select p_agora_fortaleza >= public.prazo_voluntariedade_drso_v1(p_data_servico) $$;

revoke all on function public.prazo_voluntariedade_drso_v1(date) from public,anon,authenticated;
revoke all on function public.voluntariedade_drso_bloqueada_v1(date,timestamp without time zone) from public,anon,authenticated;
grant execute on function public.prazo_voluntariedade_drso_v1(date) to service_role;
grant execute on function public.voluntariedade_drso_bloqueada_v1(date,timestamp without time zone) to service_role;

create or replace function public.registrar_drso_disponibilidades_v1(
  p_policial_id uuid,
  p_policial_externo_id uuid,
  p_data_servico date,
  p_opcoes jsonb
) returns uuid[]
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_agora_local timestamp without time zone;
  v_opcao jsonb;
  v_tipo text;
  v_inicio time without time zone;
  v_fim time without time zone;
  v_ids uuid[] := array[]::uuid[];
  v_id uuid;
  v_chave text;
  v_vistos text[] := array[]::text[];
begin
  if (p_policial_id is null) = (p_policial_externo_id is null) or p_data_servico is null or p_opcoes is null
     or jsonb_typeof(p_opcoes) <> 'array' then
    raise exception using errcode='22023', message='PAYLOAD_VOLUNTARIADO_INVALIDO';
  end if;
  if jsonb_array_length(p_opcoes) < 1 or jsonb_array_length(p_opcoes) > 40 then
    raise exception using errcode='22023', message='PAYLOAD_VOLUNTARIADO_INVALIDO';
  end if;
  v_agora_local := clock_timestamp() at time zone 'America/Fortaleza';
  if public.voluntariedade_drso_bloqueada_v1(p_data_servico, v_agora_local) then
    raise exception using errcode='P0001', message='PRAZO_VOLUNTARIADO_ENCERRADO';
  end if;
  if p_data_servico < (v_agora_local::date) then
    raise exception using errcode='22023', message='DATA_SERVICO_PASSADA';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso-voluntariado:' || coalesce(p_policial_id, p_policial_externo_id)::text, 0));
  for v_opcao in select value from jsonb_array_elements(p_opcoes)
  loop
    v_tipo := v_opcao->>'tipo_horario';
    if v_tipo = 'QUALQUER' then
      v_inicio := null; v_fim := null;
    elsif v_tipo in ('06_12_FEIRA','10_16','17_23','18_00','OUTRO') then
      v_inicio := (v_opcao->>'horario_inicio')::time;
      v_fim := (v_opcao->>'horario_fim')::time;
      if v_inicio = v_fim then raise exception using errcode='22023', message='INTERVALO_INVALIDO'; end if;
      if v_tipo <> 'OUTRO' and not ((v_tipo='06_12_FEIRA' and v_inicio=time '06:00' and v_fim=time '12:00') or (v_tipo='10_16' and v_inicio=time '10:00' and v_fim=time '16:00') or (v_tipo='17_23' and v_inicio=time '17:00' and v_fim=time '23:00') or (v_tipo='18_00' and v_inicio=time '18:00' and v_fim=time '00:00')) then
        raise exception using errcode='22023', message='HORARIO_OFICIAL_INVALIDO';
      end if;
    else
      raise exception using errcode='22023', message='TIPO_HORARIO_INVALIDO';
    end if;
    v_chave := case when v_tipo='QUALQUER' then 'QUALQUER' else v_inicio::text || '|' || v_fim::text end;
    if v_chave = any(v_vistos) then raise exception using errcode='22023', message='OPCAO_DUPLICADA'; end if;
    v_vistos := array_append(v_vistos, v_chave);
    if v_tipo <> 'QUALQUER' and exists (
      select 1 from public.drso_disponibilidades d
      where d.policial_id is not distinct from p_policial_id
        and d.policial_externo_id is not distinct from p_policial_externo_id
        and d.data_servico=p_data_servico and d.situacao<>'CANCELADA'
        and d.tipo_horario<>'QUALQUER' and d.horario_inicio=v_inicio and d.horario_fim=v_fim
    ) then
      raise exception using errcode='23505', message='DISPONIBILIDADE_REPETIDA';
    end if;
    insert into public.drso_disponibilidades(policial_id, policial_externo_id, data_servico, tipo_horario, horario_inicio, horario_fim)
    values (p_policial_id, p_policial_externo_id, p_data_servico, v_tipo, v_inicio, v_fim)
    returning id into v_id;
    v_ids := array_append(v_ids, v_id);
  end loop;
  return v_ids;
end;
$$;

revoke all on function public.registrar_drso_disponibilidades_v1(uuid,uuid,date,jsonb) from public, anon, authenticated;
grant execute on function public.registrar_drso_disponibilidades_v1(uuid,uuid,date,jsonb) to service_role;

create or replace function public.cancelar_drso_disponibilidades_v1(
  p_policial_id uuid,
  p_policial_externo_id uuid,
  p_disponibilidade_id uuid,
  p_data_servico date,
  p_cancelar_todos boolean
) returns uuid[]
language plpgsql
security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare
  v_ids uuid[];
  v_selected_ids uuid[];
  v_tem_registro boolean;
  v_data_alvo date;
  v_agora_local timestamp without time zone;
  v_escala public.drso_escalas%rowtype;
  v_disponibilidade public.drso_disponibilidades%rowtype;
  v_outra public.drso_disponibilidades%rowtype;
  v_vinculo_id uuid;
begin
  if (p_cancelar_todos is null or (p_policial_id is null) = (p_policial_externo_id is null)) then
    raise exception using errcode='22023',message='PESSOA_INVALIDA';
  end if;
  if p_cancelar_todos is true then
    if p_disponibilidade_id is not null or p_data_servico is null then
      raise exception using errcode='22023',message='ALVO_CANCELAMENTO_INVALIDO';
    end if;
  elsif p_disponibilidade_id is null or p_data_servico is not null then
    raise exception using errcode='22023',message='ALVO_CANCELAMENTO_INVALIDO';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso-voluntariado:'||coalesce(p_policial_id,p_policial_externo_id)::text,0));
  if p_cancelar_todos then
    v_data_alvo := p_data_servico;
    select coalesce(array_agg(d.id order by d.id) filter(where d.situacao in ('DISPONIVEL','SELECIONADA')),array[]::uuid[]),
      bool_or(d.situacao in ('DISPONIVEL','SELECIONADA','CANCELADA')),
      coalesce(array_agg(d.id order by d.id) filter(where d.situacao='SELECIONADA'),array[]::uuid[])
    into v_ids,v_tem_registro,v_selected_ids
    from public.drso_disponibilidades d
    where d.data_servico=p_data_servico and d.policial_id is not distinct from p_policial_id
      and d.policial_externo_id is not distinct from p_policial_externo_id;
  else
    select coalesce(array_agg(d.id),array[]::uuid[]),bool_or(d.situacao in ('DISPONIVEL','SELECIONADA','CANCELADA')),min(d.data_servico),
      coalesce(array_agg(d.id) filter(where d.situacao='SELECIONADA'),array[]::uuid[])
    into v_ids,v_tem_registro,v_data_alvo,v_selected_ids from public.drso_disponibilidades d
    where d.id=p_disponibilidade_id and d.policial_id is not distinct from p_policial_id
      and d.policial_externo_id is not distinct from p_policial_externo_id
      and d.situacao in ('DISPONIVEL','SELECIONADA','CANCELADA');
  end if;
  if not coalesce(v_tem_registro,false) then
    raise exception using errcode='P0001',message='DISPONIBILIDADE_NAO_CANCELAVEL';
  end if;
  v_agora_local := clock_timestamp() at time zone 'America/Fortaleza';
  if public.voluntariedade_drso_bloqueada_v1(v_data_alvo,v_agora_local) then
    raise exception using errcode='P0001',message='PRAZO_VOLUNTARIADO_ENCERRADO';
  end if;
  if cardinality(v_ids)=0 then return v_ids; end if;

  for v_escala in
    select e.* from public.drso_escalas e
    where e.id in (select d.escala_id from public.drso_disponibilidades d where d.id=any(v_ids) and d.situacao='SELECIONADA')
    order by e.id for update
  loop
    if v_escala.status<>'aberta' then raise exception using errcode='P0001',message='ESCALA_FECHADA'; end if;
  end loop;
  perform 1 from public.drso_disponibilidades d where d.id=any(v_ids) order by d.id for update;
  if exists(select 1 from public.drso_disponibilidades d where d.id=any(v_ids) and d.situacao not in ('DISPONIVEL','SELECIONADA','CANCELADA')) then
    raise exception using errcode='P0001',message='DISPONIBILIDADE_NAO_CANCELAVEL';
  end if;
  if exists(select 1 from public.drso_disponibilidades d where d.id=any(v_ids) and d.situacao='SELECIONADA' and not (d.id=any(coalesce(v_selected_ids,array[]::uuid[])))) then
    raise exception using errcode='P0001',message='CONCORRENCIA_REPETIR';
  end if;

  for v_disponibilidade in
    select d.* from public.drso_disponibilidades d where d.id=any(v_ids) and d.situacao='SELECIONADA' order by d.id
  loop
    select * into v_escala from public.drso_escalas where id=v_disponibilidade.escala_id;
    select d.* into v_outra
    from public.drso_disponibilidades d
    where d.id<>all(v_ids) and d.data_servico=v_disponibilidade.data_servico
      and d.policial_id is not distinct from p_policial_id
      and d.policial_externo_id is not distinct from p_policial_externo_id
      and (d.situacao='DISPONIVEL' or (d.situacao='SELECIONADA' and d.escala_id=v_escala.id))
      and (d.tipo_horario='QUALQUER' or (
        d.data_servico+d.horario_inicio <= v_escala.data_servico+v_escala.horario_inicio
        and d.data_servico+d.horario_fim+case when d.horario_fim<=d.horario_inicio then interval '1 day' else interval '0 day' end
          >= v_escala.data_servico+v_escala.horario_fim+case when v_escala.horario_fim<=v_escala.horario_inicio then interval '1 day' else interval '0 day' end
      ))
    order by case when d.situacao='SELECIONADA' then 0 else 1 end,d.id
    limit 1 for update;
    if found then
      if v_outra.situacao='DISPONIVEL' then
        update public.drso_disponibilidades set situacao='SELECIONADA',escala_id=v_escala.id,
          selecionado_por=(select v.selecionado_por from public.drso_disponibilidades v where v.id=v_disponibilidade.id),
          selecionado_em=clock_timestamp(),atualizado_em=clock_timestamp() where id=v_outra.id;
      end if;
      update public.drso_voluntarios set disponibilidade_id=v_outra.id,atualizado_em=clock_timestamp()
      where disponibilidade_id=v_disponibilidade.id and status='selecionado' returning id into v_vinculo_id;
      if v_vinculo_id is null then raise exception using errcode='P0001',message='PRESELECAO_INCONSISTENTE'; end if;
    else
      update public.drso_voluntarios set status='retirado',atualizado_em=clock_timestamp()
      where disponibilidade_id=v_disponibilidade.id and status='selecionado';
    end if;
  end loop;

  update public.drso_disponibilidades set situacao='CANCELADA',cancelado_em=coalesce(cancelado_em,clock_timestamp()),
    escala_id=null,selecionado_por=null,selecionado_em=null,atualizado_em=clock_timestamp()
  where id=any(v_ids) and situacao in ('DISPONIVEL','SELECIONADA');
  return v_ids;
end;
$$;

revoke all on function public.cancelar_drso_disponibilidades_v1(uuid,uuid,uuid,date,boolean) from public,anon,authenticated;
grant execute on function public.cancelar_drso_disponibilidades_v1(uuid,uuid,uuid,date,boolean) to service_role;

create or replace function public.registrar_drso_vinculo_voluntario_v1(
  p_escala_id uuid,
  p_policial_id uuid,
  p_policial_externo_id uuid
) returns uuid
language plpgsql
security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare
  v_escala public.drso_escalas%rowtype;
  v_id uuid;
begin
  if (p_policial_id is null)=(p_policial_externo_id is null) then
    raise exception using errcode='22023',message='PESSOA_INVALIDA';
  end if;
  select * into v_escala from public.drso_escalas where id=p_escala_id for update;
  if not found or v_escala.status<>'aberta' then raise exception using errcode='P0001',message='ESCALA_NAO_ABERTA'; end if;
  if public.voluntariedade_drso_bloqueada_v1(v_escala.data_servico,clock_timestamp() at time zone 'America/Fortaleza') then
    raise exception using errcode='P0001',message='PRAZO_VOLUNTARIADO_ENCERRADO';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:'||coalesce(p_policial_id,p_policial_externo_id)::text,0));
  insert into public.drso_voluntarios(escala_id,policial_id,policial_externo_id,status,origem,atualizado_em)
  values(p_escala_id,p_policial_id,p_policial_externo_id,'voluntario','voluntariado',clock_timestamp()) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.retirar_drso_vinculo_voluntario_v1(
  p_escala_id uuid,
  p_policial_id uuid,
  p_policial_externo_id uuid
) returns uuid
language plpgsql
security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare
  v_escala public.drso_escalas%rowtype;
  v_id uuid;
begin
  if (p_policial_id is null)=(p_policial_externo_id is null) then
    raise exception using errcode='22023',message='PESSOA_INVALIDA';
  end if;
  select * into v_escala from public.drso_escalas where id=p_escala_id for update;
  if not found or v_escala.status<>'aberta' then raise exception using errcode='P0001',message='ESCALA_NAO_ABERTA'; end if;
  if public.voluntariedade_drso_bloqueada_v1(v_escala.data_servico,clock_timestamp() at time zone 'America/Fortaleza') then
    raise exception using errcode='P0001',message='PRAZO_VOLUNTARIADO_ENCERRADO';
  end if;
  delete from public.drso_voluntarios
  where escala_id=p_escala_id and policial_id is not distinct from p_policial_id
    and policial_externo_id is not distinct from p_policial_externo_id and status='voluntario'
  returning id into v_id;
  if v_id is null then raise exception using errcode='P0001',message='VINCULO_VOLUNTARIO_NAO_REMOVIVEL'; end if;
  return v_id;
end;
$$;

revoke all on function public.registrar_drso_vinculo_voluntario_v1(uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.retirar_drso_vinculo_voluntario_v1(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.registrar_drso_vinculo_voluntario_v1(uuid,uuid,uuid) to service_role;
grant execute on function public.retirar_drso_vinculo_voluntario_v1(uuid,uuid,uuid) to service_role;

commit;
