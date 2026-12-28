create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create table public.policiais(id uuid primary key, status text not null default 'ativo', nome_guerra text, posto_graduacao text);
create table public.drso_policiais_externos(id uuid primary key, ativo boolean not null default true, tipo text not null default 'policial');
create table public.drso_escalas(
 id uuid primary key, data_servico date not null, horario_inicio time not null, horario_fim time not null,
 vagas integer not null check(vagas>0), status text not null default 'aberta', regras jsonb not null default '{}',
 fechada_em timestamptz, fechada_por uuid references public.policiais(id)
);
create table public.drso_voluntarios(
 id uuid primary key default gen_random_uuid(), escala_id uuid not null references public.drso_escalas(id),
 policial_id uuid references public.policiais(id), policial_externo_id uuid references public.drso_policiais_externos(id),
 status text not null default 'voluntario', origem text not null default 'voluntariado', funcao text,
 criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now(),
 constraint drso_v_pessoa_ck check ((policial_id is not null) <> (policial_externo_id is not null)),
 constraint drso_v_local_uk unique(escala_id,policial_id), constraint drso_v_ext_uk unique(escala_id,policial_externo_id)
);
grant select,insert,update,delete on public.drso_voluntarios to service_role;
insert into public.policiais(id,nome_guerra) values
 ('10000000-0000-4000-8000-000000000001','Teste Um'),
 ('10000000-0000-4000-8000-000000000002','Teste Dois');
insert into public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas,regras) values
 ('20000000-0000-4000-8000-000000000001',date '2020-01-01',time '06:00',time '12:00',1,'{}'),
 ('20000000-0000-4000-8000-000000000002',date '2020-01-01',time '10:00',time '16:00',1,'{"compulsoria":true}'),
 ('20000000-0000-4000-8000-000000000003',date '2020-01-01',time '07:00',time '09:00',1,'{}'),
 ('20000000-0000-4000-8000-000000000004',date '2030-01-01',time '06:00',time '12:00',1,'{}');
insert into public.drso_voluntarios(escala_id,policial_id,status)
values ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','selecionado');
