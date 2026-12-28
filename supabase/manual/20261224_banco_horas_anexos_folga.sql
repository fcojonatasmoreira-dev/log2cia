-- Preparação manual de anexos privados para solicitações de inclusão de horas.
-- Não aplicar sem conferir as pré-condições no banco de destino.
begin;

-- As instalações com a infraestrutura anterior são adotadas sem recriar
-- tabela/função/bucket nem reescrever ACLs ou políticas já existentes.
select case when (
  to_regclass('public.banco_horas_solicitacao_anexos') is not null
  and to_regprocedure('public.banco_horas_validar_anexo_pendente_v1()') is not null
  and exists (select 1 from storage.buckets where id='banco-horas-comprovantes')
) then 'true' else 'false' end as bh_anexos_legados_completos \gset

do $$
declare
  v_solicitacoes oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_policiais oid := pg_catalog.to_regclass('public.policiais');
  v_service_role oid := (select oid from pg_catalog.pg_roles where rolname = 'service_role');
  v_anon_role oid := (select oid from pg_catalog.pg_roles where rolname = 'anon');
  v_authenticated_role oid := (select oid from pg_catalog.pg_roles where rolname = 'authenticated');
  v_attnum smallint;
  v_solicitacao_pol_attnum smallint;
  v_policial_id_attnum smallint;
