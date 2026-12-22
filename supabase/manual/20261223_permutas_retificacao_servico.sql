-- Retificação administrativa de um serviço deferido ainda pendente na escala.
-- A linha de escala é bloqueada antes de alterar a manifestação, serializando
-- a operação com a RPC existente de aplicação.
begin;

do $$
begin
  if to_regclass('public.permutas_servico') is null
    or to_regclass('public.permutas_servico_manifestacoes') is null
    or to_regclass('public.permutas_servico_escala') is null
    or to_regclass('public.policiais') is null then
    raise exception 'Pré-condições ausentes para retificação de serviço.';
  end if;
  if to_regclass('public.permutas_servico_escala_retificacoes') is not null
    or to_regprocedure('public.permutas_servico_escala_retificar_v1(uuid,uuid,date,text,time without time zone,time without time zone,text)') is not null then
    raise exception 'Colisão com objeto da retificação de serviço.';
  end if;
  if to_regprocedure('public.permutas_servico_escala_atualizar_v1(uuid,uuid,text)') is null then
    raise exception 'RPC de aplicação da escala não encontrada.';
  end if;
  if to_regprocedure('public.permutas_servico_bloquear_policial_v1(uuid[])') is null then
    raise exception 'Lock transacional dos policiais envolvidos não encontrado.';
  end if;
end;
$$;

create table public.permutas_servico_escala_retificacoes (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  escala_id uuid not null references public.permutas_servico_escala(id) on delete restrict,
  permuta_id uuid not null references public.permutas_servico(id) on delete restrict,
  manifestacao_id uuid not null references public.permutas_servico_manifestacoes(id) on delete restrict,
  ator_id uuid not null references public.policiais(id) on delete restrict,
  valores_anteriores jsonb not null,
  valores_novos jsonb not null,
  justificativa text not null check (pg_catalog.length(pg_catalog.btrim(justificativa)) between 3 and 500),
  ocorrido_em timestamptz not null default pg_catalog.clock_timestamp()
);
create index permutas_servico_escala_retificacoes_idx
  on public.permutas_servico_escala_retificacoes (escala_id, ocorrido_em, id);

alter table public.permutas_servico_escala_retificacoes enable row level security;
revoke all on public.permutas_servico_escala_retificacoes from public, anon, authenticated, service_role;
grant select on public.permutas_servico_escala_retificacoes to service_role;

create function public.permutas_servico_escala_retificacoes_proteger_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  raise exception using errcode = '42501', message = 'O histórico de retificações é imutável.';
end;
$$;
create trigger permutas_servico_escala_retificacoes_imutavel_v1
before update or delete on public.permutas_servico_escala_retificacoes
for each row execute function public.permutas_servico_escala_retificacoes_proteger_v1();
revoke all on function public.permutas_servico_escala_retificacoes_proteger_v1() from public, anon, authenticated, service_role;

