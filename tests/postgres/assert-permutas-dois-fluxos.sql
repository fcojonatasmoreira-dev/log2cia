do $$
declare v_fluxo smallint; v_actor uuid; v_estado text;
begin
  select fluxo,alterado_por into v_fluxo,v_actor from public.permutas_fluxo_configuracao where singleton=true;
  if v_fluxo<>1 or v_actor is not null then raise exception 'Configuração inicial não permaneceu Fluxo 1 sem ator.'; end if;
  if not exists(select 1 from pg_catalog.pg_attribute where attrelid='public.permutas_servico'::regclass
      and attname='fluxo' and attnotnull and not attisdropped) then
    raise exception 'Snapshot de fluxo não está obrigatório.';
  end if;
  if exists(select 1 from public.permutas_servico where id='80000000-0000-4000-8000-000000000001'
      and (fluxo<>1 or status<>'AGUARDANDO_ANALISE')) then
    raise exception 'Solicitação anterior foi alterada ou perdeu o Fluxo 1 legado.';
  end if;
  if not exists(select 1 from public.permutas_servico where id='80000000-0000-4000-8000-000000000001') then
    raise exception 'Solicitação anterior de preservação não existe.';
  end if;
  if has_function_privilege('anon','public.permutas_fluxo_configurar_v1(smallint,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.permutas_fluxo_configurar_v1(smallint,uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.permutas_fluxo_configurar_v1(smallint,uuid)','EXECUTE') then
    raise exception 'ACL da configuração não está restrita ao backend.';
  end if;
  if has_function_privilege('anon','public.permutas_fluxo_encaminhar_v1(uuid,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.permutas_fluxo_encaminhar_v1(uuid,uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.permutas_fluxo_encaminhar_v1(uuid,uuid)','EXECUTE')
    or has_function_privilege('anon','public.permutas_fluxo_aplicar_direto_v1(uuid,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.permutas_fluxo_aplicar_direto_v1(uuid,uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.permutas_fluxo_aplicar_direto_v1(uuid,uuid)','EXECUTE') then
    raise exception 'ACL das ações de fluxo não está restrita ao backend.';
  end if;
  if not exists(select 1 from pg_catalog.pg_constraint where conrelid='public.permutas_servico'::regclass
      and conname='permutas_servico_fluxo_check') then raise exception 'Constraint de fluxo ausente.'; end if;
end;
$$;
select 'PERMUTAS_DOIS_FLUXOS_CONFIG|status=PASS';
