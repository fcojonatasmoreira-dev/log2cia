-- Registro administrativo da aplicação de dispensas autorizadas na escala.
-- A decisão original do Banco de Horas não é alterada; apenas se registra
-- a confirmação do escalante na própria solicitação, com ator e horário.
begin;

do $$
declare
  v_relacao oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_policiais oid := pg_catalog.to_regclass('public.policiais');
begin
  if v_relacao is null or v_policiais is null then
    raise exception 'Pré-condições ausentes para registrar a aplicação de dispensas.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = v_relacao and attname = 'id' and atttypid = 'pg_catalog.uuid'::pg_catalog.regtype
      and attnotnull and not attisdropped
  ) or not exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = v_relacao and attname = 'policial_id' and atttypid = 'pg_catalog.uuid'::pg_catalog.regtype
      and not attisdropped
  ) or not exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = v_relacao and attname = 'tipo' and atttypid = 'pg_catalog.text'::pg_catalog.regtype
      and not attisdropped
  ) or not exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = v_relacao and attname = 'status' and atttypid = 'pg_catalog.text'::pg_catalog.regtype
      and not attisdropped
  ) or not exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = v_policiais and attname = 'id' and atttypid = 'pg_catalog.uuid'::pg_catalog.regtype
      and attnotnull and not attisdropped
  ) then
    raise exception 'Schema incompatível para a aplicação de dispensas.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = v_policiais and c.contype = 'p'
      and c.conkey = array[(select a.attnum from pg_catalog.pg_attribute a where a.attrelid = v_policiais and a.attname = 'id' and not a.attisdropped)]::smallint[]
  ) then
    raise exception 'policiais.id precisa permanecer como chave primária UUID.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = v_relacao and c.contype = 'p'
      and c.conkey = array[(select a.attnum from pg_catalog.pg_attribute a where a.attrelid = v_relacao and a.attname = 'id' and not a.attisdropped)]::smallint[]
  ) then
    raise exception 'banco_horas_solicitacoes.id precisa permanecer como chave primária UUID.';
  end if;
  if exists (select 1 from pg_catalog.pg_attribute where attrelid = v_relacao and attname in ('aplicacao_escala_status','aplicacao_escala_por','aplicacao_escala_em') and not attisdropped)
    or pg_catalog.to_regprocedure('public.banco_horas_dispensa_aplicacao_escala_estado_v1()') is not null
    or exists (select 1 from pg_catalog.pg_trigger where tgrelid = v_relacao and tgname = 'banco_horas_dispensa_aplicacao_escala_estado_v1' and not tgisinternal) then
    raise exception 'Objetos de aplicação de dispensa já existem; revisar antes de prosseguir.';
  end if;
  if not pg_catalog.has_table_privilege('service_role', v_relacao, 'SELECT')
    or not pg_catalog.has_table_privilege('service_role', v_relacao, 'UPDATE') then
    raise exception 'service_role precisa manter SELECT e UPDATE na tabela de solicitações.';
  end if;
  if pg_catalog.has_table_privilege('anon', v_relacao, 'SELECT')
    or pg_catalog.has_table_privilege('anon', v_relacao, 'INSERT')
    or pg_catalog.has_table_privilege('anon', v_relacao, 'UPDATE')
    or pg_catalog.has_table_privilege('anon', v_relacao, 'DELETE')
    or pg_catalog.has_table_privilege('authenticated', v_relacao, 'SELECT')
    or pg_catalog.has_table_privilege('authenticated', v_relacao, 'INSERT')
    or pg_catalog.has_table_privilege('authenticated', v_relacao, 'UPDATE')
    or pg_catalog.has_table_privilege('authenticated', v_relacao, 'DELETE') then
    raise exception 'A tabela possui acesso direto para anon/authenticated; revisar ACL antes da migration.';
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role' and rolbypassrls) then
    raise exception 'service_role precisa manter BYPASSRLS para a API administrativa existente.';
  end if;
end;
$$;

alter table public.banco_horas_solicitacoes
  add column aplicacao_escala_status text,
  add column aplicacao_escala_por uuid,
  add column aplicacao_escala_em timestamptz;

alter table public.banco_horas_solicitacoes
  add constraint banco_horas_solicitacoes_aplicacao_escala_por_fkey
    foreign key (aplicacao_escala_por) references public.policiais(id) on delete restrict,
  add constraint banco_horas_solicitacoes_aplicacao_escala_estado_check
    check (
      (aplicacao_escala_status is null and aplicacao_escala_por is null and aplicacao_escala_em is null)
      or (aplicacao_escala_status = 'PENDENTE_NA_ESCALA' and aplicacao_escala_por is null and aplicacao_escala_em is null)
      or (aplicacao_escala_status = 'APLICADA_NA_ESCALA' and aplicacao_escala_por is not null and aplicacao_escala_em is not null)
    );

update public.banco_horas_solicitacoes
set aplicacao_escala_status = 'PENDENTE_NA_ESCALA'
where tipo = 'dispensa' and status = 'deferida';

create function public.banco_horas_dispensa_aplicacao_escala_estado_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and old.aplicacao_escala_status = 'APLICADA_NA_ESCALA'
    and (new.aplicacao_escala_status, new.aplicacao_escala_por, new.aplicacao_escala_em)
      is distinct from (old.aplicacao_escala_status, old.aplicacao_escala_por, old.aplicacao_escala_em) then
    raise exception using errcode = '23514', message = 'A confirmação de aplicação da dispensa não pode ser substituída.';
  end if;
  if new.tipo = 'dispensa' and new.status = 'deferida' and new.aplicacao_escala_status is null then
    new.aplicacao_escala_status := 'PENDENTE_NA_ESCALA';
    new.aplicacao_escala_por := null;
    new.aplicacao_escala_em := null;
  end if;
  return new;
end;
$$;
revoke all on function public.banco_horas_dispensa_aplicacao_escala_estado_v1() from public, anon, authenticated;
grant execute on function public.banco_horas_dispensa_aplicacao_escala_estado_v1() to service_role;

create trigger banco_horas_dispensa_aplicacao_escala_estado_v1
before insert or update of tipo, status, aplicacao_escala_status, aplicacao_escala_por, aplicacao_escala_em
on public.banco_horas_solicitacoes
for each row execute function public.banco_horas_dispensa_aplicacao_escala_estado_v1();

comment on column public.banco_horas_solicitacoes.aplicacao_escala_status is
  'Confirmação administrativa da aplicação da dispensa autorizada na escala; não altera a decisão do Banco de Horas.';
comment on column public.banco_horas_solicitacoes.aplicacao_escala_por is
  'UUID do escalante que confirmou a aplicação; distinto de analisada_por.';
comment on column public.banco_horas_solicitacoes.aplicacao_escala_em is
  'Data/hora da confirmação da aplicação na escala.';

commit;
