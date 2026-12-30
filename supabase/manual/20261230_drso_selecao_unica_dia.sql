begin;
set transaction isolation level read committed;
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.drso_escalas') is null
     or to_regclass('public.drso_voluntarios') is null then
    raise exception 'Pré-condição ausente: confirme as tabelas DRSO existentes.';
  end if;
end;
$$;

-- Drain/block DRSO writes before the final check. This order matches direct
-- volunteer writes (volunteer relation, then scale lock); row-share locks held
-- by RPC reads remain compatible, and writes resume after this transaction.
lock table public.drso_voluntarios, public.drso_escalas in share row exclusive mode;

-- DRSO: enforce one active scale selection per person and service date.
-- Availability rows remain unrestricted; only selected links consume the day.
do $$
declare
  v_conflict record;
begin
  if to_regclass('public.drso_escalas') is null
     or to_regclass('public.drso_voluntarios') is null then
    raise exception 'Pré-condição ausente: confirme as tabelas DRSO existentes.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'drso_voluntarios'
      and t.tgname = 'drso_vinculo_transacao_guard_v1' and not t.tgisinternal
      and t.tgenabled = 'O'
      and t.tgfoid = 'public.proteger_vinculo_drso_transacao_v1()'::regprocedure
  ) or not exists (
    select 1 from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'drso_escalas'
      and t.tgname = 'drso_escala_fechamento_guard_v1' and not t.tgisinternal
      and t.tgenabled = 'O'
      and t.tgfoid = 'public.proteger_fechamento_drso_transacao_v1()'::regprocedure
  ) then
    raise exception 'Pré-condição ausente: instale primeiro os guards transacionais DRSO v1.';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_index i
    where i.indrelid = 'public.drso_voluntarios'::regclass and i.indisunique
      and i.indisvalid and i.indpred is null and i.indexprs is null and i.indnkeyatts = 2
      and (select array_agg(a.attname::text order by k.ord)
           from unnest(i.indkey) with ordinality as k(attnum,ord)
           join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
           where k.ord <= i.indnkeyatts) = array['escala_id','policial_id']
  ) or not exists (
    select 1 from pg_catalog.pg_index i
    where i.indrelid = 'public.drso_voluntarios'::regclass and i.indisunique
      and i.indisvalid and i.indpred is null and i.indexprs is null and i.indnkeyatts = 2
      and (select array_agg(a.attname::text order by k.ord)
           from unnest(i.indkey) with ordinality as k(attnum,ord)
           join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
           where k.ord <= i.indnkeyatts) = array['escala_id','policial_externo_id']
  ) then
    raise exception 'Pré-condição ausente: as unicidades por escala e pessoa interna/externa devem estar válidas.';
  end if;

  select coalesce(v.policial_id, v.policial_externo_id) as pessoa_id,
         case when v.policial_id is null then 'externo' else 'interno' end as tipo_pessoa,
         e.data_servico,
         array_agg(v.escala_id order by v.escala_id) as escalas,
         count(*) as selecoes
    into v_conflict
  from public.drso_voluntarios v
  join public.drso_escalas e on e.id = v.escala_id
  where v.status in ('selecionado', 'desistencia_solicitada')
    and (v.policial_id is not null or v.policial_externo_id is not null)
  group by coalesce(v.policial_id, v.policial_externo_id),
           case when v.policial_id is null then 'externo' else 'interno' end,
           e.data_servico
  having count(*) > 1
  order by e.data_servico, pessoa_id
  limit 1;
  if found then
    raise exception 'Conflito histórico DRSO: pessoa %, tipo %, data %, escalas %. Revise manualmente antes de aplicar; nenhum registro foi alterado.',
      v_conflict.pessoa_id, v_conflict.tipo_pessoa, v_conflict.data_servico, v_conflict.escalas;
  end if;
end;
$$;

-- The unique key is the snapshot-independent arbiter for concurrent claims.
create table public.drso_selecoes_diarias (
  tipo_pessoa text not null check (tipo_pessoa in ('interno','externo')),
  pessoa_id uuid not null,
  data_servico date not null,
  escala_id uuid not null references public.drso_escalas(id) on delete restrict,
  vinculo_id uuid not null unique references public.drso_voluntarios(id) on delete cascade,
  constraint drso_selecoes_diarias_pessoa_dia_uk unique (tipo_pessoa,pessoa_id,data_servico)
);
alter table public.drso_selecoes_diarias owner to postgres;
alter table public.drso_selecoes_diarias enable row level security;
revoke all on public.drso_selecoes_diarias from public,anon,authenticated,service_role;