begin
  if v_solicitacoes is null or v_policiais is null then
    raise exception 'Pré-condição ausente: public.banco_horas_solicitacoes e public.policiais precisam existir.';
  end if;
  if (pg_catalog.to_regclass('public.banco_horas_solicitacao_anexos') is not null)
     <> (pg_catalog.to_regprocedure('public.banco_horas_validar_anexo_pendente_v1()') is not null)
     or (pg_catalog.to_regclass('public.banco_horas_solicitacao_anexos') is not null)
     <> exists (select 1 from storage.buckets where id='banco-horas-comprovantes') then
    raise exception 'Revisão manual: infraestrutura de anexos incompleta; nenhum objeto será recriado.';
  end if;
  if v_service_role is null or v_anon_role is null or v_authenticated_role is null
     or not (select rolbypassrls from pg_catalog.pg_roles where oid = v_service_role) then
    raise exception 'Pré-condição incompatível: roles anon, authenticated e service_role (BYPASSRLS) são necessárias.';
  end if;
  select attnum into v_solicitacao_pol_attnum from pg_catalog.pg_attribute where attrelid = v_solicitacoes and attname = 'policial_id' and atttypid = 'uuid'::regtype and not attisdropped;
  select attnum into v_policial_id_attnum from pg_catalog.pg_attribute where attrelid = v_policiais and attname = 'id' and atttypid = 'uuid'::regtype and not attisdropped;
  if not exists (select 1 from pg_catalog.pg_attribute where attrelid = v_solicitacoes and attname = 'id' and atttypid = 'uuid'::regtype and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute where attrelid = v_solicitacoes and attname = 'policial_id' and atttypid = 'uuid'::regtype and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute where attrelid = v_solicitacoes and attname = 'tipo' and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute where attrelid = v_solicitacoes and attname = 'status' and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_constraint where conrelid = v_solicitacoes and contype in ('p','u') and convalidated and conkey = array[(select attnum from pg_catalog.pg_attribute where attrelid = v_solicitacoes and attname = 'id')]::smallint[]) then
    raise exception 'Pré-condição incompatível: confirme UUID/PK de id, UUID de policial_id e colunas tipo/status.';
  end if;
  if not (select relrowsecurity from pg_catalog.pg_class where oid = v_solicitacoes)
     or not exists (
       select 1 from pg_catalog.pg_constraint
       where conrelid = v_solicitacoes and contype = 'f' and convalidated
         and conkey = array[v_solicitacao_pol_attnum]::smallint[]
         and confrelid = v_policiais and confkey = array[v_policial_id_attnum]::smallint[]
     ) then
    raise exception 'Pré-condição insegura: tabela de solicitações deve manter RLS e FK de policial_id para policiais.id.';
  end if;
  if not pg_catalog.has_table_privilege(v_service_role, v_solicitacoes, 'SELECT')
     or not pg_catalog.has_any_column_privilege(v_service_role, v_solicitacoes, 'UPDATE') then
    raise exception 'Pré-condição incompatível: service_role precisa de SELECT e UPDATE em alguma coluna de banco_horas_solicitacoes para o trigger bloquear a linha durante a validação do upload.';
  end if;
  select attnum into v_attnum from pg_catalog.pg_attribute where attrelid = v_policiais and attname = 'id' and atttypid = 'uuid'::regtype and not attisdropped;
  if v_attnum is null or not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = v_policiais and contype in ('p','u') and convalidated and conkey = array[v_attnum]::smallint[]
  ) then
    raise exception 'Pré-condição incompatível: public.policiais.id precisa ser UUID com chave única/primária.';
  end if;
  if pg_catalog.to_regclass('storage.buckets') is null or pg_catalog.to_regclass('storage.objects') is null
     or not (select relrowsecurity from pg_catalog.pg_class where oid = 'storage.objects'::regclass) then
    raise exception 'Pré-condição insegura: Storage deve existir e storage.objects deve ter RLS habilitado.';
  end if;
  if not exists (select 1 from pg_catalog.pg_attribute where attrelid = 'storage.buckets'::regclass and attname = 'file_size_limit' and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute where attrelid = 'storage.buckets'::regclass and attname = 'allowed_mime_types' and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute where attrelid = 'storage.buckets'::regclass and attname = 'public' and not attisdropped) then
    raise exception 'Pré-condição incompatível: esquema de storage.buckets não contém file_size_limit, allowed_mime_types e public.';
  end if;
  if exists (select 1 from storage.buckets where id='banco-horas-comprovantes'
      and (name <> 'banco-horas-comprovantes' or public is distinct from false
        or file_size_limit is distinct from 5242880
        or allowed_mime_types is distinct from array['application/pdf','image/jpeg','image/png']::text[])) then
    raise exception 'Revisão manual: configuração existente do bucket incompatível; nenhuma alteração aplicada.';
  end if;
  if exists (select 1 from pg_catalog.pg_policy where polrelid = 'storage.objects'::regclass and polname = 'banco_horas_comprovantes_deny_direct_client'
      and (polpermissive or polcmd <> '*'
        or pg_catalog.cardinality(polroles)<>2
        or not polroles @> array[(select oid from pg_catalog.pg_roles where rolname='anon'),(select oid from pg_catalog.pg_roles where rolname='authenticated')]::oid[]
        or pg_catalog.regexp_replace(pg_catalog.pg_get_expr(polqual,polrelid),'::text|[()[:space:]]','','g') is distinct from 'bucket_id<>''banco-horas-comprovantes'''
        or pg_catalog.regexp_replace(pg_catalog.pg_get_expr(polwithcheck,polrelid),'::text|[()[:space:]]','','g') is distinct from 'bucket_id<>''banco-horas-comprovantes''')) then
    raise exception 'Revisão manual: policy existente de comprovantes incompatível.';
  end if;
  if pg_catalog.to_regclass('public.banco_horas_solicitacao_anexos') is not null then
    if not (select relrowsecurity from pg_catalog.pg_class where oid='public.banco_horas_solicitacao_anexos'::regclass)
       or not pg_catalog.has_table_privilege('service_role','public.banco_horas_solicitacao_anexos','SELECT')
       or not pg_catalog.has_table_privilege('service_role','public.banco_horas_solicitacao_anexos','INSERT')
       or not pg_catalog.has_any_column_privilege('service_role','public.banco_horas_solicitacao_anexos','UPDATE')
       or pg_catalog.has_table_privilege('service_role','public.banco_horas_solicitacao_anexos','DELETE')
       or pg_catalog.has_table_privilege('anon','public.banco_horas_solicitacao_anexos','SELECT')
       or pg_catalog.has_table_privilege('authenticated','public.banco_horas_solicitacao_anexos','SELECT') then
      raise exception 'Revisão manual: RLS, trigger ou ACL da infraestrutura existente incompatível.';
    end if;
    if not exists (select 1 from pg_catalog.pg_attribute where attrelid='public.banco_horas_solicitacao_anexos'::regclass and attname='objeto_path' and atttypid='text'::regtype and not attisdropped)
       or not exists (select 1 from pg_catalog.pg_attribute where attrelid='public.banco_horas_solicitacao_anexos'::regclass and attname='solicitacao_id' and atttypid='uuid'::regtype and not attisdropped)
       or not exists (select 1 from pg_catalog.pg_constraint c where c.conrelid='public.banco_horas_solicitacao_anexos'::regclass and c.contype='f' and c.convalidated and c.conkey=array[(select attnum from pg_catalog.pg_attribute where attrelid=c.conrelid and attname='solicitacao_id')]::smallint[] and c.confrelid='public.banco_horas_solicitacoes'::regclass and c.confkey=array[(select attnum from pg_catalog.pg_attribute where attrelid=c.confrelid and attname='id')]::smallint[]) then
      raise exception 'Revisão manual: schema ou vínculos históricos da tabela de anexos incompatíveis.';
    end if;
    if exists (select 1 from (values
        ('id','uuid'::regtype),('solicitacao_id','uuid'::regtype),('objeto_path','text'::regtype),
        ('nome_arquivo','text'::regtype),('mime_type','text'::regtype),('tamanho_bytes','integer'::regtype),
        ('sha256','text'::regtype),('upload_token_expira_em','timestamp with time zone'::regtype),('estado','text'::regtype),
        ('criado_por','uuid'::regtype),('criado_em','timestamp with time zone'::regtype),('atualizado_em','timestamp with time zone'::regtype)
      ) expected(column_name,column_type)
      where not exists (select 1 from pg_catalog.pg_attribute a where a.attrelid='public.banco_horas_solicitacao_anexos'::regclass and a.attname=expected.column_name and a.atttypid=expected.column_type and not a.attisdropped))
       or not exists(select 1 from pg_catalog.pg_index i where i.indrelid='public.banco_horas_solicitacao_anexos'::regclass and i.indisunique and i.indpred is null and i.indnkeyatts=1 and pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='solicitacao_id')
       or not exists(select 1 from pg_catalog.pg_index i where i.indrelid='public.banco_horas_solicitacao_anexos'::regclass and i.indisunique and i.indpred is null and i.indnkeyatts=1 and pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='objeto_path')
       or not exists(select 1 from pg_catalog.pg_constraint c where c.conrelid='public.banco_horas_solicitacao_anexos'::regclass and c.contype='p' and c.conkey=array[(select attnum from pg_catalog.pg_attribute where attrelid=c.conrelid and attname='id')]::smallint[])
       or not exists(select 1 from pg_catalog.pg_constraint c where c.conrelid='public.banco_horas_solicitacao_anexos'::regclass and c.contype='f' and c.convalidated and c.conkey=array[(select attnum from pg_catalog.pg_attribute where attrelid=c.conrelid and attname='criado_por')]::smallint[] and c.confrelid='public.policiais'::regclass and c.confkey=array[(select attnum from pg_catalog.pg_attribute where attrelid=c.confrelid and attname='id')]::smallint[])
       or not exists(select 1 from pg_catalog.pg_constraint c where c.conrelid='public.banco_horas_solicitacao_anexos'::regclass and c.contype='c' and c.convalidated and pg_catalog.pg_get_constraintdef(c.oid) ilike '%length(nome_arquivo)%255%')
       or not exists(select 1 from pg_catalog.pg_constraint c where c.conrelid='public.banco_horas_solicitacao_anexos'::regclass and c.contype='c' and c.convalidated and pg_catalog.pg_get_constraintdef(c.oid) ilike '%mime_type%application/pdf%image/jpeg%image/png%')
       or not exists(select 1 from pg_catalog.pg_constraint c where c.conrelid='public.banco_horas_solicitacao_anexos'::regclass and c.contype='c' and c.convalidated and pg_catalog.pg_get_constraintdef(c.oid) ilike '%tamanho_bytes%5242880%')
       or not exists(select 1 from pg_catalog.pg_constraint c where c.conrelid='public.banco_horas_solicitacao_anexos'::regclass and c.contype='c' and c.convalidated and pg_catalog.pg_get_constraintdef(c.oid) ilike '%sha256%64%')
       or not exists(select 1 from pg_catalog.pg_constraint c where c.conrelid='public.banco_horas_solicitacao_anexos'::regclass and c.contype='c' and c.convalidated and pg_catalog.pg_get_constraintdef(c.oid) ilike '%estado%PENDENTE_UPLOAD%DISPONIVEL%REJEITADO%CANCELADO%') then
      raise exception 'Revisão manual: contrato de colunas, constraints ou vínculos antigos incompatível.';
    end if;
    if (select prosecdef from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.banco_horas_validar_anexo_pendente_v1()'))
       or not pg_catalog.has_function_privilege('service_role','public.banco_horas_validar_anexo_pendente_v1()','EXECUTE')
       or pg_catalog.has_function_privilege('anon','public.banco_horas_validar_anexo_pendente_v1()','EXECUTE')
       or pg_catalog.has_function_privilege('authenticated','public.banco_horas_validar_anexo_pendente_v1()','EXECUTE') then
      raise exception 'Revisão manual: segurança ou ACL da função existente incompatível.';
    end if;
  end if;
end;
$$;

\if :bh_anexos_legados_completos
-- Infraestrutura anterior validada: só acrescenta a policy restrictive se
-- ainda não existir. Nada é apagado, recriado ou atualizado.
do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgrelid='public.banco_horas_solicitacao_anexos'::regclass and tgname='banco_horas_anexo_pendente_v1' and not tgisinternal) then
    execute 'create trigger banco_horas_anexo_pendente_v1 before insert or update on public.banco_horas_solicitacao_anexos for each row execute function public.banco_horas_validar_anexo_pendente_v1()';
  elsif not exists (select 1 from pg_catalog.pg_trigger where tgrelid='public.banco_horas_solicitacao_anexos'::regclass and tgname='banco_horas_anexo_pendente_v1' and tgenabled='O' and tgfoid='public.banco_horas_validar_anexo_pendente_v1()'::regprocedure and not tgisinternal) then
    raise exception 'Revisão manual: trigger legado de anexos existe desabilitado ou aponta para outra função.';
  end if;
  if not exists (select 1 from pg_catalog.pg_policy where polrelid='storage.objects'::regclass and polname='banco_horas_comprovantes_deny_direct_client') then
    execute 'create policy banco_horas_comprovantes_deny_direct_client on storage.objects as restrictive for all to anon, authenticated using (bucket_id <> ''banco-horas-comprovantes'') with check (bucket_id <> ''banco-horas-comprovantes'')';
  end if;
