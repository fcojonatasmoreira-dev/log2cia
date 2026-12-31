-- Pós-check somente leitura para executar após a implantação da migration.
-- Não depende de IDs de fixtures, não atualiza dados e valida catálogo, estado
-- inicial/persistido da configuração, snapshot e ACLs das RPCs.
do $$
declare v_configuracoes integer; v_fluxo smallint;
begin
  if to_regclass('public.permutas_fluxo_configuracao') is null
    or to_regclass('public.permutas_servico') is null then
    raise exception 'Pós-condição ausente: tabela de configuração ou solicitações de Permutas.';
  end if;
  if not exists(select 1 from pg_catalog.pg_attribute where attrelid='public.permutas_servico'::regclass
      and attname='fluxo' and attnotnull and not attisdropped) then
    raise exception 'Pós-condição ausente: snapshot fluxo NOT NULL.';
  end if;
  if not exists(select 1 from pg_catalog.pg_constraint where conrelid='public.permutas_servico'::regclass
      and conname='permutas_servico_fluxo_check' and convalidated) then
    raise exception 'Pós-condição ausente: constraint de valores de fluxo validada.';
  end if;
  if not exists(select 1 from pg_catalog.pg_attribute where attrelid='public.permutas_fluxo_configuracao'::regclass
      and attname='alterado_por' and not attisdropped)
    or not exists(select 1 from pg_catalog.pg_attribute where attrelid='public.permutas_fluxo_configuracao'::regclass
      and attname='alterado_em' and not attisdropped) then
    raise exception 'Pós-condição ausente: auditoria da configuração do fluxo.';
  end if;
  select count(*),min(fluxo) into v_configuracoes,v_fluxo
    from public.permutas_fluxo_configuracao where singleton=true;
  if v_configuracoes<>1 or v_fluxo not in (1,2) then
    raise exception 'Pós-condição inválida: deve existir uma configuração singleton com Fluxo 1 ou 2.';
  end if;
  if to_regprocedure('public.permutas_fluxo_configurar_v1(smallint,uuid)') is null
    or to_regprocedure('public.permutas_fluxo_encaminhar_v1(uuid,uuid)') is null
    or to_regprocedure('public.permutas_fluxo_aplicar_direto_v1(uuid,uuid)') is null then
    raise exception 'Pós-condição ausente: RPC de configuração ou transição.';
  end if;
  if has_function_privilege('anon','public.permutas_fluxo_configurar_v1(smallint,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.permutas_fluxo_configurar_v1(smallint,uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.permutas_fluxo_configurar_v1(smallint,uuid)','EXECUTE')
    or has_function_privilege('anon','public.permutas_fluxo_encaminhar_v1(uuid,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.permutas_fluxo_encaminhar_v1(uuid,uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.permutas_fluxo_encaminhar_v1(uuid,uuid)','EXECUTE')
    or has_function_privilege('anon','public.permutas_fluxo_aplicar_direto_v1(uuid,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.permutas_fluxo_aplicar_direto_v1(uuid,uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.permutas_fluxo_aplicar_direto_v1(uuid,uuid)','EXECUTE') then
    raise exception 'Pós-condição inválida: ACL das RPCs deve permanecer restrita ao backend.';
  end if;
end;
$$;
select 'PERMUTAS_DOIS_FLUXOS_POSTCHECK|status=PASS';
