select
  to_regclass('public.drso_disponibilidades') is not null as tabela_disponibilidades_existe,
  exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='policial_id' and data_type='uuid') as policial_id_uuid,
  exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='policial_externo_id' and data_type='uuid') as policial_externo_id_uuid,
  exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='data_servico' and data_type='date') as data_servico_date,
  exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='situacao' and data_type='text') as situacao_text,
  exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='cancelado_em' and data_type='timestamp with time zone') as cancelado_em_timestamptz,
  exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_disponibilidades' and column_name='selecionado_por' and data_type='uuid') as selecionado_por_uuid,
  exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_voluntarios' and column_name='disponibilidade_id' and data_type='uuid') as vinculo_disponibilidade_existe,
  exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_voluntarios' and column_name='status' and data_type='text') as vinculo_status_text,
  exists (select 1 from information_schema.columns where table_schema='public' and table_name='drso_escalas' and column_name='status' and data_type='text') as escala_status_text,
  exists (select 1 from pg_catalog.pg_roles where rolname='service_role' and rolbypassrls) as service_role_bypassrls,
  to_regprocedure('public.registrar_drso_disponibilidades_v1(uuid,uuid,date,jsonb)') is not null as rpc_registro_existe,
  to_regprocedure('public.cancelar_drso_disponibilidades_v1(uuid,uuid,uuid,date,boolean)') is not null as rpc_cancelamento_existe,
  to_regprocedure('public.registrar_drso_vinculo_voluntario_v1(uuid,uuid,uuid)') is not null as rpc_voluntariado_escala_existe,
  to_regprocedure('public.retirar_drso_vinculo_voluntario_v1(uuid,uuid,uuid)') is not null as rpc_retirada_escala_existe;

select format('DRSO_VOLUNTARIEDADE_PREFLIGHT|disponibilidades=%s|service_role_bypassrls=%s|rpc_registro_atual=%s|rpc_cancelamento_atual=%s|rpc_escala_registro_atual=%s|rpc_escala_retirada_atual=%s',
  coalesce(to_regclass('public.drso_disponibilidades') is not null,false),
  exists (select 1 from pg_catalog.pg_roles where rolname='service_role' and rolbypassrls),
  to_regprocedure('public.registrar_drso_disponibilidades_v1(uuid,uuid,date,jsonb)') is not null,
  to_regprocedure('public.cancelar_drso_disponibilidades_v1(uuid,uuid,uuid,date,boolean)') is not null,
  to_regprocedure('public.registrar_drso_vinculo_voluntario_v1(uuid,uuid,uuid)') is not null,
  to_regprocedure('public.retirar_drso_vinculo_voluntario_v1(uuid,uuid,uuid)') is not null);
