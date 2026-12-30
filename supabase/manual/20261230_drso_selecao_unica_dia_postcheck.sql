do $$
declare
  v_conflicts bigint;
  v_bad_guards bigint;
  v_bad_functions bigint;
  v_bad_claims bigint;
begin
  select count(*) into v_conflicts
  from (
    select coalesce(v.policial_id, v.policial_externo_id),
           case when v.policial_id is null then 'externo' else 'interno' end,
           e.data_servico
    from public.drso_voluntarios v
    join public.drso_escalas e on e.id = v.escala_id
    where v.status in ('selecionado', 'desistencia_solicitada')
      and (v.policial_id is not null or v.policial_externo_id is not null)
    group by coalesce(v.policial_id, v.policial_externo_id),
             case when v.policial_id is null then 'externo' else 'interno' end,
             e.data_servico
    having count(*) > 1
  ) conflicts;
  if v_conflicts <> 0 then
    raise exception 'DRSO integrity post-check failed: % duplicate person/date groups', v_conflicts;
  end if;

  select count(*) into v_bad_guards
  from (values
    ('public.proteger_vinculo_drso_transacao_v1()'::regprocedure, 'drso_vinculo_transacao_guard_v1', 'drso_voluntarios'),
    ('public.proteger_fechamento_drso_transacao_v1()'::regprocedure, 'drso_escala_fechamento_guard_v1', 'drso_escalas'),
    ('public.proteger_edicao_data_drso_v1()'::regprocedure, 'drso_escala_data_guard_v1', 'drso_escalas'),
    ('public.sincronizar_drso_selecao_diaria_v1()'::regprocedure, 'drso_selecao_diaria_guard_v1', 'drso_voluntarios'),
    ('public.sincronizar_drso_selecao_diaria_data_v1()'::regprocedure, 'drso_selecao_diaria_data_sync_v1', 'drso_escalas')
  ) expected(function_oid, trigger_name, table_name)
  where not exists (
    select 1 from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where t.tgfoid = expected.function_oid
      and t.tgname = expected.trigger_name
      and n.nspname = 'public' and c.relname = expected.table_name
      and t.tgenabled = 'O' and not t.tgisinternal
  );
  if v_bad_guards <> 0 then
    raise exception 'DRSO security post-check failed: % trigger/function guards missing, disabled, or exposed', v_bad_guards;
  end if;

  select count(*) into v_bad_functions
  from (values
    ('public.proteger_vinculo_drso_transacao_v1()'::regprocedure),
    ('public.proteger_fechamento_drso_transacao_v1()'::regprocedure),
    ('public.proteger_edicao_data_drso_v1()'::regprocedure),
    ('public.sincronizar_drso_selecao_diaria_v1()'::regprocedure),
    ('public.sincronizar_drso_selecao_diaria_data_v1()'::regprocedure)
  ) expected(function_oid)
  join pg_catalog.pg_proc p on p.oid=expected.function_oid
  where not p.prosecdef
     or pg_catalog.pg_get_userbyid(p.proowner)<>'postgres'
     or not exists (
       select 1 from unnest(coalesce(p.proconfig,array[]::text[])) cfg
       where pg_catalog.regexp_replace(cfg,'[[:space:]]','','g')='search_path=pg_catalog,public,pg_temp'
     )
     or has_function_privilege('anon',p.oid,'EXECUTE')
     or has_function_privilege('authenticated',p.oid,'EXECUTE')
     or has_function_privilege('service_role',p.oid,'EXECUTE');
  if v_bad_functions<>0 then
    raise exception 'DRSO security post-check failed: % guard functions have unexpected owner/search_path/definer/ACL',v_bad_functions;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='drso_selecoes_diarias'
      and c.relrowsecurity and pg_catalog.pg_get_userbyid(c.relowner)='postgres'
  ) or has_table_privilege('anon','public.drso_selecoes_diarias','SELECT')
    or has_table_privilege('authenticated','public.drso_selecoes_diarias','SELECT')
    or has_table_privilege('service_role','public.drso_selecoes_diarias','SELECT') then
    raise exception 'DRSO security post-check failed: daily claim table owner/RLS/ACL mismatch';
  end if;

  select count(*) into v_bad_claims from (
    select v.id
    from public.drso_voluntarios v
    join public.drso_escalas e on e.id=v.escala_id
    left join public.drso_selecoes_diarias c on c.vinculo_id=v.id
    where v.status in ('selecionado','desistencia_solicitada')
      and (c.vinculo_id is null
        or c.tipo_pessoa is distinct from case when v.policial_id is null then 'externo' else 'interno' end
        or c.pessoa_id is distinct from coalesce(v.policial_id,v.policial_externo_id)
        or c.data_servico is distinct from e.data_servico or c.escala_id is distinct from e.id)
    union all
    select c.vinculo_id
    from public.drso_selecoes_diarias c
    left join public.drso_voluntarios v on v.id=c.vinculo_id
    where v.id is null or v.status not in ('selecionado','desistencia_solicitada')
  ) mismatches;
  if v_bad_claims<>0 then
    raise exception 'DRSO integrity post-check failed: % daily claims missing, stale, or orphaned',v_bad_claims;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid='public.drso_selecoes_diarias'::regclass
      and c.conname='drso_selecoes_diarias_pessoa_dia_uk'
      and c.contype='u' and c.convalidated
      and (select array_agg(a.attname::text order by k.ord)
           from unnest(c.conkey) with ordinality as k(attnum,ord)
           join pg_catalog.pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.attnum)
          = array['tipo_pessoa','pessoa_id','data_servico']
  ) or not exists (
    select 1 from pg_catalog.pg_index i
    where i.indrelid='public.drso_voluntarios'::regclass and i.indisunique and i.indisvalid
      and i.indpred is null and i.indexprs is null and i.indnkeyatts=2
      and (select array_agg(a.attname::text order by k.ord)
           from unnest(i.indkey) with ordinality as k(attnum,ord)
           join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
           where k.ord<=i.indnkeyatts)=array['escala_id','policial_id']
  ) or not exists (
    select 1 from pg_catalog.pg_index i
    where i.indrelid='public.drso_voluntarios'::regclass and i.indisunique and i.indisvalid
      and i.indpred is null and i.indexprs is null and i.indnkeyatts=2
      and (select array_agg(a.attname::text order by k.ord)
           from unnest(i.indkey) with ordinality as k(attnum,ord)
           join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
           where k.ord<=i.indnkeyatts)=array['escala_id','policial_externo_id']
  ) then
    raise exception 'DRSO integrity post-check failed: within-scale unique indexes missing/invalid';
  end if;

  raise notice 'DRSO_SELECTION_UNIQUE_DAY_POSTCHECK|status=PASS|conflicts=0|claims=consistent|guards=5|owner_search_path=validated|execute_acl=restricted|within_scale_unique=valid';
end;
$$;
