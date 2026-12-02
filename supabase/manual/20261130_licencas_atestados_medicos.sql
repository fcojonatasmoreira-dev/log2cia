-- Licenças e Atestados Médicos — Etapa 2A.
-- Migration manual. Não executar sem revisar o schema remoto e os pré-requisitos.
begin;

do $$
declare
  v_id_attnum smallint;
  v_role_type oid;
  v_buckets_colunas integer;
begin
  if current_setting('server_version_num')::integer < 130000 then
    raise exception 'Pré-condição ausente: PostgreSQL 13 ou superior';
  end if;
  if to_regclass('public.policiais') is null then
    raise exception 'Pré-condição ausente: public.policiais';
  end if;
  select a.attnum into v_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = 'public.policiais'::regclass
    and a.attname = 'id' and a.atttypid = 'pg_catalog.uuid'::regtype
    and a.attnum > 0 and not a.attisdropped;
  if v_id_attnum is null or not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = 'public.policiais'::regclass
      and c.contype in ('p', 'u')
      and c.conkey = array[v_id_attnum]::smallint[]
  ) then
    raise exception 'Pré-condição incompatível: public.policiais.id deve ser UUID com chave primária ou restrição UNIQUE simples';
  end if;
  select a.atttypid into v_role_type
  from pg_catalog.pg_attribute a
  where a.attrelid = 'public.policiais'::regclass
    and a.attname = 'role' and a.attnum > 0 and not a.attisdropped;
  if v_role_type is null or v_role_type not in ('pg_catalog.text'::regtype, 'pg_catalog.varchar'::regtype) then
    raise exception 'Pré-condição incompatível: public.policiais.role deve ser text ou varchar';
  end if;
  if to_regprocedure('public.licencas_operar_v1(text,uuid,jsonb)') is not null
     or to_regclass('public.licencas_registros') is not null
     or to_regclass('public.licencas_dados_restritos') is not null
     or to_regclass('public.licencas_anexos') is not null
     or to_regclass('public.licencas_periodos') is not null
     or to_regclass('public.licencas_pericias') is not null
     or to_regclass('public.licencas_eventos') is not null then
    raise exception 'Colisão: objetos licencas_* já existem; revisar manualmente';
  end if;
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception 'Pré-condição ausente: Supabase Storage';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_class c
    where c.oid = 'storage.objects'::regclass and c.relrowsecurity
  ) then
    raise exception 'Pré-condição insegura: RLS precisa estar habilitado em storage.objects';
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role' and rolbypassrls) then
    raise exception 'Pré-condição insegura: service_role precisa existir e possuir BYPASSRLS para o gateway';
  end if;
  select count(distinct a.attname) into v_buckets_colunas
  from pg_catalog.pg_attribute a
  where a.attrelid = 'storage.buckets'::regclass
    and a.attnum > 0 and not a.attisdropped
    and a.attname in ('id', 'name', 'public', 'file_size_limit', 'allowed_mime_types');
  if v_buckets_colunas <> 5 or not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'storage.objects'::regclass and a.attname = 'bucket_id'
      and a.attnum > 0 and not a.attisdropped
  ) then
    raise exception 'Pré-condição incompatível: colunas esperadas do Supabase Storage não encontradas';
  end if;
  if exists (select 1 from storage.buckets where id = 'licencas-medicas') then
    raise exception 'Bucket licencas-medicas já existe; revisar configuração e objetos manualmente';
  end if;
  if exists (select 1 from pg_catalog.pg_policies
      where schemaname = 'storage' and tablename = 'objects'
        and policyname = 'licencas_medicas_sem_acesso_direto') then
    raise exception 'Policy licencas_medicas_sem_acesso_direto já existe; revisar manualmente';
  end if;
  if to_regclass('public.licencas_eventos_id_seq') is not null
     or to_regclass('public.licencas_registros_policial_inicio_idx') is not null
     or to_regclass('public.licencas_registros_estado_idx') is not null
     or to_regclass('public.licencas_pericias_registro_data_idx') is not null
     or to_regclass('public.licencas_eventos_registro_data_idx') is not null
     or to_regclass('public.licencas_anexos_registro_idx') is not null then
    raise exception 'Colisão: sequência ou índice licencas_* já existe; revisar manualmente';
  end if;
end;
$$;