insert into public.drso_selecoes_diarias(tipo_pessoa,pessoa_id,data_servico,escala_id,vinculo_id)
select case when v.policial_id is null then 'externo' else 'interno' end,
       coalesce(v.policial_id,v.policial_externo_id),e.data_servico,e.id,v.id
from public.drso_voluntarios v
join public.drso_escalas e on e.id=v.escala_id
where v.status in ('selecionado','desistencia_solicitada');

create function public.sincronizar_drso_selecao_diaria_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare
  v_tipo text;
  v_pessoa uuid;
  v_data date;
  v_claim uuid;
  v_old_active boolean := false;
begin
  if tg_op in ('UPDATE','DELETE') then
    v_old_active := old.status in ('selecionado','desistencia_solicitada');
  end if;
  if tg_op='DELETE' then
    if v_old_active then delete from public.drso_selecoes_diarias where vinculo_id=old.id; end if;
    return old;
  end if;

  if new.status not in ('selecionado','desistencia_solicitada') then
    if v_old_active then delete from public.drso_selecoes_diarias where vinculo_id=new.id; end if;
    return new;
  end if;

  v_tipo := case when new.policial_id is null then 'externo' else 'interno' end;
  v_pessoa := coalesce(new.policial_id,new.policial_externo_id);
  select e.data_servico into v_data from public.drso_escalas e where e.id=new.escala_id;
  if v_data is null or v_pessoa is null then
    raise exception using errcode='23514',message='DRSO_SELECAO_DIARIA_DADOS_INVALIDOS';
  end if;

  if tg_op='UPDATE' and v_old_active then
    update public.drso_selecoes_diarias
       set tipo_pessoa=v_tipo,pessoa_id=v_pessoa,data_servico=v_data,escala_id=new.escala_id
     where vinculo_id=new.id returning vinculo_id into v_claim;
    if found then return new; end if;
  end if;

  insert into public.drso_selecoes_diarias as current_claim(tipo_pessoa,pessoa_id,data_servico,escala_id,vinculo_id)
  values(v_tipo,v_pessoa,v_data,new.escala_id,new.id)
  on conflict (tipo_pessoa,pessoa_id,data_servico) do update
    set escala_id=excluded.escala_id
    where current_claim.vinculo_id=excluded.vinculo_id
  returning vinculo_id into v_claim;
  if not found then raise exception using errcode='P0001',message='CONFLITO_DRSO_NO_DIA'; end if;
  return new;
exception when unique_violation then
  raise exception using errcode='P0001',message='CONFLITO_DRSO_NO_DIA';
end;
$$;
alter function public.sincronizar_drso_selecao_diaria_v1() owner to postgres;
revoke all on function public.sincronizar_drso_selecao_diaria_v1() from public,anon,authenticated,service_role;
create trigger drso_selecao_diaria_guard_v1
after insert or update or delete on public.drso_voluntarios
for each row execute function public.sincronizar_drso_selecao_diaria_v1();

create or replace function public.proteger_vinculo_drso_transacao_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare
  v_scale_id uuid;
  v_scale public.drso_escalas%rowtype;
  v_person text;
  v_start timestamp without time zone;
  v_end timestamp without time zone;
  v_selected integer;
  v_changed boolean := true;
