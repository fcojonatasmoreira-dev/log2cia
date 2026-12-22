\set ON_ERROR_STOP on
DO $$
DECLARE
  v_policial uuid := '10000000-0000-4000-8000-000000000003';
  v_oficial uuid := '10000000-0000-4000-8000-000000000001';
  v_p1 uuid := '10000000-0000-4000-8000-000000000002';
  v_grant public.banco_horas_movimentacoes;
  v_req public.banco_horas_solicitacoes;
  v_res public.banco_horas_folgas_reservas;
  v_before integer;
  v_after integer;
  v_provisional uuid;
  v_target uuid;
  v_movement_count integer;
BEGIN
  SELECT coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)::integer
    INTO v_before FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  SELECT * INTO v_grant FROM public.conceder_folga_banco_horas_audit_v1(v_p1,'p1',
    pg_catalog.jsonb_build_object('policial_id',v_policial,'quantidade_folgas',2,
      'descricao','Concessão sintética para seleção tardia','data_referencia','2026-12-22'));
  SELECT coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)::integer
    INTO v_before FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  SELECT id INTO v_target FROM public.banco_horas_folgas_unidades
    WHERE origem_movimentacao_uuid=v_grant.id AND situacao='disponivel' ORDER BY unidade_numero LIMIT 1;

  -- The requester expresses the compensation method only; M3 reserves one
  -- unit atomically and leaves the definitive attribution to the officer.
  SELECT * INTO v_req FROM public.solicitar_dispensa_folga_banco_horas_v1(
    v_policial,NULL,12,'2026-12-29','A',NULL,'solicitação sem unidade escolhida',NULL);
  SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 IMMEDIATE;
  SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 DEFERRED;
  SELECT * INTO v_res FROM public.banco_horas_folgas_reservas WHERE solicitacao_id=v_req.id;
  v_provisional := v_res.folga_unidade_id;
  SELECT coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)::integer
    INTO v_after FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  IF v_after<>v_before OR v_res.situacao<>'reservada'
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades WHERE id=v_provisional AND situacao='reservada')
     OR EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_req.id AND tipo='utilizacao_folga') THEN
    RAISE EXCEPTION 'ASSERT_REQUEST_RESERVES_WITHOUT_DEBIT';
  END IF;
  UPDATE public.policiais SET role='p1_escalante_servico_ordinario' WHERE id=v_p1;

  PERFORM public.indicar_folga_dispensa_banco_horas_v1(v_req.id,v_target,v_oficial);
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas WHERE solicitacao_id=v_req.id
      AND folga_unidade_id=v_target AND indicada_por=v_oficial AND indicada_em IS NOT NULL)
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas_historico WHERE solicitacao_id=v_req.id AND evento='oficial_indicou' AND unidade_anterior_id=v_provisional AND unidade_nova_id=v_target) THEN
    RAISE EXCEPTION 'ASSERT_OFFICER_SELECTION_AND_HISTORY';
  END IF;
  PERFORM public.analisar_solicitacao_banco_horas_v3(v_req.id,'deferida',NULL,v_oficial);
  SELECT coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)::integer
    INTO v_after FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  SELECT count(*) INTO v_movement_count FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_req.id AND tipo='utilizacao_folga' AND quantidade_folgas=1;
  IF v_after<>v_before-1 OR v_movement_count<>1 THEN
    RAISE EXCEPTION 'ASSERT_DEFERMENT_DEBITS_EXACTLY_ONE';
  END IF;
  PERFORM public.aplicar_dispensa_folga_escala_banco_horas_v1(v_req.id,NULL,v_p1);
  SELECT count(*) INTO v_movement_count FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_req.id AND tipo='utilizacao_folga' AND quantidade_folgas=1 AND folga_unidade_id=v_target;
  IF v_movement_count<>1 OR (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_req.id AND tipo='utilizacao_folga')<>1
     OR (SELECT indicada_por FROM public.banco_horas_folgas_reservas WHERE solicitacao_id=v_req.id)<>v_oficial THEN
    RAISE EXCEPTION 'ASSERT_APPLICATION_DID_NOT_CREATE_SECOND_DEBIT_OR_OVERWROTE_OFFICER';
  END IF;
  SELECT coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)::integer
    INTO v_after FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  IF v_after<>v_before-1 THEN RAISE EXCEPTION 'ASSERT_SCALE_APPLICATION_CHANGED_BALANCE'; END IF;

  -- A second request leaves selection to the escalante. The later attribution
  -- must re-link the existing debit and must not insert another movement.
  SELECT id INTO v_target FROM public.banco_horas_folgas_unidades
    WHERE policial_id=v_policial AND situacao='disponivel' AND id<>v_provisional
    ORDER BY legado DESC,data_concessao NULLS FIRST,id LIMIT 1;
  SELECT * INTO v_req FROM public.solicitar_dispensa_folga_banco_horas_v1(
    v_policial,NULL,12,'2026-12-30','B',NULL,'escolha do escalante',NULL);
  SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 IMMEDIATE;
  SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 DEFERRED;
  SELECT * INTO v_res FROM public.banco_horas_folgas_reservas WHERE solicitacao_id=v_req.id;
  v_provisional := v_res.folga_unidade_id;
  PERFORM public.indicar_folga_dispensa_banco_horas_v1(v_req.id,NULL,v_oficial);
  PERFORM public.analisar_solicitacao_banco_horas_v3(v_req.id,'deferida',NULL,v_oficial);
  BEGIN
    PERFORM public.aplicar_dispensa_folga_escala_banco_horas_v1(v_req.id,NULL,v_p1);
    RAISE EXCEPTION 'ASSERT_ESCALANTE_CAN_APPLY_WITHOUT_IDENTIFYING_UNIT';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_ESCALANTE_CAN_APPLY_WITHOUT_IDENTIFYING_UNIT' OR SQLERRM NOT LIKE '%FOLGA_ESCALANTE_OBRIGATORIA%' THEN RAISE; END IF;
  END;
  PERFORM public.aplicar_dispensa_folga_escala_banco_horas_v1(v_req.id,v_target,v_p1);
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_req.id AND tipo='utilizacao_folga' AND folga_unidade_id=v_target AND quantidade_folgas=1)<>1
     OR (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_req.id AND tipo='utilizacao_folga')<>1
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas WHERE solicitacao_id=v_req.id AND identificada_por=v_p1 AND identificada_em IS NOT NULL)
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas_historico WHERE solicitacao_id=v_req.id AND evento='escalante_identificou' AND unidade_anterior_id=v_provisional AND unidade_nova_id=v_target AND ator_id=v_p1) THEN
    RAISE EXCEPTION 'ASSERT_ESCALANTE_ATTRIBUTION_AND_HISTORY';
  END IF;
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_req.id AND tipo='utilizacao_folga')<>1 THEN
    RAISE EXCEPTION 'ASSERT_ESCALANTE_CREATED_SECOND_DEBIT';
  END IF;
  SELECT coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)::integer
    INTO v_after FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  IF v_after<>v_before-2 THEN RAISE EXCEPTION 'ASSERT_TWO_APPROVALS_MUST_CREATE_ONLY_TWO_DEBITS'; END IF;
  UPDATE public.policiais SET role='p1' WHERE id=v_p1;

  SELECT id INTO v_target FROM public.banco_horas_folgas_unidades
    WHERE policial_id=v_policial AND situacao='disponivel' ORDER BY id LIMIT 1;
  BEGIN
    SET LOCAL ROLE service_role;
    PERFORM pg_catalog.set_config('log2cia.bh_origin','rpc_identificar_folga_dispensa_escala',true);
    PERFORM pg_catalog.set_config('log2cia.bh_actor_id',v_p1::text,true);
    UPDATE public.banco_horas_movimentacoes SET folga_unidade_id=v_target
      WHERE solicitacao_id=v_req.id AND tipo='utilizacao_folga';
    RESET ROLE;
    RAISE EXCEPTION 'ASSERT_FORGED_GUC_ALLOWED_ATTRIBUTION_UPDATE';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_FORGED_GUC_ALLOWED_ATTRIBUTION_UPDATE' OR SQLERRM NOT LIKE '%UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.indicar_folga_dispensa_banco_horas_v1(v_req.id,NULL,'10000000-0000-4000-8000-000000000003');
    RAISE EXCEPTION 'ASSERT_POLICIAL_CAN_INDICATE';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_POLICIAL_CAN_INDICATE' OR SQLERRM NOT LIKE '%ATOR_NAO_AUTORIZADO%' THEN RAISE; END IF;
  END;
  IF pg_catalog.has_function_privilege('anon','public.indicar_folga_dispensa_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.indicar_folga_dispensa_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'ASSERT_M3_RPC_ACL';
  END IF;
  RAISE NOTICE 'BH_FOLGA_FLEX_ASSERTIONS|status=PASS|request_reserve=atomic|deferment_one_debit=ok|officer_choice=ok|escalante_choice=ok|attribution_no_second_debit=ok|history=append_only|acl=service_role_only';
END;
$$;