end $$;
\else

create table public.banco_horas_solicitacao_anexos (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  solicitacao_id uuid not null references public.banco_horas_solicitacoes(id) on delete restrict,
  objeto_path text not null unique,
  nome_arquivo text not null check (length(nome_arquivo) between 1 and 255),
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  tamanho_bytes integer not null check (tamanho_bytes between 1 and 5242880),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  upload_token_expira_em timestamptz,
  estado text not null default 'PENDENTE_UPLOAD' check (estado in ('PENDENTE_UPLOAD', 'DISPONIVEL', 'REJEITADO', 'CANCELADO')),
  criado_por uuid not null references public.policiais(id) on delete restrict,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  constraint banco_horas_solicitacao_anexos_uma_por_solicitacao_key unique (solicitacao_id)
);

-- CANCELADO conserva o caminho: uma URL de upload já emitida pode continuar
-- válida por algum tempo, então a referência fica rastreável para reconciliação.
-- Serializa a finalização do upload com a decisão da solicitação. Se a análise
-- concluir primeiro, o anexo não pode ser ativado; se o upload concluir primeiro,
-- a solicitação já terá o anexo antes da decisão. A tabela pai não é alterada.
create function public.banco_horas_validar_anexo_pendente_v1()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_tipo text;
  v_status text;