begin
  if tg_op='UPDATE' then
    v_changed := new.escala_id is distinct from old.escala_id
      or new.policial_id is distinct from old.policial_id
      or new.policial_externo_id is distinct from old.policial_externo_id
      or new.status is distinct from old.status;
    if not v_changed then return new; end if;
  end if;

  -- Keep the existing deterministic scale-then-person locking protocol.
  for v_scale_id in
    select distinct x from unnest(array[
      case when tg_op in ('UPDATE','DELETE') then old.escala_id end,
      case when tg_op in ('INSERT','UPDATE') then new.escala_id end
    ]) as ids(x) where x is not null order by x
  loop
    perform 1 from public.drso_escalas where id=v_scale_id for update;
  end loop;
  if tg_op='DELETE' then
    select * into v_scale from public.drso_escalas where id=old.escala_id;
    if not found then raise exception using errcode='23503',message='ESCALA_NAO_ENCONTRADA'; end if;
  else
    select * into v_scale from public.drso_escalas where id=new.escala_id;
    if not found then raise exception using errcode='23503',message='ESCALA_NAO_ENCONTRADA'; end if;
  end if;

  for v_person in
    select distinct person_key from (
      select coalesce(old.policial_id,old.policial_externo_id)::text as person_key
      where tg_op in ('UPDATE','DELETE')
      union all
      select coalesce(new.policial_id,new.policial_externo_id)::text
      where tg_op in ('INSERT','UPDATE')
    ) people where person_key is not null order by person_key
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:'||v_person,0));
  end loop;

  if tg_op='DELETE' then
    if v_scale.status<>'aberta' then
      raise exception using errcode='P0001',message='ESCALA_FECHADA';
    end if;
    return old;
  end if;
  if new.status in ('voluntario','selecionado') and v_scale.status<>'aberta'
     and not (tg_op='UPDATE' and old.status='desistencia_solicitada' and new.status='selecionado') then
    raise exception using errcode='P0001',message='ESCALA_NAO_ABERTA';
  end if;
  if new.status='desistencia_solicitada'
     and not (tg_op='UPDATE' and old.status='selecionado' and v_scale.status='fechada') then
    raise exception using errcode='P0001',message='TRANSICAO_DESISTENCIA_INVALIDA';
  end if;

  if new.status='selecionado' then
    select count(*) into v_selected from public.drso_voluntarios x
    where x.escala_id=new.escala_id and x.status='selecionado'
      and (tg_op<>'UPDATE' or x.id<>old.id);
    if tg_op='UPDATE' and old.status='selecionado' and old.escala_id=new.escala_id
       and old.policial_id is not distinct from new.policial_id
       and old.policial_externo_id is not distinct from new.policial_externo_id then
      v_selected:=v_selected+1;
    end if;
    if v_selected>=v_scale.vagas then
      raise exception using errcode='P0001',message='VAGAS_PREENCHIDAS';
    end if;

    v_start:=v_scale.data_servico+v_scale.horario_inicio;
    v_end:=v_scale.data_servico+v_scale.horario_fim;
    if v_end<=v_start then v_end:=v_end+interval '1 day'; end if;
    if exists (
      select 1 from public.drso_voluntarios other_v
      join public.drso_escalas other_e on other_e.id=other_v.escala_id
      where other_v.status in ('selecionado','desistencia_solicitada')
        and other_v.escala_id<>new.escala_id
        and (other_v.policial_id=new.policial_id or other_v.policial_externo_id=new.policial_externo_id)
        and (tg_op<>'UPDATE' or other_v.id<>old.id)
        and (
          other_e.data_servico=v_scale.data_servico
          or (
            other_e.data_servico+other_e.horario_inicio<v_end
            and other_e.data_servico+other_e.horario_fim
              +case when other_e.horario_fim<=other_e.horario_inicio then interval '1 day' else interval '0 day' end>v_start
          )
        )
    ) then
      raise exception using errcode='P0001',message='CONFLITO_DRSO_NO_DIA';
    end if;
  end if;
  return new;
end;
$$;
alter function public.proteger_vinculo_drso_transacao_v1() owner to postgres;
revoke all on function public.proteger_vinculo_drso_transacao_v1() from public,anon,authenticated,service_role;

