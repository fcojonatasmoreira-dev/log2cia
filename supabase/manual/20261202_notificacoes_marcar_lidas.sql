-- RPC restrita para atualizar somente lida_em das notificações do destinatário
-- autenticado pelo gateway. Não concede UPDATE na tabela a service_role.
begin;

do $$
declare
  v_tabela oid := to_regclass('public.notificacoes_internas');
  v_role_service oid;
begin
  if v_tabela is null then
    raise exception 'Pré-condição ausente: public.notificacoes_internas.';
  end if;
  if to_regprocedure('public.notificacoes_marcar_lidas_v1(uuid,uuid[])') is not null then
    raise exception 'Colisão: public.notificacoes_marcar_lidas_v1(uuid,uuid[]) já existe.';
  end if;
  select oid into v_role_service from pg_catalog.pg_roles where rolname='service_role';
  if v_role_service is null then
    raise exception 'Pré-condição ausente: role service_role.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_class c
    where c.oid=v_tabela and c.relrowsecurity
  ) then
    raise exception 'Pré-condição incompatível: RLS deve permanecer habilitado em notificacoes_internas.';
  end if;
  if not exists (select 1 from pg_catalog.pg_attribute where attrelid=v_tabela and attname='id' and not attisdropped and atttypid='uuid'::regtype::oid)
     or not exists (select 1 from pg_catalog.pg_attribute where attrelid=v_tabela and attname='destinatario_id' and not attisdropped and atttypid='uuid'::regtype::oid)
     or not exists (select 1 from pg_catalog.pg_attribute where attrelid=v_tabela and attname='lida_em' and not attisdropped and atttypid='timestamptz'::regtype::oid) then
    raise exception 'Schema incompatível: notificacoes_internas exige id/destinatario_id uuid e lida_em timestamptz.';
  end if;
  if not pg_catalog.has_table_privilege(v_role_service, v_tabela, 'SELECT')
     or pg_catalog.has_table_privilege(v_role_service, v_tabela, 'INSERT')
     or pg_catalog.has_table_privilege(v_role_service, v_tabela, 'UPDATE')
     or pg_catalog.has_table_privilege(v_role_service, v_tabela, 'DELETE')
     or not pg_catalog.has_column_privilege(v_role_service, v_tabela, 'lida_em', 'UPDATE')
     or exists (
       select 1
       from pg_catalog.pg_attribute a
       where a.attrelid = v_tabela
         and a.attnum > 0
         and not a.attisdropped
         and a.attname <> 'lida_em'
         and pg_catalog.has_column_privilege(v_role_service, v_tabela, a.attname, 'UPDATE')
     ) then
    raise exception 'Privilégios incompatíveis: service_role deve ter SELECT, UPDATE somente na coluna lida_em e nenhum INSERT/DELETE direto na central.';
  end if;
  if pg_catalog.has_table_privilege('anon', v_tabela, 'SELECT')
     or pg_catalog.has_table_privilege('anon', v_tabela, 'INSERT')
     or pg_catalog.has_table_privilege('anon', v_tabela, 'UPDATE')
     or pg_catalog.has_table_privilege('anon', v_tabela, 'DELETE')
     or pg_catalog.has_table_privilege('authenticated', v_tabela, 'SELECT')
     or pg_catalog.has_table_privilege('authenticated', v_tabela, 'INSERT')
     or pg_catalog.has_table_privilege('authenticated', v_tabela, 'UPDATE')
     or pg_catalog.has_table_privilege('authenticated', v_tabela, 'DELETE') then
    raise exception 'Privilégios incompatíveis: anon/authenticated não devem ter acesso direto à central.';
  end if;
  if not pg_catalog.has_column_privilege(current_user, v_tabela, 'lida_em', 'UPDATE')
     or not exists (
       select 1 from pg_catalog.pg_class c join pg_catalog.pg_roles r on r.rolname=current_user
       where c.oid=v_tabela and (c.relowner=r.oid or r.rolsuper or r.rolbypassrls)
     ) then
    raise exception 'O dono da RPC precisa poder atualizar lida_em e ignorar RLS pela propriedade da tabela, superuser ou BYPASSRLS.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_class c join pg_catalog.pg_roles r on r.rolname=current_user
    where c.oid=v_tabela and c.relforcerowsecurity and not (r.rolsuper or r.rolbypassrls)
  ) then
    raise exception 'RLS forçada bloquearia a RPC SECURITY DEFINER; revisar sem ampliar policies.';
  end if;
end;
$$;

create function public.notificacoes_marcar_lidas_v1(
  p_destinatario_id uuid,
  p_notificacao_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_atualizadas integer;
begin
  if p_destinatario_id is null or p_notificacao_ids is null then
    raise exception using errcode='22023', message='Destinatário e lista de notificações são obrigatórios.';
  end if;
  if pg_catalog.cardinality(p_notificacao_ids) > 500 then
    raise exception using errcode='22023', message='O lote excede 500 notificações.';
  end if;
  if pg_catalog.cardinality(p_notificacao_ids) = 0 then
    return 0;
  end if;

  update public.notificacoes_internas n
  set lida_em = pg_catalog.clock_timestamp()
  where n.destinatario_id = p_destinatario_id
    and n.id = any(p_notificacao_ids)
    and n.lida_em is null;
  get diagnostics v_atualizadas = row_count;
  return v_atualizadas;
end;
$$;

revoke all on function public.notificacoes_marcar_lidas_v1(uuid,uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.notificacoes_marcar_lidas_v1(uuid,uuid[])
  to service_role;

commit;