create table public.licencas_registros (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  policial_id uuid not null references public.policiais(id),
  data_emissao date not null,
  data_inicio date not null,
  dias_prescritos integer not null check (dias_prescritos between 1 and 365),
  data_fim date generated always as (data_inicio + (dias_prescritos - 1)) stored,
  retorno_previsto date generated always as (data_inicio + dias_prescritos) stored,
  categoria text generated always as (case when dias_prescritos <= 3 then 'ATESTADO' else 'LTS' end) stored,
  origem text not null check (origem in ('DIGITAL_POLICIAL', 'PRESENCIAL_P1')),
  entrega_fisica_status text not null default 'PENDENTE' check (entrega_fisica_status in ('PENDENTE', 'RECEBIDA')),
  recebido_por uuid references public.policiais(id),
  recebido_em timestamptz,
  estado text not null default 'EM_ACOMPANHAMENTO' check (estado in ('EM_ACOMPANHAMENTO', 'CONCLUIDO', 'CANCELADO')),
  criado_por uuid not null references public.policiais(id),
  criado_em timestamptz not null default clock_timestamp(),
  atualizado_em timestamptz not null default clock_timestamp(),
  constraint licencas_recebimento_consistente check (
    (entrega_fisica_status = 'PENDENTE' and recebido_por is null and recebido_em is null)
    or (entrega_fisica_status = 'RECEBIDA' and recebido_por is not null and recebido_em is not null)
  )
);

create table public.licencas_dados_restritos (
  registro_id uuid primary key references public.licencas_registros(id),
  cid text check (cid is null or char_length(cid) <= 32),
  medico_nome text not null check (char_length(btrim(medico_nome)) between 1 and 180),
  crm_uf text not null check (crm_uf ~ '^[0-9]{1,12}/[A-Z]{2}$'),
  atualizado_por uuid not null references public.policiais(id),
  atualizado_em timestamptz not null default clock_timestamp()
);

create table public.licencas_periodos (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  registro_id uuid not null references public.licencas_registros(id),
  data_inicio date not null,
  data_fim date not null,
  retorno_previsto date generated always as (data_fim + 1) stored,
  origem text not null check (origem in ('INICIAL', 'PRORROGACAO', 'RETIFICACAO')),
  criado_por uuid not null references public.policiais(id),
  criado_em timestamptz not null default clock_timestamp(),
  check (data_fim >= data_inicio)
);

create table public.licencas_pericias (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  registro_id uuid not null references public.licencas_registros(id),
  data_hora timestamptz not null,
  local text not null check (char_length(btrim(local)) between 1 and 240),
  observacoes text check (observacoes is null or char_length(observacoes) <= 2000),
  estado text not null default 'AGENDADA' check (estado in ('AGENDADA', 'REALIZADA', 'FALTA', 'CANCELADA', 'REAGENDADA')),
  substitui_pericia_id uuid references public.licencas_pericias(id),
  criado_por uuid not null references public.policiais(id),
  criado_em timestamptz not null default clock_timestamp()
);

create table public.licencas_anexos (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  registro_id uuid not null references public.licencas_registros(id),
  objeto_path text not null unique,
  nome_original text not null check (char_length(nome_original) between 1 and 180),
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  tamanho_bytes integer not null check (tamanho_bytes between 1 and 5242880),
  sha256 text check (sha256 is null or sha256 ~ '^[a-f0-9]{64}$'),
  estado text not null default 'PENDENTE_VALIDACAO' check (estado in ('PENDENTE_VALIDACAO', 'VALIDADO', 'REJEITADO')),
  criado_por uuid not null references public.policiais(id),
  criado_em timestamptz not null default clock_timestamp(),
  validado_em timestamptz
);

create table public.licencas_eventos (
  id bigint generated always as identity primary key,
  registro_id uuid not null references public.licencas_registros(id),
  ator_id uuid not null references public.policiais(id),
  tipo text not null check (tipo in (
    'REGISTRO_CRIADO', 'ENTREGA_FISICA_RECEBIDA', 'PERIODO_ADICIONADO',
    'PERICIA_AGENDADA', 'PERICIA_REAGENDADA', 'PERICIA_REALIZADA',
    'PERICIA_FALTA', 'PERICIA_CANCELADA', 'ANEXO_RESERVADO', 'ANEXO_VALIDADO',
    'ANEXO_REJEITADO', 'ANEXO_URL_EMITIDA', 'ESTADO_ALTERADO'
  )),
  pericia_id uuid references public.licencas_pericias(id),
  anexo_id uuid references public.licencas_anexos(id),
  dados jsonb not null default '{}'::jsonb check (not (dados ?| array['cid', 'medico_nome', 'conteudo', 'url'])),
  criado_em timestamptz not null default clock_timestamp()
);