begin
  -- Preserve a validade mais longa quando reservas concorrentes emitem
  -- tokens distintos para o mesmo caminho.
  if tg_op = 'UPDATE' then
    new.upload_token_expira_em := greatest(old.upload_token_expira_em, new.upload_token_expira_em);
  end if;

  if tg_op = 'UPDATE'
     and new.solicitacao_id is not distinct from old.solicitacao_id
     and not (
       (new.estado in ('PENDENTE_UPLOAD', 'DISPONIVEL') and old.estado is distinct from new.estado)
       or (new.estado = 'PENDENTE_UPLOAD' and old.estado = 'PENDENTE_UPLOAD'
           and new.upload_token_expira_em is distinct from old.upload_token_expira_em)
     ) then
    return new;
  end if;

  select s.tipo::text, s.status::text
    into v_tipo, v_status
    from public.banco_horas_solicitacoes s
   where s.id = new.solicitacao_id
   for update;

  if not found or v_tipo not in ('inclusao_horas', 'folga') or v_status is distinct from 'pendente' then
    raise exception using
      errcode = '23514',
      message = 'ANEXO_SOLICITACAO_NAO_PENDENTE';
  end if;

  return new;
end;
$$;

revoke all on function public.banco_horas_validar_anexo_pendente_v1() from public, anon, authenticated;
grant execute on function public.banco_horas_validar_anexo_pendente_v1() to service_role;

create trigger banco_horas_anexo_pendente_v1
before insert or update
on public.banco_horas_solicitacao_anexos
for each row execute function public.banco_horas_validar_anexo_pendente_v1();

alter table public.banco_horas_solicitacao_anexos enable row level security;
revoke all on table public.banco_horas_solicitacao_anexos from public, anon, authenticated, service_role;
-- A API consulta, reserva e atualiza estados; não apaga linhas de anexos.
grant select, insert on table public.banco_horas_solicitacao_anexos to service_role;
grant update (estado, atualizado_em, upload_token_expira_em)
  on table public.banco_horas_solicitacao_anexos to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('banco-horas-comprovantes', 'banco-horas-comprovantes', false, 5242880, array['application/pdf', 'image/jpeg', 'image/png']::text[]);

-- Restringe somente este bucket mesmo se outras policies permissivas abrangentes existirem.
-- Upload usa URL assinada pelo backend; a leitura retorna pelo gateway autenticado.
create policy banco_horas_comprovantes_deny_direct_client
on storage.objects as restrictive
for all to anon, authenticated
using (bucket_id <> 'banco-horas-comprovantes')
with check (bucket_id <> 'banco-horas-comprovantes');
\endif

commit;
