-- Schema fictício mínimo compatível com a central após Permutas, Banco de
-- Horas e Controle de Escala. Executar somente em banco descartável vazio.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;

create table public.policiais (
  id uuid primary key,
  role text not null,
  unidade text,
  is_master boolean not null default false
);
create table public.permutas_servico (id uuid primary key);
create table public.banco_horas_solicitacoes (id uuid primary key);
create table public.permutas_servico_escala (id uuid primary key);

create table public.notificacoes_internas (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  destinatario_id uuid not null references public.policiais(id) on delete restrict,
  permuta_id uuid references public.permutas_servico(id) on delete restrict,
  tipo text not null check (tipo in (
    'PERMUTA_RECEBIDA','PERMUTA_AGUARDANDO_ANALISE','PERMUTA_DEFERIDA','PERMUTA_INDEFERIDA','PERMUTA_CANCELADA',
    'BANCO_HORAS_NOVA','BANCO_HORAS_DEFERIDA','BANCO_HORAS_INDEFERIDA',
    'PERMUTA_ESCALA_APLICADA','PERMUTA_ESCALA_REABERTA','PERMUTA_ESCALA_REVISAO_CONCLUIDA'
  )),
  mensagem_disponivel boolean not null default false,
  criado_em timestamptz not null default pg_catalog.clock_timestamp(),
  lida_em timestamptz,
  banco_horas_solicitacao_id uuid references public.banco_horas_solicitacoes(id) on delete restrict,
  escala_id uuid references public.permutas_servico_escala(id) on delete restrict,
  evento_chave text,
  constraint notificacoes_internas_referencia_exclusiva_check
    check ((permuta_id is not null) <> (banco_horas_solicitacao_id is not null))
);
create unique index notificacoes_internas_evento_uidx
  on public.notificacoes_internas (destinatario_id, evento_chave)
  where evento_chave is not null;
create unique index notificacoes_internas_legadas_uidx
  on public.notificacoes_internas (destinatario_id, permuta_id, tipo)
  where evento_chave is null;
create index notificacoes_internas_destinatario_data_idx
  on public.notificacoes_internas (destinatario_id, criado_em desc);
alter table public.notificacoes_internas enable row level security;
revoke all on public.notificacoes_internas from public, anon, authenticated, service_role;
grant select on public.notificacoes_internas to service_role;
grant update (lida_em) on public.notificacoes_internas to service_role;

create table public.licencas_registros (
  id uuid primary key,
  policial_id uuid not null references public.policiais(id) on delete restrict,
  categoria text not null check (categoria in ('ATESTADO','LTS')),
  entrega_fisica_status text not null check (entrega_fisica_status in ('PENDENTE','RECEBIDA'))
);
create table public.licencas_pericias (
  id uuid primary key,
  registro_id uuid not null references public.licencas_registros(id) on delete restrict,
  estado text not null check (estado in ('AGENDADA','REALIZADA','FALTA','CANCELADA','REAGENDADA'))
);
create table public.licencas_eventos (
  id bigint generated always as identity primary key,
  registro_id uuid not null references public.licencas_registros(id) on delete restrict,
  tipo text not null,
  dados jsonb not null default '{}'::jsonb,
  pericia_id uuid references public.licencas_pericias(id) on delete restrict
);
alter table public.licencas_eventos enable row level security;
alter role service_role bypassrls;
grant insert on public.licencas_eventos to service_role;

-- A migration verifica ação versionada, SECURITY DEFINER, search_path e ACL.
create function public.licencas_operar_v1(p_acao text, p_ator_id uuid, p_dados jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_acao in ('pericia_agendar_v2','pericia_evento_v2') then
    return pg_catalog.jsonb_build_object('ok', true);
  end if;
  raise exception 'Operação inválida';
end;
$$;
revoke all on function public.licencas_operar_v1(text,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.licencas_operar_v1(text,uuid,jsonb) to service_role;

insert into public.policiais (id, role, unidade, is_master) values
  ('10000000-0000-4000-8000-000000000001','policial','A',false),
  ('10000000-0000-4000-8000-000000000002','p1','A',false),
  ('10000000-0000-4000-8000-000000000003','p1','B',false),
  ('10000000-0000-4000-8000-000000000004','p1',null,false),
  ('10000000-0000-4000-8000-000000000005','oficial','B',false),
  ('10000000-0000-4000-8000-000000000006','master','B',false),
  ('10000000-0000-4000-8000-000000000007','policial','B',true),
  ('10000000-0000-4000-8000-000000000008','policial','B',false),
  ('10000000-0000-4000-8000-000000000009','p1_escalante_servico_ordinario','B',true);

insert into public.permutas_servico values ('20000000-0000-4000-8000-000000000001');
insert into public.banco_horas_solicitacoes values ('30000000-0000-4000-8000-000000000001');
insert into public.notificacoes_internas (destinatario_id,permuta_id,tipo)
values ('10000000-0000-4000-8000-000000000008','20000000-0000-4000-8000-000000000001','PERMUTA_RECEBIDA');
insert into public.notificacoes_internas (destinatario_id,banco_horas_solicitacao_id,tipo)
values ('10000000-0000-4000-8000-000000000008','30000000-0000-4000-8000-000000000001','BANCO_HORAS_NOVA');