create index licencas_registros_policial_inicio_idx on public.licencas_registros(policial_id, data_inicio desc);
create index licencas_registros_estado_idx on public.licencas_registros(estado, data_inicio);
create index licencas_pericias_registro_data_idx on public.licencas_pericias(registro_id, data_hora desc);
create index licencas_eventos_registro_data_idx on public.licencas_eventos(registro_id, criado_em desc);
create index licencas_anexos_registro_idx on public.licencas_anexos(registro_id, criado_em);

alter table public.licencas_registros enable row level security;
alter table public.licencas_dados_restritos enable row level security;
alter table public.licencas_anexos enable row level security;
alter table public.licencas_periodos enable row level security;
alter table public.licencas_pericias enable row level security;
alter table public.licencas_eventos enable row level security;

revoke all on public.licencas_registros, public.licencas_dados_restritos,
  public.licencas_anexos, public.licencas_periodos, public.licencas_pericias,
  public.licencas_eventos from public, anon, authenticated, service_role;
grant select on public.licencas_registros, public.licencas_periodos,
  public.licencas_pericias, public.licencas_eventos to service_role;
grant select on public.licencas_dados_restritos, public.licencas_anexos to service_role;
revoke all on sequence public.licencas_eventos_id_seq from public, anon, authenticated, service_role;

-- Nenhum cliente autenticado/anon acessa diretamente este bucket. A API usa
-- signed upload capability de objeto único após conferir sessão e escopo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('licencas-medicas', 'licencas-medicas', false, 5242880,
  array['application/pdf', 'image/jpeg', 'image/png']);

create policy licencas_medicas_sem_acesso_direto
on storage.objects as restrictive for all to anon, authenticated
using (bucket_id <> 'licencas-medicas')
with check (bucket_id <> 'licencas-medicas');

