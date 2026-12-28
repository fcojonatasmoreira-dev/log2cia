begin;

do $$
begin
  if to_regclass('public.drso_escalas') is null
     or to_regclass('public.drso_voluntarios') is null
     or to_regclass('public.drso_policiais_externos') is null then
    raise exception 'Pré-condição ausente: confirme as tabelas DRSO existentes antes de aplicar.';
  end if;
  if to_regclass('public.drso_disponibilidades') is not null then
    raise exception 'Revisão manual: public.drso_disponibilidades já existe.';
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role' and rolbypassrls) then
    raise exception 'Pré-condição ausente: service_role com BYPASSRLS.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'drso_escalas' and column_name = 'data_servico' and data_type = 'date')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'drso_escalas' and column_name = 'horario_inicio' and data_type = 'time without time zone')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'drso_escalas' and column_name = 'horario_fim' and data_type = 'time without time zone')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'drso_escalas' and column_name = 'vagas' and data_type = 'integer')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'drso_voluntarios' and column_name = 'policial_id' and data_type = 'uuid')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'drso_voluntarios' and column_name = 'policial_externo_id' and data_type = 'uuid')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'drso_voluntarios' and column_name = 'origem' and data_type = 'text')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'drso_voluntarios' and column_name = 'status' and data_type = 'text') then
    raise exception 'Schema DRSO incompatível: confira tipos e nomes das colunas antes de aplicar.';
  end if;
end;
$$;

create table public.drso_disponibilidades (
  id uuid primary key default gen_random_uuid(),
  policial_id uuid references public.policiais(id) on delete restrict,
  policial_externo_id uuid references public.drso_policiais_externos(id) on delete restrict,
  data_servico date not null,
  tipo_horario text not null,
  horario_inicio time without time zone,
  horario_fim time without time zone,
  situacao text not null default 'DISPONIVEL',
  escala_id uuid references public.drso_escalas(id) on delete restrict,
  selecionado_por uuid references public.policiais(id) on delete restrict,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  cancelado_em timestamptz,
  selecionado_em timestamptz,
  constraint drso_disponibilidades_pessoa_ck check ((policial_id is not null) <> (policial_externo_id is not null)),
  constraint drso_disponibilidades_horario_ck check (
    (tipo_horario = 'QUALQUER' and horario_inicio is null and horario_fim is null)
    or (tipo_horario in ('06_12_FEIRA','10_16','17_23','18_00','OUTRO') and horario_inicio is not null and horario_fim is not null and horario_inicio <> horario_fim)
  ),
  constraint drso_disponibilidades_situacao_ck check (situacao in ('DISPONIVEL','SELECIONADA','CANCELADA')),
  constraint drso_disponibilidades_selecao_ck check ((situacao = 'SELECIONADA') = (escala_id is not null and selecionado_em is not null)),
  constraint drso_disponibilidades_cancelamento_ck check ((situacao = 'CANCELADA') = (cancelado_em is not null))
);

create unique index drso_disponibilidades_local_uidx
  on public.drso_disponibilidades (policial_id, data_servico, tipo_horario, coalesce(horario_inicio, time '00:00'), coalesce(horario_fim, time '00:00'))
  where policial_id is not null and situacao <> 'CANCELADA';
create unique index drso_disponibilidades_externo_uidx
  on public.drso_disponibilidades (policial_externo_id, data_servico, tipo_horario, coalesce(horario_inicio, time '00:00'), coalesce(horario_fim, time '00:00'))
  where policial_externo_id is not null and situacao <> 'CANCELADA';
create index drso_disponibilidades_data_idx on public.drso_disponibilidades (data_servico, situacao, horario_inicio);
create index drso_disponibilidades_escala_idx on public.drso_disponibilidades (escala_id) where escala_id is not null;

alter table public.drso_disponibilidades enable row level security;
revoke all on public.drso_disponibilidades from public, anon, authenticated;
grant all on public.drso_disponibilidades to service_role;
create policy drso_disponibilidades_backend_only on public.drso_disponibilidades
  for all to service_role using (true) with check (true);

alter table public.drso_voluntarios
  add column disponibilidade_id uuid references public.drso_disponibilidades(id) on delete restrict;
create unique index drso_voluntarios_disponibilidade_uidx
  on public.drso_voluntarios (disponibilidade_id) where disponibilidade_id is not null;

