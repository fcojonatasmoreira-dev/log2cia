DO $$
DECLARE
  v_escala public.drso_escalas%rowtype;
  v_estado text;
  v_selecionados integer;
  v_fechamento_repetido boolean := false;
  v_fechada_em_anterior timestamptz;
  v_fechada_por_anterior uuid;
  v_reabertura_repetida boolean := false;
BEGIN
  IF (SELECT count(*) FROM public.drso_escalas_auditoria
      WHERE escala_id IN ('20000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000007'))<>0 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|migration_backfilled_unavailable_history';
  END IF;
  PERFORM public.reabrir_drso_escala_v1('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002');
  IF (SELECT count(*) FROM public.drso_escalas_auditoria
      WHERE escala_id='20000000-0000-4000-8000-000000000004'
        AND estado_anterior='fechada' AND estado_novo='aberta'
        AND ator_id='10000000-0000-4000-8000-000000000002'
        AND fechada_em_anterior='2026-12-01 09:15:00+00'::timestamptz
        AND fechada_por_anterior='10000000-0000-4000-8000-000000000001')<>1 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|available_legacy_closure_not_preserved';
  END IF;
  BEGIN
    PERFORM public.reabrir_drso_escala_v1('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='ESCALA_NAO_FECHADA' THEN v_reabertura_repetida:=true; ELSE RAISE; END IF;
  END;
  IF NOT v_reabertura_repetida OR (SELECT count(*) FROM public.drso_escalas_auditoria
      WHERE escala_id='20000000-0000-4000-8000-000000000004')<>1 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|repeated_reopen_created_duplicate_event';
  END IF;
  PERFORM public.reabrir_drso_escala_v1('20000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000002');
  IF (SELECT count(*) FROM public.drso_escalas_auditoria
      WHERE escala_id='20000000-0000-4000-8000-000000000007'
        AND estado_anterior='fechada' AND estado_novo='aberta'
        AND fechada_em_anterior IS NULL AND fechada_por_anterior IS NULL)<>1 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|missing_legacy_closure_data_was_invented';
  END IF;

  INSERT INTO public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas,regras)
  VALUES ('20000000-0000-4000-8000-000000000006',date '2041-01-10',time '06:00',time '12:00',2,'{}');
  INSERT INTO public.drso_voluntarios(escala_id,policial_id,status,origem,funcao,realizacao_status)
  VALUES
    ('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','selecionado','voluntariado','Comandante','LEGADO_NAO_CONFIRMADO'),
    ('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000002','selecionado','voluntariado','Motorista','LEGADO_NAO_CONFIRMADO');

  SELECT count(*) INTO v_selecionados FROM public.drso_voluntarios
  WHERE escala_id='20000000-0000-4000-8000-000000000006' AND status='selecionado';
  IF v_selecionados<>2 THEN RAISE EXCEPTION 'DRSO_VAR_ASSERT|open_preselection_or_vacancies'; END IF;

  PERFORM public.publicar_drso_escala_v1('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001');
  SELECT * INTO v_escala FROM public.drso_escalas WHERE id='20000000-0000-4000-8000-000000000006';
  SELECT count(*) INTO v_selecionados FROM public.drso_voluntarios
  WHERE escala_id=v_escala.id AND status='selecionado' AND realizacao_status='PROGRAMADO';
  IF v_escala.status<>'fechada' OR v_escala.vagas<>2 OR v_selecionados<>2 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|close_did_not_publish_exact_preselection';
  END IF;
  IF (SELECT count(*) FROM public.drso_escalas_auditoria
      WHERE escala_id=v_escala.id AND estado_anterior='aberta' AND estado_novo='fechada'
        AND ator_id='10000000-0000-4000-8000-000000000001'
        AND fechada_em_nova=v_escala.fechada_em AND fechada_por_nova=v_escala.fechada_por)<>1 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|first_close_audit_missing_or_duplicated';
  END IF;
  v_fechada_em_anterior:=v_escala.fechada_em;
  v_fechada_por_anterior:=v_escala.fechada_por;

  PERFORM public.reabrir_drso_escala_v1('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000002');
  SELECT count(*) INTO v_selecionados FROM public.drso_voluntarios
  WHERE escala_id='20000000-0000-4000-8000-000000000006'
    AND status='selecionado' AND realizacao_status='PROGRAMADO';
  IF (SELECT status FROM public.drso_escalas WHERE id='20000000-0000-4000-8000-000000000006')<>'aberta'
     OR (SELECT fechada_em FROM public.drso_escalas WHERE id='20000000-0000-4000-8000-000000000006') IS NOT NULL
     OR (SELECT fechada_por FROM public.drso_escalas WHERE id='20000000-0000-4000-8000-000000000006') IS NOT NULL
     OR v_selecionados<>2 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|reopen_did_not_preserve_preselection';
  END IF;
  IF (SELECT count(*) FROM public.drso_escalas_auditoria
      WHERE escala_id='20000000-0000-4000-8000-000000000006'
        AND estado_anterior='fechada' AND estado_novo='aberta'
        AND ator_id='10000000-0000-4000-8000-000000000002'
        AND fechada_em_anterior=v_fechada_em_anterior
        AND fechada_por_anterior=v_fechada_por_anterior
        AND fechada_em_nova IS NULL AND fechada_por_nova IS NULL)<>1 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|reopen_audit_did_not_preserve_previous_closure';
  END IF;

  UPDATE public.drso_escalas SET horario_inicio=time '07:00',horario_fim=time '14:00'
  WHERE id='20000000-0000-4000-8000-000000000006' AND status='aberta';
  IF NOT FOUND THEN RAISE EXCEPTION 'DRSO_VAR_ASSERT|edit_after_reopen_failed'; END IF;
  IF (SELECT count(*) FROM public.drso_voluntarios
      WHERE escala_id='20000000-0000-4000-8000-000000000006' AND status='selecionado')<>2 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|edit_changed_vacancy_count';
  END IF;

  PERFORM public.publicar_drso_escala_v1('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001');
  SELECT realizacao_status INTO v_estado FROM public.drso_voluntarios
  WHERE escala_id='20000000-0000-4000-8000-000000000006' AND policial_id='10000000-0000-4000-8000-000000000001';
  IF v_estado<>'PROGRAMADO' OR
     (SELECT count(*) FROM public.drso_voluntarios WHERE escala_id='20000000-0000-4000-8000-000000000006')<>2 OR
     (SELECT vagas FROM public.drso_escalas WHERE id='20000000-0000-4000-8000-000000000006')<>2 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|second_close_duplicate_or_vacancy_mismatch';
  END IF;
  IF (SELECT count(*) FROM public.drso_escalas_auditoria
      WHERE escala_id='20000000-0000-4000-8000-000000000006')<>3 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|expected_three_transition_events';
  END IF;

  BEGIN
    PERFORM public.publicar_drso_escala_v1('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='ESCALA_NAO_ABERTA' THEN v_fechamento_repetido:=true; ELSE RAISE; END IF;
  END;
  IF NOT v_fechamento_repetido THEN RAISE EXCEPTION 'DRSO_VAR_ASSERT|closed_scale_was_published_twice'; END IF;
  IF (SELECT count(*) FROM public.drso_escalas_auditoria
      WHERE escala_id='20000000-0000-4000-8000-000000000006')<>3 THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|repeated_close_created_duplicate_event';
  END IF;

  RAISE NOTICE 'DRSO_VAR_LIFECYCLE|status=PASS|selected=2|first_close=audited|reopen=prior_closure_preserved|edit=07:00-14:00|second_close=audited_once|vacancies=2|no_backfill=true|unknown_history_not_invented=true';
END $$;