-- A única superfície de mutação é a RPC do gateway. Ela revalida o perfil
-- ativo do ator mesmo que o handler já tenha validado o cookie.
create function public.licencas_operar_v1(p_acao text, p_ator_id uuid, p_dados jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_role text;
  v_is_master boolean;
  v_registro public.licencas_registros%rowtype;
  v_id uuid;
  v_pericia_id uuid;
  v_anexo_id uuid;
  v_data_inicio date;
  v_data_fim date;
  v_dias integer;
  v_tipo_evento text;
  v_estado text;
begin
  select lower(btrim(coalesce(p.role, ''))), coalesce((to_jsonb(p)->>'is_master')::boolean, false)
    into v_role, v_is_master from public.policiais p where p.id = p_ator_id;
  if not found then raise exception using errcode = '42501', message = 'Ator não autorizado.'; end if;
  if p_acao = 'anexo_url_emitida' then
    v_anexo_id := nullif(p_dados->>'anexo_id', '')::uuid;
    v_id := nullif(p_dados->>'registro_id', '')::uuid;
    select r.* into v_registro
    from public.licencas_registros r
    join public.licencas_anexos a on a.registro_id = r.id
    where r.id = v_id and a.id = v_anexo_id and a.estado = 'VALIDADO';
    if not found then raise exception using errcode = 'P0002', message = 'Documento não encontrado.'; end if;
    if v_role = 'p1_escalante_servico_ordinario'
      or (v_role = 'policial' and p_ator_id <> v_registro.policial_id)
      or (v_role not in ('policial', 'p1', 'oficial', 'master') and not v_is_master) then
      raise exception using errcode = '42501', message = 'Sem permissão para acessar este documento.';
    end if;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, anexo_id)
    values (v_id, p_ator_id, 'ANEXO_URL_EMITIDA', v_anexo_id);
    return jsonb_build_object('auditado', true);
  end if;
  if v_role = 'master' or v_is_master or v_role = 'p1_escalante_servico_ordinario' then
    raise exception using errcode = '42501', message = 'Perfil sem acesso a esta operação médica.';
  end if;
  if p_acao = 'criar' then
    v_id := nullif(p_dados->>'policial_id', '')::uuid;
    v_data_inicio := nullif(p_dados->>'data_inicio', '')::date;
    v_dias := nullif(p_dados->>'dias_prescritos', '')::integer;
    if p_dados->>'origem' = 'DIGITAL_POLICIAL' and (v_role not in ('policial', 'p1') or p_ator_id <> v_id) then
      raise exception using errcode = '42501', message = 'O envio digital deve ser do próprio policial.';
    end if;
    if p_dados->>'origem' = 'PRESENCIAL_P1' and v_role <> 'p1' then
      raise exception using errcode = '42501', message = 'Somente P1 pode registrar presencialmente.';
    end if;
    if v_dias is null or v_dias not between 1 and 365 or v_data_inicio is null then
      raise exception using errcode = '22023', message = 'Dados do afastamento inválidos.';
    end if;
    if p_dados->>'origem' not in ('DIGITAL_POLICIAL', 'PRESENCIAL_P1') then
      raise exception using errcode = '22023', message = 'Origem do registro inválida.';
    end if;
    insert into public.licencas_registros
      (policial_id, data_emissao, data_inicio, dias_prescritos, origem, criado_por,
       entrega_fisica_status, recebido_por, recebido_em)
    values (v_id, (p_dados->>'data_emissao')::date, v_data_inicio, v_dias, p_dados->>'origem', p_ator_id,
      case when p_dados->>'origem' = 'PRESENCIAL_P1' then 'RECEBIDA' else 'PENDENTE' end,
      case when p_dados->>'origem' = 'PRESENCIAL_P1' then p_ator_id else null end,
      case when p_dados->>'origem' = 'PRESENCIAL_P1' then clock_timestamp() else null end)
    returning * into v_registro;
    insert into public.licencas_dados_restritos (registro_id, cid, medico_nome, crm_uf, atualizado_por)
    values (v_registro.id, nullif(btrim(p_dados->>'cid'), ''), btrim(p_dados->>'medico_nome'), upper(replace(btrim(p_dados->>'crm_uf'), ' ', '')), p_ator_id);
    insert into public.licencas_periodos (registro_id, data_inicio, data_fim, origem, criado_por)
    values (v_registro.id, v_registro.data_inicio, v_registro.data_fim, 'INICIAL', p_ator_id);
    insert into public.licencas_eventos (registro_id, ator_id, tipo) values (v_registro.id, p_ator_id, 'REGISTRO_CRIADO');
    if v_registro.entrega_fisica_status = 'RECEBIDA' then
      insert into public.licencas_eventos (registro_id, ator_id, tipo) values (v_registro.id, p_ator_id, 'ENTREGA_FISICA_RECEBIDA');
    end if;
    return jsonb_build_object('id', v_registro.id, 'data_fim', v_registro.data_fim, 'retorno_previsto', v_registro.retorno_previsto, 'categoria', v_registro.categoria);
  end if;

  v_id := nullif(p_dados->>'registro_id', '')::uuid;
  select * into v_registro from public.licencas_registros where id = v_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Registro não encontrado.'; end if;

  if p_acao = 'receber' then
    if v_role <> 'p1' then raise exception using errcode = '42501', message = 'Somente P1 pode confirmar recebimento físico.'; end if;
    if v_registro.entrega_fisica_status <> 'PENDENTE' then raise exception using errcode = '40001', message = 'A entrega física já foi registrada.'; end if;
    update public.licencas_registros set entrega_fisica_status = 'RECEBIDA', recebido_por = p_ator_id,
      recebido_em = clock_timestamp(), atualizado_em = clock_timestamp() where id = v_id;
    insert into public.licencas_eventos (registro_id, ator_id, tipo) values (v_id, p_ator_id, 'ENTREGA_FISICA_RECEBIDA');
    return jsonb_build_object('id', v_id, 'entrega_fisica_status', 'RECEBIDA');
  elsif p_acao = 'periodo' then
    if v_role <> 'p1' then raise exception using errcode = '42501', message = 'Somente P1 pode registrar períodos.'; end if;
    v_data_inicio := (p_dados->>'data_inicio')::date;
    v_data_fim := (p_dados->>'data_fim')::date;
    if v_data_fim < v_data_inicio then raise exception using errcode = '22023', message = 'Período inválido.'; end if;
    insert into public.licencas_periodos (registro_id, data_inicio, data_fim, origem, criado_por)
    values (v_id, v_data_inicio, v_data_fim, p_dados->>'origem', p_ator_id) returning id into v_pericia_id;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, dados)
    values (v_id, p_ator_id, 'PERIODO_ADICIONADO', jsonb_build_object('periodo_id', v_pericia_id));
    return jsonb_build_object('periodo_id', v_pericia_id);
  elsif p_acao = 'pericia_agendar' then
    if v_role <> 'p1' or v_registro.categoria <> 'LTS' then raise exception using errcode = '42501', message = 'Operação de perícia não autorizada.'; end if;
    v_pericia_id := nullif(p_dados->>'substitui_pericia_id', '')::uuid;
    if v_pericia_id is not null then
      update public.licencas_pericias set estado = 'REAGENDADA' where id = v_pericia_id and registro_id = v_id and estado = 'AGENDADA';
      if not found then raise exception using errcode = '40001', message = 'Perícia anterior não está agendada.'; end if;
    end if;
    insert into public.licencas_pericias (registro_id, data_hora, local, observacoes, substitui_pericia_id, criado_por)
    values (v_id, (p_dados->>'data_hora')::timestamptz, btrim(p_dados->>'local'), nullif(p_dados->>'observacoes', ''), v_pericia_id, p_ator_id)
    returning id into v_pericia_id;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, pericia_id)
    values (v_id, p_ator_id, case when nullif(p_dados->>'substitui_pericia_id', '') is null then 'PERICIA_AGENDADA' else 'PERICIA_REAGENDADA' end, v_pericia_id);
    return jsonb_build_object('pericia_id', v_pericia_id);
  elsif p_acao = 'pericia_evento' then
    if v_role <> 'p1' then raise exception using errcode = '42501', message = 'Somente P1 pode atualizar perícias.'; end if;
    v_pericia_id := (p_dados->>'pericia_id')::uuid;
    v_estado := p_dados->>'estado';
    v_tipo_evento := case v_estado when 'REALIZADA' then 'PERICIA_REALIZADA' when 'FALTA' then 'PERICIA_FALTA' when 'CANCELADA' then 'PERICIA_CANCELADA' else null end;
    if v_tipo_evento is null then raise exception using errcode = '22023', message = 'Estado de perícia inválido.'; end if;
    update public.licencas_pericias set estado = v_estado where id = v_pericia_id and registro_id = v_id and estado = 'AGENDADA';
    if not found then raise exception using errcode = '40001', message = 'Perícia não está agendada.'; end if;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, pericia_id, dados)
    values (v_id, p_ator_id, v_tipo_evento, v_pericia_id, '{}'::jsonb);
    return jsonb_build_object('pericia_id', v_pericia_id, 'estado', v_estado);
  elsif p_acao = 'anexo_reservar' then
    if v_role <> 'p1' and (v_role <> 'policial' or p_ator_id <> v_registro.policial_id) then raise exception using errcode = '42501', message = 'Sem permissão para anexar a este registro.'; end if;
    if (select count(*) from public.licencas_anexos where registro_id = v_id) >= 3 then raise exception using errcode = '22023', message = 'O registro permite no máximo três anexos.'; end if;
    if (p_dados->>'tamanho_bytes')::integer not between 1 and 5242880
      or p_dados->>'mime_type' not in ('application/pdf', 'image/jpeg', 'image/png') then
      raise exception using errcode = '22023', message = 'Arquivo inválido.';
    end if;
    insert into public.licencas_anexos (registro_id, objeto_path, nome_original, mime_type, tamanho_bytes, criado_por)
    values (v_id, p_dados->>'objeto_path', p_dados->>'nome_original', p_dados->>'mime_type', (p_dados->>'tamanho_bytes')::integer, p_ator_id)
    returning id into v_anexo_id;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, anexo_id) values (v_id, p_ator_id, 'ANEXO_RESERVADO', v_anexo_id);
    return jsonb_build_object('anexo_id', v_anexo_id);
  elsif p_acao in ('anexo_validar', 'anexo_rejeitar') then
    if v_role <> 'p1' and (v_role <> 'policial' or p_ator_id <> v_registro.policial_id) then raise exception using errcode = '42501', message = 'Sem permissão para validar este anexo.'; end if;
    v_anexo_id := (p_dados->>'anexo_id')::uuid;
    v_estado := case when p_acao = 'anexo_validar' then 'VALIDADO' else 'REJEITADO' end;
    update public.licencas_anexos set estado = v_estado, sha256 = nullif(p_dados->>'sha256', ''), validado_em = clock_timestamp()
      where id = v_anexo_id and registro_id = v_id and estado = 'PENDENTE_VALIDACAO';
    if not found then raise exception using errcode = '40001', message = 'Anexo pendente não encontrado.'; end if;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, anexo_id) values (v_id, p_ator_id, case when v_estado = 'VALIDADO' then 'ANEXO_VALIDADO' else 'ANEXO_REJEITADO' end, v_anexo_id);
    return jsonb_build_object('anexo_id', v_anexo_id, 'estado', v_estado);
  end if;
  raise exception using errcode = '22023', message = 'Operação inválida.';
end;
$$;

revoke all on function public.licencas_operar_v1(text, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.licencas_operar_v1(text, uuid, jsonb) to service_role;

commit;