create function public.selecionar_drso_disponibilidade_v1(
  p_disponibilidade_id uuid,
  p_escala_id uuid,
  p_usuario_id uuid
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_disponibilidade public.drso_disponibilidades%rowtype;
  v_escala public.drso_escalas%rowtype;
  v_inicio timestamp without time zone;
  v_fim timestamp without time zone;
  v_disponivel_inicio timestamp without time zone;
  v_disponivel_fim timestamp without time zone;
  v_ja_selecionado boolean;
  v_id uuid;
  v_origem text;
  v_pessoa_chave text;
begin
  if p_usuario_id is null then raise exception using errcode = '22023', message = 'ATOR_INVALIDO'; end if;

  select * into v_escala from public.drso_escalas where id = p_escala_id for update;
  if not found or v_escala.status <> 'aberta' then
    raise exception using errcode = 'P0001', message = 'ESCALA_NAO_ABERTA';
  end if;
  select * into v_disponibilidade from public.drso_disponibilidades where id = p_disponibilidade_id for update;
  if not found or v_disponibilidade.situacao <> 'DISPONIVEL' then
    raise exception using errcode = 'P0001', message = 'DISPONIBILIDADE_INDISPONIVEL';
  end if;
  if v_disponibilidade.data_servico <> v_escala.data_servico then
    raise exception using errcode = 'P0001', message = 'DATA_INCOMPATIVEL';
  end if;

  v_pessoa_chave := coalesce(v_disponibilidade.policial_id::text, v_disponibilidade.policial_externo_id::text);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:' || v_pessoa_chave, 0));
  v_inicio := v_escala.data_servico + v_escala.horario_inicio;
  v_fim := v_escala.data_servico + v_escala.horario_fim;
  if v_fim <= v_inicio then v_fim := v_fim + interval '1 day'; end if;

  if v_disponibilidade.tipo_horario <> 'QUALQUER' then
    v_disponivel_inicio := v_disponibilidade.data_servico + v_disponibilidade.horario_inicio;
    v_disponivel_fim := v_disponibilidade.data_servico + v_disponibilidade.horario_fim;
    if v_disponivel_fim <= v_disponivel_inicio then v_disponivel_fim := v_disponivel_fim + interval '1 day'; end if;
    if v_disponivel_inicio > v_inicio or v_disponivel_fim < v_fim then
      raise exception using errcode = 'P0001', message = 'HORARIO_INCOMPATIVEL';
    end if;
  end if;

  select exists (
    select 1 from public.drso_voluntarios v
    join public.drso_escalas e on e.id = v.escala_id
    where v.status = 'selecionado'
      and (v.policial_id = v_disponibilidade.policial_id
        or v.policial_externo_id = v_disponibilidade.policial_externo_id)
      and e.id <> v_escala.id
      and e.data_servico + e.horario_inicio < v_fim
      and (e.data_servico + e.horario_fim
        + case when e.horario_fim <= e.horario_inicio then interval '1 day' else interval '0 day' end) > v_inicio
  ) into v_ja_selecionado;
  if v_ja_selecionado then
    raise exception using errcode = 'P0001', message = 'CONFLITO_SERVICO';
  end if;

  if (select count(*) from public.drso_voluntarios where escala_id = v_escala.id and status = 'selecionado') >= v_escala.vagas then
    raise exception using errcode = 'P0001', message = 'VAGAS_PREENCHIDAS';
  end if;

  select id, origem into v_id, v_origem from public.drso_voluntarios
  where escala_id = v_escala.id
    and (policial_id = v_disponibilidade.policial_id or policial_externo_id = v_disponibilidade.policial_externo_id)
  for update;
  if v_origem = 'direto' then
    raise exception using errcode = 'P0001', message = 'POLICIAL_JA_INCLUIDO_DIRETAMENTE';
  end if;
  if v_id is null then
    insert into public.drso_voluntarios
      (escala_id, policial_id, policial_externo_id, status, origem, criado_em, atualizado_em, disponibilidade_id)
    values
      (v_escala.id, v_disponibilidade.policial_id, v_disponibilidade.policial_externo_id, 'selecionado', 'voluntariado', now(), now(), v_disponibilidade.id)
    returning id into v_id;
  else
    update public.drso_voluntarios
      set status = 'selecionado', disponibilidade_id = v_disponibilidade.id, atualizado_em = now()
      where id = v_id;
  end if;
  update public.drso_disponibilidades
    set situacao = 'SELECIONADA', escala_id = v_escala.id, selecionado_por = p_usuario_id,
        selecionado_em = now(), atualizado_em = now()
    where id = v_disponibilidade.id;
  return v_id;
end;
$$;

revoke all on function public.selecionar_drso_disponibilidade_v1(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.selecionar_drso_disponibilidade_v1(uuid, uuid, uuid) to service_role;

-- Caminho compatível para voluntários legados sem disponibilidade cadastrada.
-- O lock da escala serializa este fluxo com a seleção por disponibilidade.
create function public.selecionar_vinculo_drso_v1(
  p_escala_id uuid, p_vinculo_id uuid, p_selecionar boolean, p_usuario_id uuid
) returns uuid
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_escala public.drso_escalas%rowtype;
  v_vinculo public.drso_voluntarios%rowtype;
  v_inicio timestamp without time zone;
  v_fim timestamp without time zone;
  v_conflito boolean;
  v_pessoa uuid;
begin
  if p_usuario_id is null then raise exception using errcode='22023', message='ATOR_INVALIDO'; end if;
  select * into v_escala from public.drso_escalas where id=p_escala_id for update;
  if not found or v_escala.status <> 'aberta' then raise exception using errcode='P0001', message='ESCALA_NAO_ABERTA'; end if;
  select * into v_vinculo from public.drso_voluntarios where id=p_vinculo_id and escala_id=p_escala_id for update;
  if not found or v_vinculo.origem='direto' then raise exception using errcode='P0001', message='VOLUNTARIO_NAO_ENCONTRADO'; end if;
  v_pessoa := coalesce(v_vinculo.policial_id, v_vinculo.policial_externo_id);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:' || v_pessoa::text, 0));
  if p_selecionar then
    if v_vinculo.status <> 'selecionado' and (select count(*) from public.drso_voluntarios where escala_id=p_escala_id and status='selecionado') >= v_escala.vagas then
      raise exception using errcode='P0001', message='VAGAS_PREENCHIDAS';
    end if;
    v_inicio := v_escala.data_servico + v_escala.horario_inicio;
    v_fim := v_escala.data_servico + v_escala.horario_fim;
    if v_fim <= v_inicio then v_fim := v_fim + interval '1 day'; end if;
    select exists (
      select 1 from public.drso_voluntarios other_v join public.drso_escalas other_e on other_e.id=other_v.escala_id
      where other_v.status='selecionado' and other_v.id<>v_vinculo.id
        and (other_v.policial_id=v_vinculo.policial_id or other_v.policial_externo_id=v_vinculo.policial_externo_id)
        and other_e.data_servico + other_e.horario_inicio < v_fim
        and other_e.data_servico + other_e.horario_fim + case when other_e.horario_fim<=other_e.horario_inicio then interval '1 day' else interval '0 day' end > v_inicio
    ) into v_conflito;
    if v_conflito then raise exception using errcode='P0001', message='CONFLITO_SERVICO'; end if;
    update public.drso_voluntarios set status='selecionado', atualizado_em=clock_timestamp() where id=v_vinculo.id;
  else
    update public.drso_voluntarios set status='voluntario', atualizado_em=clock_timestamp() where id=v_vinculo.id;
    if v_vinculo.disponibilidade_id is not null then
      update public.drso_disponibilidades set situacao='DISPONIVEL', escala_id=null, selecionado_por=null, selecionado_em=null, atualizado_em=clock_timestamp()
      where id=v_vinculo.disponibilidade_id and situacao='SELECIONADA';
      update public.drso_voluntarios set disponibilidade_id=null where id=v_vinculo.id;
    end if;
  end if;
  return v_vinculo.id;
end;
$$;
revoke all on function public.selecionar_vinculo_drso_v1(uuid,uuid,boolean,uuid) from public, anon, authenticated;
grant execute on function public.selecionar_vinculo_drso_v1(uuid,uuid,boolean,uuid) to service_role;

create function public.incluir_drso_diretamente_v1(
  p_escala_id uuid, p_pessoa_id uuid, p_externo boolean, p_funcao text, p_usuario_id uuid
) returns uuid language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_escala public.drso_escalas%rowtype;
  v_id uuid;
  v_inicio timestamp without time zone;
  v_fim timestamp without time zone;
  v_conflito boolean;
begin
  if p_usuario_id is null or p_pessoa_id is null or p_funcao not in ('Comandante','Patrulheiro','Motorista') then
    raise exception using errcode='22023', message='DADOS_INVALIDOS';
  end if;
  select * into v_escala from public.drso_escalas where id=p_escala_id for update;
  if not found or v_escala.status<>'aberta' then raise exception using errcode='P0001', message='ESCALA_NAO_ABERTA'; end if;
  if p_externo then
    if not exists(select 1 from public.drso_policiais_externos where id=p_pessoa_id and ativo) then raise exception using errcode='P0001', message='POLICIAL_INATIVO'; end if;
  elsif not exists(select 1 from public.policiais where id=p_pessoa_id and lower(coalesce(status,''))<>'inativo') then
    raise exception using errcode='P0001', message='POLICIAL_INATIVO';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:' || p_pessoa_id::text,0));
  v_inicio:=v_escala.data_servico+v_escala.horario_inicio;
  v_fim:=v_escala.data_servico+v_escala.horario_fim;
  if v_fim<=v_inicio then v_fim:=v_fim+interval '1 day'; end if;
  select exists(select 1 from public.drso_voluntarios v join public.drso_escalas e on e.id=v.escala_id
    where v.status='selecionado' and v.escala_id<>p_escala_id
      and (v.policial_id=case when p_externo then null else p_pessoa_id end or v.policial_externo_id=case when p_externo then p_pessoa_id else null end)
      and e.data_servico+e.horario_inicio<v_fim
      and e.data_servico+e.horario_fim+case when e.horario_fim<=e.horario_inicio then interval '1 day' else interval '0 day' end>v_inicio
  ) into v_conflito;
  if v_conflito then raise exception using errcode='P0001', message='CONFLITO_SERVICO'; end if;
  if not exists(select 1 from public.drso_voluntarios where escala_id=p_escala_id and status='selecionado'
    and (policial_id=case when p_externo then null else p_pessoa_id end or policial_externo_id=case when p_externo then p_pessoa_id else null end))
    and (select count(*) from public.drso_voluntarios where escala_id=p_escala_id and status='selecionado')>=v_escala.vagas then
    raise exception using errcode='P0001', message='VAGAS_PREENCHIDAS';
  end if;
  if p_externo then
    insert into public.drso_voluntarios(escala_id,policial_id,policial_externo_id,status,origem,funcao,atualizado_em)
    values(p_escala_id,null,p_pessoa_id,'selecionado','direto',p_funcao,clock_timestamp())
    on conflict (escala_id,policial_externo_id) do update set status='selecionado',origem='direto',funcao=excluded.funcao,atualizado_em=excluded.atualizado_em returning id into v_id;
  else
    insert into public.drso_voluntarios(escala_id,policial_id,policial_externo_id,status,origem,funcao,atualizado_em)
    values(p_escala_id,p_pessoa_id,null,'selecionado','direto',p_funcao,clock_timestamp())
    on conflict (escala_id,policial_id) do update set status='selecionado',origem='direto',funcao=excluded.funcao,atualizado_em=excluded.atualizado_em returning id into v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.incluir_drso_diretamente_v1(uuid,uuid,boolean,text,uuid) from public, anon, authenticated;
grant execute on function public.incluir_drso_diretamente_v1(uuid,uuid,boolean,text,uuid) to service_role;

create function public.retirar_vinculo_drso_v1(p_escala_id uuid,p_vinculo_id uuid,p_usuario_id uuid,p_remover_direto boolean default false)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_escala public.drso_escalas%rowtype; v_vinculo public.drso_voluntarios%rowtype;
begin
  if p_usuario_id is null then raise exception using errcode='22023',message='ATOR_INVALIDO'; end if;
  select * into v_escala from public.drso_escalas where id=p_escala_id for update;
  if not found or v_escala.status<>'aberta' then raise exception using errcode='P0001',message='ESCALA_NAO_ABERTA'; end if;
  select * into v_vinculo from public.drso_voluntarios where id=p_vinculo_id and escala_id=p_escala_id for update;
  if not found then return false; end if;
  if p_remover_direto then
    if v_vinculo.origem<>'direto' then raise exception using errcode='P0001',message='INCLUSAO_DIRETA_NAO_ENCONTRADA'; end if;
    delete from public.drso_voluntarios where id=p_vinculo_id;
  elsif v_vinculo.status='selecionado' then
    update public.drso_voluntarios set status=case when origem='direto' then 'retirado' else 'voluntario' end,atualizado_em=clock_timestamp() where id=p_vinculo_id;
  elsif v_vinculo.status='retirado' and v_vinculo.origem<>'direto' then
    update public.drso_voluntarios set status='voluntario',atualizado_em=clock_timestamp() where id=p_vinculo_id;
  else return false;
  end if;
  return true;
end;
$$;
revoke all on function public.retirar_vinculo_drso_v1(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.retirar_vinculo_drso_v1(uuid,uuid,uuid,boolean) to service_role;

create function public.decidir_desistencia_drso_v1(p_escala_id uuid,p_vinculo_id uuid,p_aprovar boolean,p_usuario_id uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_escala public.drso_escalas%rowtype; v_v public.drso_voluntarios%rowtype; v_conflito boolean;
begin
  if p_usuario_id is null then raise exception using errcode='22023',message='ATOR_INVALIDO'; end if;
  select * into v_escala from public.drso_escalas where id=p_escala_id for update;
  if not found or v_escala.status<>'fechada' then raise exception using errcode='P0001',message='ESCALA_NAO_FECHADA'; end if;
  select * into v_v from public.drso_voluntarios where id=p_vinculo_id and escala_id=p_escala_id for update;
  if not found or v_v.status<>'desistencia_solicitada' then raise exception using errcode='P0001',message='DESISTENCIA_NAO_PENDENTE'; end if;
  if not p_aprovar then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:'||coalesce(v_v.policial_id,v_v.policial_externo_id)::text,0));
    select exists(select 1 from public.drso_voluntarios x join public.drso_escalas e on e.id=x.escala_id
      where x.status='selecionado' and x.id<>v_v.id
       and (x.policial_id=v_v.policial_id or x.policial_externo_id=v_v.policial_externo_id)
       and e.data_servico+e.horario_inicio < v_escala.data_servico+v_escala.horario_fim
        +case when v_escala.horario_fim<=v_escala.horario_inicio then interval '1 day' else interval '0 day' end
       and e.data_servico+e.horario_fim+case when e.horario_fim<=e.horario_inicio then interval '1 day' else interval '0 day' end
        >v_escala.data_servico+v_escala.horario_inicio) into v_conflito;
    if v_conflito then raise exception using errcode='P0001',message='CONFLITO_SERVICO'; end if;
  end if;
  update public.drso_voluntarios set status=case when p_aprovar then 'retirado' else 'selecionado' end,atualizado_em=clock_timestamp() where id=p_vinculo_id;
  return true;
end;
$$;
revoke all on function public.decidir_desistencia_drso_v1(uuid,uuid,boolean,uuid) from public,anon,authenticated;
grant execute on function public.decidir_desistencia_drso_v1(uuid,uuid,boolean,uuid) to service_role;

-- Publicar preserva exatamente as decisões do escalante e exige vagas completas.
-- Não escolhe substitutos, muda funções ou altera participantes.
create function public.publicar_drso_escala_v1(p_escala_id uuid, p_usuario_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_escala public.drso_escalas%rowtype;
  v_selecionados integer;
  v_conflitos integer;
  v_pessoa record;
begin
  if p_usuario_id is null then raise exception using errcode='22023', message='ATOR_INVALIDO'; end if;
  select * into v_escala from public.drso_escalas where id=p_escala_id for update;
  if not found or v_escala.status<>'aberta' then raise exception using errcode='P0001', message='ESCALA_NAO_ABERTA'; end if;
  select count(*) into v_selecionados from public.drso_voluntarios where escala_id=p_escala_id and status='selecionado';
  if v_selecionados <> v_escala.vagas then raise exception using errcode='P0001', message='QUANTIDADE_VAGAS_INCORRETA'; end if;
  for v_pessoa in
    select distinct coalesce(policial_id,policial_externo_id)::text as pessoa
    from public.drso_voluntarios where escala_id=p_escala_id and status='selecionado'
    order by pessoa
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:'||v_pessoa.pessoa,0));
  end loop;
  select count(*) into v_conflitos from public.drso_voluntarios a
  join public.drso_voluntarios b on b.status='selecionado' and b.escala_id<>a.escala_id
    and (a.policial_id=b.policial_id or a.policial_externo_id=b.policial_externo_id)
  join public.drso_escalas other_e on other_e.id=b.escala_id
  where a.escala_id=p_escala_id and a.status='selecionado'
    and other_e.data_servico+other_e.horario_inicio < v_escala.data_servico+v_escala.horario_fim
      + case when v_escala.horario_fim<=v_escala.horario_inicio then interval '1 day' else interval '0 day' end
    and other_e.data_servico+other_e.horario_fim
      + case when other_e.horario_fim<=other_e.horario_inicio then interval '1 day' else interval '0 day' end
      > v_escala.data_servico+v_escala.horario_inicio;
  if v_conflitos>0 then raise exception using errcode='P0001', message='CONFLITO_SERVICO'; end if;
  update public.drso_escalas set status='fechada', fechada_em=clock_timestamp(), fechada_por=p_usuario_id where id=p_escala_id returning * into v_escala;
  return pg_catalog.to_jsonb(v_escala);
end;
$$;
revoke all on function public.publicar_drso_escala_v1(uuid,uuid) from public, anon, authenticated;
grant execute on function public.publicar_drso_escala_v1(uuid,uuid) to service_role;

-- Snapshot da modalidade e estado de realização separados da seleção.
alter table public.drso_voluntarios
  add column modalidade_servico text not null default 'VOLUNTARIA',
  add column realizacao_status text not null default 'LEGADO_NAO_CONFIRMADO',
  add column realizacao_justificativa text,
  add column realizacao_atualizada_em timestamptz,
  add column realizacao_por uuid references public.policiais(id) on delete restrict;
alter table public.drso_voluntarios
  add constraint drso_voluntarios_modalidade_ck check (modalidade_servico in ('VOLUNTARIA','COMPULSORIA')),
  add constraint drso_voluntarios_realizacao_ck check (realizacao_status in ('PROGRAMADO','REALIZADO','CANCELADO','DESISTENCIA','AUSENCIA','LEGADO_NAO_CONFIRMADO'));
update public.drso_voluntarios v
set modalidade_servico=case when e.regras->>'compulsoria'='true' then 'COMPULSORIA' else 'VOLUNTARIA' end
from public.drso_escalas e where e.id=v.escala_id;
alter table public.drso_voluntarios alter column realizacao_status set default 'PROGRAMADO';

create function public.definir_modalidade_drso_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
begin
  if tg_op='INSERT' or new.escala_id is distinct from old.escala_id then
    select case when regras->>'compulsoria'='true' then 'COMPULSORIA' else 'VOLUNTARIA' end
      into new.modalidade_servico from public.drso_escalas where id=new.escala_id;
    if tg_op='INSERT' and new.realizacao_status is null then new.realizacao_status:='PROGRAMADO'; end if;
  end if;
  return new;
end;
$$;
create trigger drso_modalidade_snapshot_v1 before insert or update of escala_id on public.drso_voluntarios
for each row execute function public.definir_modalidade_drso_v1();
revoke all on function public.definir_modalidade_drso_v1() from public,anon,authenticated,service_role;

create table public.drso_realizacoes_eventos (
  id uuid primary key default gen_random_uuid(),
  vinculo_id uuid not null references public.drso_voluntarios(id) on delete restrict,
  status text not null check (status in ('REALIZADO','CANCELADO','DESISTENCIA','AUSENCIA')),
  justificativa text,
  ator_id uuid not null references public.policiais(id) on delete restrict,
  ocorrido_em timestamptz not null default clock_timestamp(),
  constraint drso_realizacao_justificativa_ck check (justificativa is null or length(btrim(justificativa)) between 1 and 2000)
);
create index drso_realizacoes_eventos_vinculo_idx on public.drso_realizacoes_eventos(vinculo_id,ocorrido_em desc);
alter table public.drso_realizacoes_eventos enable row level security;
revoke all on public.drso_realizacoes_eventos from public,anon,authenticated;
grant select on public.drso_realizacoes_eventos to service_role;
create policy drso_realizacoes_backend_only on public.drso_realizacoes_eventos for all to service_role using(true) with check(true);

create function public.proteger_evento_realizacao_drso_v1()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin raise exception using errcode='55000',message='EVENTO_DRSO_IMUTAVEL'; end;
$$;
create trigger drso_realizacoes_append_only_v1 before update or delete on public.drso_realizacoes_eventos
for each row execute function public.proteger_evento_realizacao_drso_v1();
revoke all on function public.proteger_evento_realizacao_drso_v1() from public,anon,authenticated,service_role;

create function public.registrar_realizacao_drso_v1(p_vinculo_id uuid,p_status text,p_ator_id uuid,p_justificativa text default null)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare
  v_vinculo public.drso_voluntarios%rowtype;
  v_escala public.drso_escalas%rowtype;
  v_fim timestamp without time zone;
  v_justificativa text:=nullif(btrim(p_justificativa),'');
begin
  if p_ator_id is null or p_status not in ('REALIZADO','CANCELADO','DESISTENCIA','AUSENCIA') then raise exception using errcode='22023',message='DADOS_INVALIDOS'; end if;
  select * into v_vinculo from public.drso_voluntarios where id=p_vinculo_id for update;
  if not found then raise exception using errcode='P0001',message='VINCULO_NAO_ENCONTRADO'; end if;
  select * into v_escala from public.drso_escalas where id=v_vinculo.escala_id for update;
  if v_escala.status<>'fechada' or v_vinculo.status<>'selecionado' then raise exception using errcode='P0001',message='SERVICO_NAO_PUBLICADO'; end if;
  if v_justificativa is not null and length(v_justificativa)>2000 then raise exception using errcode='22023',message='JUSTIFICATIVA_INVALIDA'; end if;
  v_fim:=v_escala.data_servico+v_escala.horario_fim;
  if v_escala.horario_fim<=v_escala.horario_inicio then v_fim:=v_fim+interval '1 day'; end if;
  if p_status='REALIZADO' and v_justificativa is null and v_fim>(clock_timestamp() at time zone 'America/Fortaleza') then
    raise exception using errcode='P0001',message='SERVICO_AINDA_NAO_ENCERRADO';
  end if;
  insert into public.drso_realizacoes_eventos(vinculo_id,status,justificativa,ator_id) values(p_vinculo_id,p_status,v_justificativa,p_ator_id);
  update public.drso_voluntarios set realizacao_status=p_status,realizacao_justificativa=v_justificativa,realizacao_atualizada_em=clock_timestamp(),realizacao_por=p_ator_id where id=p_vinculo_id;
  return jsonb_build_object('vinculo_id',p_vinculo_id,'status',p_status,'justificativa',v_justificativa);
end;
$$;
revoke all on function public.registrar_realizacao_drso_v1(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.registrar_realizacao_drso_v1(uuid,text,uuid,text) to service_role;

-- Barreira transitória para a API publicada: mantém SELECTs e permite apenas
-- writes legados que passam pelas mesmas travas de escala/pessoa, vagas e
-- intervalos. O trigger cobre tanto PostgREST direto quanto os RPCs novos.
create function public.proteger_vinculo_drso_transacao_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare
  v_scale_id uuid;
  v_scale public.drso_escalas%rowtype;
  v_person text;
  v_start timestamp without time zone;
  v_end timestamp without time zone;
  v_selected integer;
  v_old_selected boolean := false;
  v_changed boolean := true;
begin
  IF TG_OP='UPDATE' THEN
    v_changed := NEW.escala_id IS DISTINCT FROM OLD.escala_id
      OR NEW.policial_id IS DISTINCT FROM OLD.policial_id
      OR NEW.policial_externo_id IS DISTINCT FROM OLD.policial_externo_id
      OR NEW.status IS DISTINCT FROM OLD.status;
    IF NOT v_changed THEN RETURN NEW; END IF;
    v_old_selected := OLD.status='selecionado';
  END IF;

  FOR v_scale_id IN
    SELECT DISTINCT x FROM unnest(ARRAY[
      CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN OLD.escala_id END,
      CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN NEW.escala_id END
    ]) AS ids(x) WHERE x IS NOT NULL ORDER BY x
  LOOP
    PERFORM 1 FROM public.drso_escalas WHERE id=v_scale_id FOR UPDATE;
  END LOOP;
  IF TG_OP='DELETE' THEN
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503',MESSAGE='ESCALA_NAO_ENCONTRADA'; END IF;
  ELSE
    SELECT * INTO v_scale FROM public.drso_escalas WHERE id=NEW.escala_id;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503',MESSAGE='ESCALA_NAO_ENCONTRADA'; END IF;
  END IF;

  FOR v_person IN
    SELECT DISTINCT person_key FROM (
      SELECT coalesce(OLD.policial_id,OLD.policial_externo_id)::text AS person_key
      WHERE TG_OP IN ('UPDATE','DELETE')
      UNION ALL
      SELECT coalesce(NEW.policial_id,NEW.policial_externo_id)::text
      WHERE TG_OP IN ('INSERT','UPDATE')
    ) people WHERE person_key IS NOT NULL ORDER BY person_key
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:'||v_person,0));
  END LOOP;

  IF TG_OP='DELETE' THEN
    SELECT * INTO v_scale FROM public.drso_escalas WHERE id=OLD.escala_id;
    IF FOUND AND v_scale.status<>'aberta' THEN
      RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ESCALA_FECHADA';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.status IN ('voluntario','selecionado') AND v_scale.status<>'aberta'
     AND NOT (TG_OP='UPDATE' AND OLD.status='desistencia_solicitada' AND NEW.status='selecionado') THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ESCALA_NAO_ABERTA';
  END IF;
  IF NEW.status='desistencia_solicitada'
     AND NOT (TG_OP='UPDATE' AND OLD.status='selecionado' AND v_scale.status='fechada') THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='TRANSICAO_DESISTENCIA_INVALIDA';
  END IF;

  IF NEW.status='selecionado' THEN
    SELECT count(*) INTO v_selected FROM public.drso_voluntarios x
    WHERE x.escala_id=NEW.escala_id AND x.status='selecionado'
      AND (TG_OP<>'UPDATE' OR x.id<>OLD.id);
    IF TG_OP='UPDATE' AND OLD.status='selecionado' AND OLD.escala_id=NEW.escala_id
       AND OLD.policial_id IS NOT DISTINCT FROM NEW.policial_id
       AND OLD.policial_externo_id IS NOT DISTINCT FROM NEW.policial_externo_id THEN
      v_selected:=v_selected+1;
    END IF;
    IF v_selected>=v_scale.vagas THEN
      RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='VAGAS_PREENCHIDAS';
    END IF;
    v_start:=v_scale.data_servico+v_scale.horario_inicio;
    v_end:=v_scale.data_servico+v_scale.horario_fim;
    IF v_end<=v_start THEN v_end:=v_end+interval '1 day'; END IF;
    IF EXISTS (
      SELECT 1 FROM public.drso_voluntarios other_v
      JOIN public.drso_escalas other_e ON other_e.id=other_v.escala_id
      WHERE other_v.status='selecionado'
        AND (other_v.policial_id=NEW.policial_id OR other_v.policial_externo_id=NEW.policial_externo_id)
        AND other_v.escala_id<>NEW.escala_id
        AND (TG_OP<>'UPDATE' OR other_v.id<>OLD.id)
        AND other_e.data_servico+other_e.horario_inicio<v_end
        AND other_e.data_servico+other_e.horario_fim
          +CASE WHEN other_e.horario_fim<=other_e.horario_inicio THEN interval '1 day' ELSE interval '0 day' END>v_start
    ) THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CONFLITO_SERVICO'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.proteger_vinculo_drso_transacao_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.proteger_vinculo_drso_transacao_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER drso_vinculo_transacao_guard_v1
BEFORE INSERT OR UPDATE OR DELETE ON public.drso_voluntarios
FOR EACH ROW EXECUTE FUNCTION public.proteger_vinculo_drso_transacao_v1();

-- Também protege fechamento por endpoint antigo que atualize drso_escalas
-- diretamente. Publicação por RPC passa pelo mesmo gate.
create function public.proteger_fechamento_drso_transacao_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_person text; v_selected integer; v_start timestamp without time zone; v_end timestamp without time zone;
begin
  IF OLD.status IS NOT DISTINCT FROM NEW.status OR NEW.status<>'fechada' THEN RETURN NEW; END IF;
  SELECT count(*) INTO v_selected FROM public.drso_voluntarios WHERE escala_id=NEW.id AND status='selecionado';
  IF v_selected<>NEW.vagas THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='QUANTIDADE_VAGAS_INCORRETA'; END IF;
  FOR v_person IN
    SELECT DISTINCT coalesce(policial_id,policial_externo_id)::text
    FROM public.drso_voluntarios WHERE escala_id=NEW.id AND status='selecionado'
    ORDER BY 1
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:'||v_person,0));
  END LOOP;
  v_start:=NEW.data_servico+NEW.horario_inicio;
  v_end:=NEW.data_servico+NEW.horario_fim;
  IF v_end<=v_start THEN v_end:=v_end+interval '1 day'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.drso_voluntarios a
    JOIN public.drso_voluntarios b ON b.status='selecionado' AND b.escala_id<>NEW.id
      AND (a.policial_id=b.policial_id OR a.policial_externo_id=b.policial_externo_id)
    JOIN public.drso_escalas e ON e.id=b.escala_id
    WHERE a.escala_id=NEW.id AND a.status='selecionado'
      AND e.data_servico+e.horario_inicio<v_end
      AND e.data_servico+e.horario_fim
        +CASE WHEN e.horario_fim<=e.horario_inicio THEN interval '1 day' ELSE interval '0 day' END>v_start
  ) THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CONFLITO_SERVICO'; END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.proteger_fechamento_drso_transacao_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.proteger_fechamento_drso_transacao_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER drso_escala_fechamento_guard_v1
BEFORE UPDATE OF status ON public.drso_escalas
FOR EACH ROW EXECUTE FUNCTION public.proteger_fechamento_drso_transacao_v1();

commit;