create or replace function public.proteger_fechamento_drso_transacao_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_person text; v_selected integer; v_start timestamp without time zone; v_end timestamp without time zone;
begin
  if old.status is not distinct from new.status or new.status<>'fechada' then return new; end if;
  select count(*) into v_selected from public.drso_voluntarios where escala_id=new.id and status='selecionado';
  if v_selected<>new.vagas then raise exception using errcode='P0001',message='QUANTIDADE_VAGAS_INCORRETA'; end if;
  for v_person in
    select distinct coalesce(policial_id,policial_externo_id)::text
    from public.drso_voluntarios where escala_id=new.id and status in ('selecionado','desistencia_solicitada')
    order by 1
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:'||v_person,0));
  end loop;
  v_start:=new.data_servico+new.horario_inicio;
  v_end:=new.data_servico+new.horario_fim;
  if v_end<=v_start then v_end:=v_end+interval '1 day'; end if;
  if exists (
    select 1 from public.drso_voluntarios a
    join public.drso_voluntarios b on b.status in ('selecionado','desistencia_solicitada') and b.escala_id<>new.id
      and (a.policial_id=b.policial_id or a.policial_externo_id=b.policial_externo_id)
    join public.drso_escalas e on e.id=b.escala_id
    where a.escala_id=new.id and a.status in ('selecionado','desistencia_solicitada')
      and (e.data_servico=new.data_servico or (
        e.data_servico+e.horario_inicio<v_end
        and e.data_servico+e.horario_fim
          +case when e.horario_fim<=e.horario_inicio then interval '1 day' else interval '0 day' end>v_start
      ))
  ) then raise exception using errcode='P0001',message='CONFLITO_DRSO_NO_DIA'; end if;
  return new;
end;
$$;
alter function public.proteger_fechamento_drso_transacao_v1() owner to postgres;
revoke all on function public.proteger_fechamento_drso_transacao_v1() from public,anon,authenticated,service_role;

create or replace function public.proteger_edicao_data_drso_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_person text; v_start timestamp without time zone; v_end timestamp without time zone;
begin
  if new.data_servico is not distinct from old.data_servico
     and new.horario_inicio is not distinct from old.horario_inicio
     and new.horario_fim is not distinct from old.horario_fim then return new; end if;
  for v_person in
    select distinct coalesce(policial_id,policial_externo_id)::text
    from public.drso_voluntarios
    where escala_id=new.id and status in ('selecionado','desistencia_solicitada')
      and (policial_id is not null or policial_externo_id is not null)
    order by 1
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:'||v_person,0));
  end loop;
  v_start:=new.data_servico+new.horario_inicio;
  v_end:=new.data_servico+new.horario_fim;
  if v_end<=v_start then v_end:=v_end+interval '1 day'; end if;
  if exists (
    select 1 from public.drso_voluntarios current_v
    join public.drso_voluntarios other_v on other_v.status in ('selecionado','desistencia_solicitada')
      and other_v.escala_id<>new.id
      and (other_v.policial_id=current_v.policial_id or other_v.policial_externo_id=current_v.policial_externo_id)
    join public.drso_escalas other_e on other_e.id=other_v.escala_id
    where current_v.escala_id=new.id and current_v.status in ('selecionado','desistencia_solicitada')
      and (other_e.data_servico=new.data_servico or (
        other_e.data_servico+other_e.horario_inicio<v_end
        and other_e.data_servico+other_e.horario_fim
          +case when other_e.horario_fim<=other_e.horario_inicio then interval '1 day' else interval '0 day' end>v_start
      ))
  ) then raise exception using errcode='P0001',message='CONFLITO_DRSO_NO_DIA'; end if;
  return new;
end;
$$;
alter function public.proteger_edicao_data_drso_v1() owner to postgres;
revoke all on function public.proteger_edicao_data_drso_v1() from public,anon,authenticated,service_role;
drop trigger if exists drso_escala_data_guard_v1 on public.drso_escalas;
create trigger drso_escala_data_guard_v1
before update of data_servico,horario_inicio,horario_fim on public.drso_escalas
for each row execute function public.proteger_edicao_data_drso_v1();

create function public.sincronizar_drso_selecao_diaria_data_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
begin
  if new.data_servico is distinct from old.data_servico then
    update public.drso_selecoes_diarias
       set data_servico=new.data_servico
     where escala_id=new.id and data_servico is distinct from new.data_servico;
  end if;
  return new;
exception when unique_violation then
  raise exception using errcode='P0001',message='CONFLITO_DRSO_NO_DIA';
end;
$$;
alter function public.sincronizar_drso_selecao_diaria_data_v1() owner to postgres;
revoke all on function public.sincronizar_drso_selecao_diaria_data_v1() from public,anon,authenticated,service_role;
create trigger drso_selecao_diaria_data_sync_v1
after update of data_servico on public.drso_escalas
for each row execute function public.sincronizar_drso_selecao_diaria_data_v1();

commit;
