\set ON_ERROR_STOP on
BEGIN;
DO $assertions$
DECLARE v_id uuid; v_msg text; v_s public.banco_horas_solicitacoes%ROWTYPE; v_s_repetida public.banco_horas_solicitacoes%ROWTYPE;
BEGIN
  IF (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000001') IS DISTINCT FROM true
     OR (SELECT anexo_submissao_sha256 FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000001') IS NOT NULL THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|legacy_unreserved_request_not_conservatively_blocked';
  END IF;
  BEGIN
    PERFORM public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000001','indeferida','parecer','10000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|legacy_unreserved_request_was_decidable';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_msg=MESSAGE_TEXT;
    IF v_msg<>'SUBMISSAO_ANEXO_INCOMPLETA' THEN RAISE; END IF;
  END;
  INSERT INTO public.banco_horas_solicitacao_anexos(solicitacao_id,sha256,estado)
  VALUES('20000000-0000-4000-8000-000000000001',repeat('f',64),'PENDENTE_UPLOAD') RETURNING id INTO v_id;
  PERFORM public.confirmar_anexo_solicitacao_banco_horas_v1(
    '10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',v_id);
  IF (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000001') IS DISTINCT FROM false
     OR (SELECT estado FROM public.banco_horas_solicitacao_anexos WHERE id=v_id)<>'DISPONIVEL' THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|legacy_unreserved_request_could_not_resume_with_file';
  END IF;
  IF (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000009') IS DISTINCT FROM true
     OR (SELECT anexo_submissao_sha256 FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000009') IS DISTINCT FROM repeat('e',64) THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|legacy_incomplete_attachment_not_preserved_as_blocked';
  END IF;
  PERFORM public.confirmar_anexo_solicitacao_banco_horas_v1(
    '10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000009',
    (SELECT id FROM public.banco_horas_solicitacao_anexos WHERE solicitacao_id='20000000-0000-4000-8000-000000000009'));
  IF (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000009') IS DISTINCT FROM false
     OR (SELECT estado FROM public.banco_horas_solicitacao_anexos WHERE solicitacao_id='20000000-0000-4000-8000-000000000009')<>'DISPONIVEL' THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|legacy_incomplete_attachment_could_not_resume';
  END IF;
  INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo,anexo_submissao_pendente)
  VALUES('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','inclusao_horas',false);
  IF NOT EXISTS (SELECT 1 FROM public.notificacoes_internas WHERE banco_horas_solicitacao_id='20000000-0000-4000-8000-000000000002') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|no_attachment_not_immediately_notified';
  END IF;
  INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo)
  VALUES('20000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001','dispensa');
  IF (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000007') IS DISTINCT FROM true
     OR EXISTS (SELECT 1 FROM public.notificacoes_internas WHERE banco_horas_solicitacao_id='20000000-0000-4000-8000-000000000007') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|old_protocol_insert_was_not_fail_closed';
  END IF;
  BEGIN
    PERFORM public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000007','indeferida','parecer','10000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|old_protocol_dispensa_was_decidable';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_msg=MESSAGE_TEXT;
    IF v_msg<>'SUBMISSAO_ANEXO_INCOMPLETA' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.solicitar_dispensa_folga_banco_horas_idempotente_v1(
      '10000000-0000-4000-8000-000000000001',12,'2026-12-28','A',NULL,'fixture','001',
      '30000000-0000-4000-8000-000000000099',repeat('9',64));
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|legacy_dispensa_rpc_accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    GET STACKED DIAGNOSTICS v_msg=MESSAGE_TEXT;
    IF v_msg<>'BH_SUBMISSION_PROTOCOL_REQUIRED' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.solicitar_dispensa_folga_banco_horas_protocolo_v2(
      '10000000-0000-4000-8000-000000000001',6,'2026-12-28','A',NULL,'fixture','002',
      '30000000-0000-4000-8000-000000000098',repeat('8',64),NULL,false,NULL);
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|protocol_v2_accepted_null_version';
  EXCEPTION WHEN invalid_parameter_value THEN
    GET STACKED DIAGNOSTICS v_msg=MESSAGE_TEXT;
    IF v_msg<>'BH_SUBMISSION_PROTOCOL_INVALID' THEN RAISE; END IF;
  END;
  SELECT * INTO v_s FROM public.solicitar_dispensa_folga_banco_horas_protocolo_v2(
    '10000000-0000-4000-8000-000000000001',12,'2026-12-28','A',NULL,'fixture','001',
    '30000000-0000-4000-8000-000000000007',repeat('7',64),2,false,NULL);
  IF v_s.anexo_submissao_pendente IS DISTINCT FROM false
     OR (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id=v_s.id) IS DISTINCT FROM false
     OR NOT EXISTS (SELECT 1 FROM public.notificacoes_internas WHERE banco_horas_solicitacao_id=v_s.id) THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|idempotent_dispensa_rpc_did_not_mark_explicit_no_attachment';
  END IF;
  SELECT * INTO v_s_repetida FROM public.solicitar_dispensa_folga_banco_horas_protocolo_v2(
    '10000000-0000-4000-8000-000000000001',12,'2026-12-28','A',NULL,'fixture','001',
    '30000000-0000-4000-8000-000000000007',repeat('7',64),2,false,NULL);
  IF v_s_repetida.id IS DISTINCT FROM v_s.id
     OR (SELECT count(*) FROM public.notificacoes_internas WHERE banco_horas_solicitacao_id=v_s.id)<>1 THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|dispensa_rpc_retry_changed_identity_or_duplicated_notification';
  END IF;

  BEGIN
    PERFORM public.solicitar_dispensa_folga_banco_horas_protocolo_v2(
      '10000000-0000-4000-8000-000000000001',6,'2026-12-28','A',NULL,'fixture attachment','002',
      '30000000-0000-4000-8000-000000000008',repeat('8',64),2,true,NULL);
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|protocol_v2_dispensa_rpc_accepted_attachment_intent';
  EXCEPTION WHEN invalid_parameter_value THEN
    GET STACKED DIAGNOSTICS v_msg=MESSAGE_TEXT;
    IF v_msg<>'BH_SUBMISSION_PROTOCOL_INVALID' THEN RAISE; END IF;
  END;

  -- A intenção está na mesma linha/INSERT: a janela anterior à reserva já bloqueia.
  INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo,anexo_submissao_pendente,anexo_submissao_sha256)
  VALUES('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','inclusao_horas',true,repeat('a',64));
  IF EXISTS (SELECT 1 FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000003' AND status='pendente' AND NOT anexo_submissao_pendente)
     OR EXISTS (SELECT 1 FROM public.notificacoes_internas WHERE banco_horas_solicitacao_id='20000000-0000-4000-8000-000000000003') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|preparation_visible_or_notified_before_reservation';
  END IF;
  IF pg_catalog.has_table_privilege('service_role','public.banco_horas_submissao_liberacoes_internas','INSERT') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|api_role_can_forge_release_authorization';
  END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_submission_release','confirmar_anexo',true);
  BEGIN
    UPDATE public.banco_horas_solicitacoes SET anexo_submissao_pendente=false
     WHERE id='20000000-0000-4000-8000-000000000003';
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|session_setting_bypassed_release_guard';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  PERFORM pg_catalog.set_config('log2cia.bh_submission_release','',true);
  BEGIN
    PERFORM public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000003','deferida',NULL,'10000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|premature_decision_was_allowed';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_msg=MESSAGE_TEXT;
    IF v_msg<>'SUBMISSAO_ANEXO_INCOMPLETA' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes WHERE solicitacao_id='20000000-0000-4000-8000-000000000003') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|incomplete_decision_changed_balance';
  END IF;

  INSERT INTO public.banco_horas_solicitacao_anexos(solicitacao_id,sha256,estado)
  VALUES('20000000-0000-4000-8000-000000000003',repeat('a',64),'PENDENTE_UPLOAD') RETURNING id INTO v_id;
  BEGIN
    PERFORM public.confirmar_anexo_solicitacao_banco_horas_v1('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003',v_id);
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|wrong_owner_confirmed';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  PERFORM public.confirmar_anexo_solicitacao_banco_horas_v1('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003',v_id);
  IF (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000003')
     OR (SELECT estado FROM public.banco_horas_solicitacao_anexos WHERE id=v_id)<>'DISPONIVEL'
     OR NOT EXISTS (SELECT 1 FROM public.notificacoes_internas WHERE banco_horas_solicitacao_id='20000000-0000-4000-8000-000000000003') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|confirmation_not_atomically_released';
  END IF;
  IF EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes WHERE solicitacao_id='20000000-0000-4000-8000-000000000003') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|confirmation_changed_balance';
  END IF;
  PERFORM public.confirmar_anexo_solicitacao_banco_horas_v1('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003',v_id);
  IF (SELECT count(*) FROM public.notificacoes_internas WHERE banco_horas_solicitacao_id='20000000-0000-4000-8000-000000000003')<>1 THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|idempotent_confirmation_duplicated_notification';
  END IF;
  PERFORM public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000003','deferida',NULL,'10000000-0000-4000-8000-000000000002');
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE solicitacao_id='20000000-0000-4000-8000-000000000003')<>1 THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|completed_request_decision_not_accounted_once';
  END IF;

  INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo,anexo_submissao_pendente,anexo_submissao_sha256)
  VALUES('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','inclusao_horas',true,repeat('b',64));
  PERFORM public.concluir_solicitacao_sem_anexo_banco_horas_v1('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000004');
  IF (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000004')
     OR NOT EXISTS (SELECT 1 FROM public.notificacoes_internas WHERE banco_horas_solicitacao_id='20000000-0000-4000-8000-000000000004') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|explicit_no_attachment_completion_failed';
  END IF;
  SELECT * INTO v_s FROM public.concluir_solicitacao_sem_anexo_banco_horas_v1('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000004');
  IF v_s.id IS DISTINCT FROM '20000000-0000-4000-8000-000000000004'::uuid
     OR v_s.anexo_submissao_pendente IS DISTINCT FROM false
     OR (SELECT count(*) FROM public.notificacoes_internas WHERE banco_horas_solicitacao_id='20000000-0000-4000-8000-000000000004')<>1 THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|idempotent_no_attachment_completion_duplicated_notification';
  END IF;

  INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo,anexo_submissao_pendente,anexo_submissao_sha256)
  VALUES('20000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','inclusao_horas',true,repeat('c',64));
  INSERT INTO public.banco_horas_solicitacao_anexos(solicitacao_id,sha256,estado)
  VALUES('20000000-0000-4000-8000-000000000005',repeat('c',64),'PENDENTE_UPLOAD');
  PERFORM public.concluir_solicitacao_sem_anexo_banco_horas_v1('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000005');
  IF (SELECT estado FROM public.banco_horas_solicitacao_anexos WHERE solicitacao_id='20000000-0000-4000-8000-000000000005')<>'CANCELADO'
     OR (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000005') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|skip_did_not_preserve_tombstone_and_release';
  END IF;

  -- Requisição antiga sem intenção explícita fica bloqueada pelo trigger.
  INSERT INTO public.banco_horas_solicitacoes(id,policial_id,tipo)
  VALUES('20000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000001','inclusao_horas');
  IF (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000008') IS DISTINCT FROM true
     OR EXISTS (SELECT 1 FROM public.notificacoes_internas WHERE banco_horas_solicitacao_id='20000000-0000-4000-8000-000000000008') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|legacy_instance_insert_not_fail_closed';
  END IF;
  BEGIN
    PERFORM public.analisar_solicitacao_banco_horas_v3('20000000-0000-4000-8000-000000000008','indeferida','parecer','10000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|legacy_instance_premature_decision_allowed';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_msg=MESSAGE_TEXT;
    IF v_msg<>'SUBMISSAO_ANEXO_INCOMPLETA' THEN RAISE; END IF;
  END;
  PERFORM public.concluir_solicitacao_sem_anexo_banco_horas_v1('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000008');
  IF (SELECT anexo_submissao_pendente FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000008') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'BH_SUBMISSION_ASSERT|legacy_instance_recovery_failed';
  END IF;
END
$assertions$;
ROLLBACK;
