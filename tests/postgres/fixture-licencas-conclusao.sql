-- Fixture local sintética para as sete migrations do módulo Licenças.
-- Não representa integralmente os serviços gerenciados do Supabase Storage.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create table public.policiais (
  id uuid primary key,
  role text not null,
  unidade text,
  is_master boolean not null default false
);

insert into public.policiais (id, role, unidade, is_master) values
  ('10000000-0000-4000-8000-000000000001', 'p1', 'A', false),
  ('10000000-0000-4000-8000-000000000002', 'master', 'A', false),
  ('10000000-0000-4000-8000-000000000003', 'p1_escalante_servico_ordinario', 'A', false),
  ('10000000-0000-4000-8000-000000000004', 'policial', 'A', false),
  ('10000000-0000-4000-8000-000000000005', 'policial', 'A', false);

-- Dependências estruturais da central existente. São placeholders locais;
-- nenhuma migration ou dado de Permutas/Banco de Horas é aplicado nesta suíte.
create table public.permutas_servico (id uuid primary key);
create table public.banco_horas_solicitacoes (id uuid primary key);
create table public.permutas_servico_escala (id uuid primary key);
create table public.notificacoes_internas (
  id uuid primary key default gen_random_uuid(),
  destinatario_id uuid not null references public.policiais(id) on delete restrict,
  permuta_id uuid references public.permutas_servico(id) on delete restrict,
  tipo text not null check (tipo in (
    'PERMUTA_RECEBIDA','PERMUTA_AGUARDANDO_ANALISE','PERMUTA_DEFERIDA','PERMUTA_INDEFERIDA','PERMUTA_CANCELADA',
    'BANCO_HORAS_NOVA','BANCO_HORAS_DEFERIDA','BANCO_HORAS_INDEFERIDA',
    'PERMUTA_ESCALA_APLICADA','PERMUTA_ESCALA_REABERTA','PERMUTA_ESCALA_REVISAO_CONCLUIDA'
  )),
  mensagem_disponivel boolean not null default false,
  criado_em timestamptz not null default clock_timestamp(),
  lida_em timestamptz,
  banco_horas_solicitacao_id uuid references public.banco_horas_solicitacoes(id) on delete restrict,
  escala_id uuid references public.permutas_servico_escala(id) on delete restrict,
  evento_chave text,
  constraint notificacoes_internas_referencia_exclusiva_check
    check ((permuta_id is not null) <> (banco_horas_solicitacao_id is not null))
);
create unique index notificacoes_internas_evento_uidx
  on public.notificacoes_internas(destinatario_id, evento_chave) where evento_chave is not null;
alter table public.notificacoes_internas enable row level security;
revoke all on public.notificacoes_internas from public, anon, authenticated, service_role;
grant select on public.notificacoes_internas to service_role;
grant update (lida_em) on public.notificacoes_internas to service_role;

create table public.licencas_test_results (
  check_name text primary key,
  outcome text not null,
  observed text not null
);

create schema storage;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null references storage.buckets(id),
  name text not null
);
alter table storage.objects enable row level security;
create policy storage_fixture_allow_all
on storage.objects as permissive for all to anon, authenticated
using (true) with check (true);
grant usage on schema storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;

