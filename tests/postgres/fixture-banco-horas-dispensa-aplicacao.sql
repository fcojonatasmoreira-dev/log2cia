\set ON_ERROR_STOP on

do $$ begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
alter role service_role bypassrls;
grant usage on schema public to anon, authenticated, service_role;

create table public.policiais (
  id uuid primary key,
  unidade text not null,
  role text not null
);
insert into public.policiais (id, unidade, role) values
  ('10000000-0000-4000-8000-000000000001', 'UNIDADE SINTÉTICA', 'oficial'),
  ('10000000-0000-4000-8000-000000000002', 'UNIDADE SINTÉTICA', 'p1'),
  ('10000000-0000-4000-8000-000000000003', 'UNIDADE SINTÉTICA', 'master');

create table public.banco_horas_solicitacoes (
  id uuid primary key,
  policial_id uuid not null references public.policiais(id) on delete restrict,
  tipo text not null,
  status text not null,
  data_servico date,
  turno text,
  analisada_por uuid references public.policiais(id) on delete restrict,
  analisada_em timestamptz,
  parecer text,
  saldo_horas numeric not null default 0,
  saldo_folgas integer not null default 0
);
alter table public.banco_horas_solicitacoes enable row level security;
revoke all on public.banco_horas_solicitacoes from public, anon, authenticated, service_role;
grant select, update on public.banco_horas_solicitacoes to service_role;

insert into public.banco_horas_solicitacoes
  (id,policial_id,tipo,status,data_servico,turno,analisada_por,analisada_em,parecer,saldo_horas,saldo_folgas)
values
  ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','dispensa','deferida','2026-12-22','A','10000000-0000-4000-8000-000000000001','2026-12-20 12:00:00+00','Autorização sintética',12,2),
  ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','dispensa','pendente','2026-12-23','B',null,null,null,12,2),
  ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','inclusao_horas','deferida','2026-12-24','C','10000000-0000-4000-8000-000000000001','2026-12-20 13:00:00+00','Aprovação sintética',12,2),
  ('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002','dispensa','deferida','2026-12-25','A','10000000-0000-4000-8000-000000000001','2026-12-20 14:00:00+00','Outra autorização sintética',12,2);