create function public.permutas_servico_escala_retificar_v1(
  p_escala_id uuid,
  p_ator_id uuid,
  p_data_servico date,
  p_turno text,
  p_horario_inicio time,
  p_horario_fim time,
  p_justificativa text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_escala public.permutas_servico_escala%rowtype;
  v_permuta public.permutas_servico%rowtype;
  v_manifestacao public.permutas_servico_manifestacoes%rowtype;
  v_role text;
  v_master boolean;
  v_antes jsonb;
  v_depois jsonb;
  v_agora timestamptz := pg_catalog.clock_timestamp();
begin
  if p_ator_id is null then
    raise exception using errcode = '42501', message = 'Responsável administrativo inválido.';
  end if;
  select pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))),
    coalesce((pg_catalog.to_jsonb(p)->>'is_master')::boolean,false)
    into v_role, v_master from public.policiais p where p.id=p_ator_id;
  if not found or (v_role not in ('master','oficial','p1','p1_escalante_servico_ordinario') and not v_master) then
    raise exception using errcode = '42501', message = 'Perfil sem autorização para retificar serviço.';
  end if;
  if p_data_servico is null or pg_catalog.length(pg_catalog.btrim(coalesce(p_turno,''))) not between 1 and 80
    or p_horario_inicio is null or p_horario_fim is null or p_horario_inicio=p_horario_fim
    or pg_catalog.length(pg_catalog.btrim(coalesce(p_justificativa,''))) not between 3 and 500 then
    raise exception using errcode = '22023', message = 'Dados inválidos para retificação do serviço.';
  end if;

  -- Mesmo primeiro lock usado pela atualização/aplicação da escala.
  select * into v_escala from public.permutas_servico_escala where id=p_escala_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Serviço da escala não encontrado.'; end if;
  if v_escala.situacao <> 'PENDENTE_NA_ESCALA' or v_escala.encerrada_em is not null then
    raise exception using errcode = '40001', message = 'Somente serviço pendente e não aplicado pode ser retificado.';
  end if;
  select * into v_permuta from public.permutas_servico where id=v_escala.permuta_id;
  if not found or v_permuta.status <> 'DEFERIDA' then
    raise exception using errcode = '40001', message = 'Somente serviço de permuta deferida pode ser retificado.';
  end if;
  select * into v_manifestacao from public.permutas_servico_manifestacoes
    where id=v_escala.manifestacao_id and permuta_id=v_escala.permuta_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Manifestação do serviço não encontrada.'; end if;

  -- Mesmo lock por participante usado pela criação/edição impede que outra
  -- permuta valide simultaneamente o horário antigo e grave um conflito.
  perform public.permutas_servico_bloquear_policial_v1(array[v_manifestacao.policial_id,v_manifestacao.substituto_id]);

  v_antes := pg_catalog.jsonb_build_object('data_servico',v_manifestacao.data_servico,'turno',v_manifestacao.turno,
    'horario_inicio',v_manifestacao.horario_inicio,'horario_fim',v_manifestacao.horario_fim);
  v_depois := pg_catalog.jsonb_build_object('data_servico',p_data_servico,'turno',pg_catalog.btrim(p_turno),
    'horario_inicio',p_horario_inicio,'horario_fim',p_horario_fim);
  if v_antes = v_depois then raise exception using errcode = '22023', message = 'A retificação não altera os dados do serviço.'; end if;

  if exists (
    select 1 from public.permutas_servico_manifestacoes m
    join public.permutas_servico p on p.id=m.permuta_id
    where m.id <> v_manifestacao.id
      and p.status in ('AGUARDANDO_CONFIRMACAO','AGUARDANDO_ANALISE','DEFERIDA')
      and (v_manifestacao.policial_id in (m.policial_id,m.substituto_id)
        or v_manifestacao.substituto_id in (m.policial_id,m.substituto_id))
      and pg_catalog.tsrange(m.data_servico+m.horario_inicio,
          m.data_servico+m.horario_fim+case when m.horario_fim<=m.horario_inicio then interval '1 day' else interval '0' end,'[)')
        && pg_catalog.tsrange(p_data_servico+p_horario_inicio,
          p_data_servico+p_horario_fim+case when p_horario_fim<=p_horario_inicio then interval '1 day' else interval '0' end,'[)')
  ) then
    raise exception using errcode = '23505', message = 'Há conflito de horário com outro serviço ativo.';
  end if;

  update public.permutas_servico_manifestacoes
  set data_servico=p_data_servico, turno=pg_catalog.btrim(p_turno),
      horario_inicio=p_horario_inicio, horario_fim=p_horario_fim
  where id=v_manifestacao.id;
  insert into public.permutas_servico_escala_retificacoes
    (escala_id,permuta_id,manifestacao_id,ator_id,valores_anteriores,valores_novos,justificativa,ocorrido_em)
  values (v_escala.id,v_escala.permuta_id,v_manifestacao.id,p_ator_id,v_antes,v_depois,pg_catalog.btrim(p_justificativa),v_agora);
  update public.permutas_servico_escala set atualizada_em=v_agora where id=v_escala.id;
  return v_depois;
end;
$$;
revoke all on function public.permutas_servico_escala_retificar_v1(uuid,uuid,date,text,time,time,text) from public, anon, authenticated;
grant execute on function public.permutas_servico_escala_retificar_v1(uuid,uuid,date,text,time,time,text) to service_role;

commit;
