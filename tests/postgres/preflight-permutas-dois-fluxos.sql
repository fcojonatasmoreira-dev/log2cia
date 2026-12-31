-- Preflight somente de catálogo; não cria, altera nem lê dados operacionais.
do $$
begin
  if to_regclass('public.permutas_servico') is null
    or to_regclass('public.permutas_servico_historico') is null
    or to_regclass('public.permutas_servico_manifestacoes') is null
    or to_regclass('public.permutas_servico_confirmacoes') is null
    or to_regclass('public.permutas_servico_escala') is null
    or to_regclass('public.permutas_servico_escala_historico') is null
    or to_regclass('public.permutas_servico_escala_retificacoes') is null
    or to_regclass('public.policiais') is null then
    raise exception 'Pré-condição ausente: estrutura de Permutas, Controle de Escala ou policiais.';
  end if;
  if to_regprocedure('public.permutas_servico_criar_v1(text,uuid,uuid,date,text,time without time zone,time without time zone,text,text)') is null
    or to_regprocedure('public.permutas_servico_confirmar_v1(uuid,uuid,date,text,time without time zone,time without time zone,text)') is null
    or to_regprocedure('public.permutas_servico_decidir_v2(uuid,uuid,boolean,boolean,text,text,text)') is null
    or to_regprocedure('public.permutas_servico_escala_atualizar_v1(uuid,uuid,text)') is null
    or to_regprocedure('public.permutas_servico_escala_retificar_v1(uuid,uuid,date,text,time without time zone,time without time zone,text)') is null
    or to_regprocedure('public.permutas_servico_cancelar_v1(uuid,uuid,text)') is null then
    raise exception 'Pré-condição ausente: RPC atual do módulo Permutas.';
  end if;
  if to_regclass('public.permutas_fluxo_configuracao') is not null
    or exists (select 1 from pg_catalog.pg_attribute where attrelid='public.permutas_servico'::regclass
      and attname='fluxo' and attnum>0 and not attisdropped)
    or to_regprocedure('public.permutas_fluxo_configurar_v1(smallint,uuid)') is not null
    or to_regprocedure('public.permutas_fluxo_encaminhar_v1(uuid,uuid)') is not null
    or to_regprocedure('public.permutas_fluxo_aplicar_direto_v1(uuid,uuid)') is not null then
    raise exception 'Colisão: objetos da configuração de Fluxo de Permutas já existem.';
  end if;
  if not exists (select 1 from pg_catalog.pg_trigger where tgrelid='public.permutas_servico'::regclass
      and tgname='permutas_servico_escala_criar_pendencias_v1' and not tgisinternal)
    or not exists (select 1 from pg_catalog.pg_trigger where tgrelid='public.permutas_servico'::regclass
      and tgname='permutas_servico_notificar_transicao_v1' and not tgisinternal) then
    raise exception 'Pré-condição ausente: triggers de Controle de Escala e notificações.';
  end if;
end;
$$;
