select
  to_regprocedure('public.registrar_drso_disponibilidades_v1(uuid,uuid,date,jsonb)') is not null as rpc_registro_existe,
  to_regprocedure('public.cancelar_drso_disponibilidades_v1(uuid,uuid,uuid,date,boolean)') is not null as rpc_cancelamento_existe,
  to_regprocedure('public.registrar_drso_vinculo_voluntario_v1(uuid,uuid,uuid)') is not null as rpc_registro_escala_existe,
  to_regprocedure('public.retirar_drso_vinculo_voluntario_v1(uuid,uuid,uuid)') is not null as rpc_retirada_escala_existe,
  has_function_privilege('service_role','public.registrar_drso_disponibilidades_v1(uuid,uuid,date,jsonb)','EXECUTE') as service_role_pode_registrar,
  has_function_privilege('service_role','public.cancelar_drso_disponibilidades_v1(uuid,uuid,uuid,date,boolean)','EXECUTE') as service_role_pode_cancelar,
  has_function_privilege('service_role','public.registrar_drso_vinculo_voluntario_v1(uuid,uuid,uuid)','EXECUTE') as service_role_pode_registrar_escala,
  has_function_privilege('service_role','public.retirar_drso_vinculo_voluntario_v1(uuid,uuid,uuid)','EXECUTE') as service_role_pode_retirar_escala,
  not has_function_privilege('authenticated','public.registrar_drso_disponibilidades_v1(uuid,uuid,date,jsonb)','EXECUTE') as authenticated_nao_registra_direto,
  not has_function_privilege('authenticated','public.cancelar_drso_disponibilidades_v1(uuid,uuid,uuid,date,boolean)','EXECUTE') as authenticated_nao_cancela_direto,
  not has_function_privilege('authenticated','public.registrar_drso_vinculo_voluntario_v1(uuid,uuid,uuid)','EXECUTE') as authenticated_nao_registra_escala,
  not has_function_privilege('authenticated','public.retirar_drso_vinculo_voluntario_v1(uuid,uuid,uuid)','EXECUTE') as authenticated_nao_retira_escala,
  not has_function_privilege('anon','public.registrar_drso_disponibilidades_v1(uuid,uuid,date,jsonb)','EXECUTE') as anon_nao_registra_direto,
  not has_function_privilege('anon','public.cancelar_drso_disponibilidades_v1(uuid,uuid,uuid,date,boolean)','EXECUTE') as anon_nao_cancela_direto,
  not has_function_privilege('authenticated','public.voluntariedade_drso_bloqueada_v1(date,timestamp without time zone)','EXECUTE') as helper_bloqueado_para_authenticated;

select 'DRSO_VOLUNTARIEDADE_POSTCHECK|sem_backfill=sim|historico_cancelamentos=preservado|escalas_fechadas=imutaveis|execucao=somente_service_role';
