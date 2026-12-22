\set ON_ERROR_STOP on

DO $$
DECLARE
  v_policial uuid := '10000000-0000-4000-8000-000000000003';
  v_oficial uuid := '10000000-0000-4000-8000-000000000001';
  v_p1 uuid := '10000000-0000-4000-8000-000000000002';
  v_antes integer;
  v_agora integer;
  v_unidade uuid;
  v_unidade_segunda uuid;
  v_grant public.banco_horas_movimentacoes;
  v_grant_gerenciavel public.banco_horas_movimentacoes;
  v_solicitacao public.banco_horas_solicitacoes;
  v_mov public.banco_horas_movimentacoes;
  v_count integer;
BEGIN
  SELECT saldo INTO v_antes FROM public.bh_fixture_balance_before WHERE policial_id=v_policial;
  SELECT coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)::integer
    INTO v_agora FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  IF v_antes<>v_agora OR v_agora<>3 THEN RAISE EXCEPTION 'ASSERT_LEGACY_BALANCE_CHANGED'; END IF;

  SELECT count(*) INTO v_count FROM public.banco_horas_folgas_unidades
  WHERE policial_id=v_policial AND origem_movimentacao_uuid IS NOT NULL
    AND situacao='legado_nao_reconciliado' AND legado;
  IF v_count<>5 THEN RAISE EXCEPTION 'ASSERT_LEGACY_GRANT_ORIGIN_NOT_PRESERVED'; END IF;
  SELECT count(*) INTO v_count FROM public.banco_horas_folgas_unidades
  WHERE policial_id=v_policial AND origem_movimentacao_uuid IS NULL AND legado
    AND origem_descricao='Saldo anterior — origem não identificada';
  IF v_count<>3 THEN RAISE EXCEPTION 'ASSERT_LEGACY_NET_UNITS'; END IF;
  SELECT count(*) INTO v_count FROM public.banco_horas_folgas_reservas r
  JOIN public.banco_horas_solicitacoes s ON s.id=r.solicitacao_id
  JOIN public.banco_horas_folgas_unidades u ON u.id=r.folga_unidade_id
  WHERE s.id='20000000-0000-4000-8000-000000000001' AND r.situacao='reservada'
    AND u.situacao='reservada' AND u.origem_movimentacao_uuid IS NULL;
  IF v_count<>1 THEN RAISE EXCEPTION 'ASSERT_PENDING_LEGACY_REQUEST_RESERVATION'; END IF;
  IF (SELECT folga_unidade_id FROM public.banco_horas_movimentacoes
      WHERE solicitacao_id='20000000-0000-4000-8000-000000000002') IS NOT NULL THEN
    RAISE EXCEPTION 'ASSERT_HISTORICAL_USE_WAS_RETROACTIVELY_LINKED';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgname='banco_horas_movimentacoes_audit_row' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgname='notificacoes_banco_horas_v1' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'ASSERT_EXISTING_AUDIT_OR_NOTIFICATION_TRIGGER_MISSING';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid='public.banco_horas_folgas_unidades'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid='public.banco_horas_folgas_reservas'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid='public.banco_horas_folgas_unidades_historico'::regclass)
     OR NOT pg_catalog.has_table_privilege('service_role','public.banco_horas_folgas_unidades','SELECT')
     OR pg_catalog.has_table_privilege('anon','public.banco_horas_folgas_unidades','SELECT')
     OR pg_catalog.has_table_privilege('authenticated','public.banco_horas_folgas_unidades','SELECT')
     OR pg_catalog.has_table_privilege('service_role','public.banco_horas_folgas_reservas','INSERT') THEN
    RAISE EXCEPTION 'ASSERT_RLS_OR_TABLE_ACL';
  END IF;

  BEGIN
    PERFORM public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000001','indeferida','não elegível',v_oficial);
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'ASSERT_LEGACY_PENDING_REJECTION:%',SQLERRM; END;
  SELECT count(*) INTO v_count FROM public.banco_horas_folgas_reservas
    WHERE solicitacao_id='20000000-0000-4000-8000-000000000001' AND situacao='liberada' AND motivo_liberacao='indeferida';
  IF v_count<>1 OR (SELECT status FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000001')<>'indeferida' THEN
    RAISE EXCEPTION 'ASSERT_INDEFERMENT_DID_NOT_RELEASE_RESERVATION';
  END IF;
  IF (SELECT saldo FROM public.bh_fixture_balance_before WHERE policial_id=v_policial)<>
     (SELECT coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)::integer FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial) THEN
    RAISE EXCEPTION 'ASSERT_INDEFERMENT_CHANGED_BALANCE';
  END IF;

  SELECT * INTO v_grant FROM public.conceder_folga_banco_horas_audit_v1(v_p1,'p1',
    pg_catalog.jsonb_build_object('policial_id',v_policial,'quantidade_folgas',2,'descricao','Apreensão sintética recente','data_referencia','2026-12-20'));
  SELECT count(*) INTO v_count FROM public.banco_horas_folgas_unidades
    WHERE origem_movimentacao_uuid=v_grant.id AND policial_id=v_policial
      AND origem_descricao='Apreensão sintética recente' AND data_concessao=v_grant.created_at
      AND concedida_por=v_p1 AND situacao='disponivel';
  IF v_count<>2 THEN RAISE EXCEPTION 'ASSERT_GRANT_NOT_INDIVIDUALIZED'; END IF;
  SELECT id INTO v_unidade FROM public.banco_horas_folgas_unidades
    WHERE origem_movimentacao_uuid=v_grant.id ORDER BY unidade_numero LIMIT 1;
  SELECT id INTO v_unidade_segunda FROM public.banco_horas_folgas_unidades
    WHERE origem_movimentacao_uuid=v_grant.id ORDER BY unidade_numero DESC LIMIT 1;

  BEGIN
    PERFORM public.solicitar_dispensa_folga_banco_horas_v1(v_p1,v_unidade,12,'2026-12-24','A',NULL,'solicitação de terceiro',NULL);
    RAISE EXCEPTION 'ASSERT_THIRD_PARTY_FOLGA_ACCEPTED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_THIRD_PARTY_FOLGA_ACCEPTED' OR SQLERRM NOT LIKE '%FOLGA_INDISPONIVEL%' THEN RAISE; END IF;
  END;

  EXECUTE 'SET LOCAL ROLE service_role';
  SELECT * INTO v_mov FROM public.utilizar_folga_banco_horas_audit_v1(
    v_p1,'p1',v_policial,'2026-12-21',9,'B',NULL,'Utilização administrativa sintética');
  EXECUTE 'RESET ROLE';
  IF v_mov.tipo<>'utilizacao_folga' OR v_mov.horas_servico<>9 OR v_mov.quantidade_folgas<>1 OR v_mov.folga_unidade_id IS NULL THEN
    RAISE EXCEPTION 'ASSERT_ADMIN_USAGE_LINK_OR_SERVICE_DURATION';
  END IF;
  IF v_mov.descricao<>'Utilização administrativa sintética'
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades WHERE id=v_mov.folga_unidade_id AND situacao='utilizada') THEN
    RAISE EXCEPTION 'ASSERT_ADMIN_USAGE_UNIT_NOT_CONSUMED';
  END IF;
  SELECT count(*) INTO v_count FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  BEGIN
    EXECUTE 'SET LOCAL ROLE anon';
    PERFORM public.registrar_utilizacao_folga_banco_horas_v2(
      v_policial,'2026-12-21',6,'A',NULL,'tentativa anônima com ator falsificado',v_oficial);
    RAISE EXCEPTION 'ASSERT_ANON_RPC_EXECUTION_OR_IDENTITY_SPOOF_ACCEPTED';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  EXECUTE 'RESET ROLE';
  BEGIN
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.registrar_utilizacao_folga_banco_horas_v2(
      v_policial,'2026-12-21',6,'A',NULL,'tentativa autenticada com ator falsificado',v_oficial);
    RAISE EXCEPTION 'ASSERT_AUTHENTICATED_RPC_EXECUTION_OR_IDENTITY_SPOOF_ACCEPTED';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  EXECUTE 'RESET ROLE';
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial)<>v_count THEN
    RAISE EXCEPTION 'ASSERT_DENIED_RPC_CHANGED_BALANCE_OR_HISTORY';
  END IF;
  IF pg_catalog.has_function_privilege('anon','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'ASSERT_RPC_PRIVILEGE_REVOCATION_OR_SERVICE_GRANT';
  END IF;
  EXECUTE 'SET LOCAL ROLE service_role';
  SELECT * INTO v_mov FROM public.registrar_utilizacao_folga_banco_horas_v2(
    v_policial,'2026-12-21',6,'A',NULL,NULL,v_p1);
  EXECUTE 'RESET ROLE';
  IF v_mov.descricao<>'Utilização de 1 folga disponível no saldo de folgas'
     OR v_mov.folga_unidade_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades WHERE id=v_mov.folga_unidade_id AND situacao='utilizada') THEN
    RAISE EXCEPTION 'ASSERT_EXPLICIT_ADMIN_USAGE_DESCRIPTION_OR_LINK';
  END IF;

  SELECT * INTO v_solicitacao FROM public.solicitar_dispensa_folga_banco_horas_v1(
    v_policial,v_unidade,12,'2026-12-25','A',NULL,'compromisso familiar',NULL);
  SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 IMMEDIATE;
  SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 DEFERRED;
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_solicitacao.id)<>0 THEN
    RAISE EXCEPTION 'ASSERT_RESERVATION_DEBITED_BEFORE_DECISION';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas WHERE solicitacao_id=v_solicitacao.id AND folga_unidade_id=v_unidade AND situacao='reservada')
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades WHERE id=v_unidade AND situacao='reservada') THEN
    RAISE EXCEPTION 'ASSERT_SELECTED_UNIT_NOT_RESERVED';
  END IF;
  BEGIN
    PERFORM public.solicitar_dispensa_folga_banco_horas_v1(v_policial,v_unidade,12,'2026-12-26','B',NULL,'segunda solicitação',NULL);
    RAISE EXCEPTION 'ASSERT_DUPLICATE_RESERVATION_ACCEPTED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_DUPLICATE_RESERVATION_ACCEPTED' OR SQLERRM NOT LIKE '%FOLGA_INDISPONIVEL%' THEN RAISE; END IF;
  END;

  PERFORM public.analisar_solicitacao_banco_horas_v3(v_solicitacao.id,'deferida',NULL,v_oficial);
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_solicitacao.id AND tipo='utilizacao_folga' AND folga_unidade_id=v_unidade AND quantidade_folgas=1 AND horas_servico=12)<>1
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades WHERE id=v_unidade AND situacao='utilizada')
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas WHERE solicitacao_id=v_solicitacao.id AND situacao='consumida') THEN
    RAISE EXCEPTION 'ASSERT_DEFERMENT_DID_NOT_CONSUME_EXACT_UNIT_ONCE';
  END IF;
  BEGIN
    PERFORM public.analisar_solicitacao_banco_horas_v3(v_solicitacao.id,'deferida',NULL,v_oficial);
    RAISE EXCEPTION 'ASSERT_DOUBLE_DEFERMENT_ACCEPTED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_DOUBLE_DEFERMENT_ACCEPTED' OR SQLERRM NOT LIKE '%SOLICITACAO_NAO_PENDENTE%' THEN RAISE; END IF;
  END;

  SELECT * INTO v_solicitacao FROM public.solicitar_dispensa_folga_banco_horas_v1(
    v_policial,v_unidade_segunda,12,'2026-12-27','B',NULL,'cancelamento sintético',NULL);
  SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 IMMEDIATE;
  SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 DEFERRED;
  PERFORM public.cancelar_solicitacao_banco_horas_v1(v_solicitacao.id,v_policial);
  IF (SELECT status FROM public.banco_horas_solicitacoes WHERE id=v_solicitacao.id)<>'cancelada'
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas WHERE solicitacao_id=v_solicitacao.id AND situacao='liberada' AND motivo_liberacao='cancelada')
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades WHERE id=v_unidade_segunda AND situacao='disponivel') THEN
    RAISE EXCEPTION 'ASSERT_CANCEL_DID_NOT_RELEASE_SELECTED_UNIT';
  END IF;

  SELECT * INTO v_solicitacao FROM public.solicitar_dispensa_folga_banco_horas_v1(
    v_policial,v_unidade_segunda,12,'2026-12-28','B',NULL,'consumo da segunda unidade',NULL);
  SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 IMMEDIATE;
  SET CONSTRAINTS bh_exigir_reserva_dispensa_folga_transicao_v1 DEFERRED;
  PERFORM public.analisar_solicitacao_banco_horas_v3(v_solicitacao.id,'deferida',NULL,v_oficial);

  BEGIN
    PERFORM public.excluir_movimentacao_banco_horas_audit_v1(v_p1,'p1',v_mov.id,'não excluir');
    RAISE EXCEPTION 'ASSERT_UTILIZATION_DELETE_ACCEPTED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_UTILIZATION_DELETE_ACCEPTED' OR SQLERRM NOT LIKE '%UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.editar_movimentacao_banco_horas_audit_v1(v_p1,'p1',v_mov.id,
      pg_catalog.jsonb_build_object('tipo','debito','horas',1,'quantidade_folgas',0,'descricao','tentativa','data_referencia','2026-12-21','turno','A','turno_descricao',NULL),NULL);
    RAISE EXCEPTION 'ASSERT_UTILIZATION_EDIT_ACCEPTED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_UTILIZATION_EDIT_ACCEPTED' OR SQLERRM NOT LIKE '%UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.excluir_movimentacao_banco_horas_audit_v1(v_p1,'p1','30000000-0000-4000-8000-000000000001',NULL);
    RAISE EXCEPTION 'ASSERT_UNRECONCILED_LEGACY_GRANT_DELETED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_UNRECONCILED_LEGACY_GRANT_DELETED' OR SQLERRM NOT LIKE '%FOLGA_LEGADA_NAO_RECONCILIADA%' THEN RAISE; END IF;
  END;

  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes_auditoria WHERE movimentacao_id=v_mov.id AND operacao='INSERT')
     OR (SELECT count(*) FROM public.bh_fixture_notifications WHERE request_id=v_solicitacao.id)<2 THEN
    RAISE EXCEPTION 'ASSERT_AUDIT_OR_NOTIFICATION_NOT_PRESERVED';
  END IF;
  IF (SELECT count(*) FROM public.banco_horas_folgas_unidades_historico WHERE folga_unidade_id=v_unidade)<3 THEN
    RAISE EXCEPTION 'ASSERT_UNIT_STATUS_HISTORY_INCOMPLETE';
  END IF;
  BEGIN
    UPDATE public.banco_horas_folgas_unidades_historico SET motivo='tentativa de edição' WHERE folga_unidade_id=v_unidade;
    RAISE EXCEPTION 'ASSERT_APPEND_ONLY_HISTORY_EDIT_ACCEPTED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_APPEND_ONLY_HISTORY_EDIT_ACCEPTED' OR SQLERRM NOT LIKE '%HISTORICO_FOLGA_APPEND_ONLY%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.editar_movimentacao_banco_horas_audit_v1(v_p1,'p1',v_grant.id,
      pg_catalog.jsonb_build_object('tipo','concessao_folga','horas',0,'quantidade_folgas',1,
        'descricao','redução incompatível','data_referencia','2026-12-20','turno',NULL,'turno_descricao',NULL),NULL);
    RAISE EXCEPTION 'ASSERT_PROTECTED_GRANT_REDUCED_BELOW_USED_UNITS';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_PROTECTED_GRANT_REDUCED_BELOW_USED_UNITS' OR SQLERRM NOT LIKE '%FOLGA_COM_RESERVA_OU_UTILIZACAO%' THEN RAISE; END IF;
  END;

  SELECT * INTO v_grant_gerenciavel FROM public.conceder_folga_banco_horas_audit_v1(v_p1,'p1',
    pg_catalog.jsonb_build_object('policial_id',v_policial,'quantidade_folgas',2,'descricao','Mandado sintético gerenciável','data_referencia','2026-12-20'));
  PERFORM public.editar_movimentacao_banco_horas_audit_v1(v_p1,'p1',v_grant_gerenciavel.id,
    pg_catalog.jsonb_build_object('tipo','concessao_folga','horas',0,'quantidade_folgas',1,
      'descricao','Mandado sintético revisado','data_referencia','2026-12-20','turno',NULL,'turno_descricao',NULL),NULL);
  IF (SELECT count(*) FROM public.banco_horas_folgas_unidades WHERE origem_movimentacao_uuid=v_grant_gerenciavel.id AND situacao='disponivel')<>1
     OR (SELECT count(*) FROM public.banco_horas_folgas_unidades WHERE origem_movimentacao_uuid=v_grant_gerenciavel.id AND situacao='revogada')<>1 THEN
    RAISE EXCEPTION 'ASSERT_AVAILABLE_GRANT_EDIT_DID_NOT_REVOKE_EXCESS_UNIT';
  END IF;
  PERFORM public.excluir_movimentacao_banco_horas_audit_v1(v_p1,'p1',v_grant_gerenciavel.id,'exclusão sintética');
  IF (SELECT count(*) FROM public.banco_horas_folgas_unidades WHERE origem_movimentacao_uuid=v_grant_gerenciavel.id AND situacao='revogada')<>2
     OR EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades WHERE origem_movimentacao_uuid=v_grant_gerenciavel.id AND concessao_movimentacao_id IS NOT NULL) THEN
    RAISE EXCEPTION 'ASSERT_AVAILABLE_GRANT_DELETE_DID_NOT_PRESERVE_REVOKED_UNITS';
  END IF;

  INSERT INTO public.banco_horas_solicitacoes
    (id,policial_id,tipo,horas_solicitadas,data_servico,turno,justificativa,origem_dispensa)
  VALUES ('20000000-0000-4000-8000-000000000099',v_policial,'dispensa',6,'2026-12-30','A','débito sintético','banco_horas');
  PERFORM public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000099','deferida',NULL,v_oficial);
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes
    WHERE solicitacao_id='20000000-0000-4000-8000-000000000099' AND tipo='debito'
      AND horas=6 AND descricao='Utilização de 6 horas disponíveis no Banco de Horas') THEN
    RAISE EXCEPTION 'ASSERT_EXPLICIT_HOUR_DEBIT_DESCRIPTION';
  END IF;

  RAISE NOTICE 'BH_FOLGAS_ASSERTIONS|status=PASS|legacy_balance_preserved=3|reserve_consume_release=ok|admin_usage=linked|audit_notifications=preserved';
END;
$$;
