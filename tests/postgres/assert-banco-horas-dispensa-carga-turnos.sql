\set ON_ERROR_STOP on
DO $assert$
DECLARE
  v_caso record;
  v_result public.banco_horas_solicitacoes;
  v_movimentacoes bigint;
  v_total numeric;
BEGIN
  FOR v_caso IN
    SELECT * FROM (VALUES
      ('91000000-0000-4000-8000-000000000001'::uuid,12::numeric,'A'::text,NULL::text),
      ('91000000-0000-4000-8000-000000000002'::uuid,12::numeric,'B'::text,NULL::text),
      ('91000000-0000-4000-8000-000000000003'::uuid,10::numeric,'OUTRO'::text,'14h às 00h'::text),
      ('91000000-0000-4000-8000-000000000004'::uuid,6::numeric,'OUTRO'::text,'06h às 12h'::text),
      ('91000000-0000-4000-8000-000000000005'::uuid,24::numeric,'A+B'::text,NULL::text)
    ) AS casos(id,horas,turno,turno_descricao)
  LOOP
    INSERT INTO public.banco_horas_solicitacoes
      (id,policial_id,tipo,origem_dispensa,horas_solicitadas,data_servico,turno,turno_descricao,justificativa)
    VALUES (v_caso.id,'10000000-0000-4000-8000-000000000003','dispensa','banco_horas',
      v_caso.horas,'2026-12-23',v_caso.turno,v_caso.turno_descricao,'cenário sintético de duração autorizada');
    v_result := public.analisar_solicitacao_banco_horas_v3(
      v_caso.id,'deferida',NULL,'10000000-0000-4000-8000-000000000002');
    IF v_result.horas_solicitadas<>v_caso.horas OR v_result.status<>'deferida' THEN
      RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|requested_duration_not_preserved';
    END IF;
    SELECT count(*),coalesce(sum(horas),0) INTO v_movimentacoes,v_total
    FROM public.banco_horas_movimentacoes
    WHERE solicitacao_id=v_caso.id AND tipo='debito';
    IF v_movimentacoes<>1 OR v_total<>v_caso.horas
       OR NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes
         WHERE solicitacao_id=v_caso.id AND tipo='debito'
           AND horas=v_caso.horas AND turno=v_caso.turno
           AND data_referencia='2026-12-23') THEN
      RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|debit_not_exactly_once';
    END IF;
    BEGIN
      PERFORM public.analisar_solicitacao_banco_horas_v3(
        v_caso.id,'deferida',NULL,'10000000-0000-4000-8000-000000000002');
      RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|duplicate_deferment_was_accepted';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM='BH_DISPENSA_CARGA_ASSERT|duplicate_deferment_was_accepted'
         OR SQLERRM NOT LIKE '%SOLICITACAO_NAO_PENDENTE%' THEN RAISE; END IF;
    END;
  END LOOP;

  BEGIN
    UPDATE public.banco_horas_movimentacoes
       SET turno='A',horas=12
     WHERE solicitacao_id='91000000-0000-4000-8000-000000000005' AND tipo='debito';
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|authorized_ab_debit_edit_was_accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes
      WHERE solicitacao_id='91000000-0000-4000-8000-000000000005'
        AND tipo='debito' AND horas=24 AND turno='A+B') THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|authorized_ab_debit_changed';
  END IF;

  BEGIN
    UPDATE public.banco_horas_movimentacoes
       SET policial_id='10000000-0000-4000-8000-000000000006'
     WHERE solicitacao_id='91000000-0000-4000-8000-000000000005' AND tipo='debito';
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|authorized_ab_policial_edit_was_accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.banco_horas_movimentacoes
       SET data_referencia='2026-12-24'
     WHERE solicitacao_id='91000000-0000-4000-8000-000000000005' AND tipo='debito';
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|authorized_ab_date_edit_was_accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.banco_horas_movimentacoes
       SET turno_descricao='descrição adulterada'
     WHERE solicitacao_id='91000000-0000-4000-8000-000000000005' AND tipo='debito';
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|authorized_ab_description_edit_was_accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.banco_horas_solicitacoes
      (id,policial_id,tipo,origem_dispensa,horas_solicitadas,data_servico,turno,justificativa)
    VALUES ('91000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000003',
      'dispensa','banco_horas',10,'2026-12-23','A','turno A não aceita 10 horas');
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|A_10_was_accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.banco_horas_solicitacoes
      (id,policial_id,tipo,origem_dispensa,horas_solicitadas,data_servico,turno,justificativa)
    VALUES ('91000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000003',
      'dispensa','banco_horas',12,'2026-12-23','A+B','turno A+B exige 24 horas');
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|A+B_12_was_accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.banco_horas_solicitacoes
      (id,policial_id,tipo,origem_dispensa,horas_solicitadas,data_servico,turno,justificativa)
    VALUES ('91000000-0000-4000-8000-000000000013','10000000-0000-4000-8000-000000000003',
      'dispensa','folga',24,'2026-12-23','A+B','folga não aceita dispensa de 24 horas');
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|folga_24_was_accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.banco_horas_solicitacoes
      (id,policial_id,tipo,origem_dispensa,horas_solicitadas,data_servico,turno,justificativa)
    VALUES ('91000000-0000-4000-8000-000000000014','10000000-0000-4000-8000-000000000003',
      'dispensa','banco_horas',24,'2026-12-23','OUTRO','24 horas devem usar A+B');
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|24_other_was_accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  INSERT INTO public.policiais(id,role)
  VALUES ('10000000-0000-4000-8000-000000000006','policial');
  INSERT INTO public.banco_horas_solicitacoes
    (id,policial_id,tipo,origem_dispensa,horas_solicitadas,data_servico,turno,turno_descricao,justificativa)
  VALUES ('91000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000006',
    'dispensa','banco_horas',6,'2026-12-23','OUTRO','06h às 12h','saldo negativo permitido no fluxo atual');
  PERFORM public.analisar_solicitacao_banco_horas_v3(
    '91000000-0000-4000-8000-000000000006','deferida',NULL,'10000000-0000-4000-8000-000000000002');
  IF (SELECT sum(horas) FROM public.banco_horas_movimentacoes
      WHERE policial_id='10000000-0000-4000-8000-000000000006' AND tipo='debito')<>6 THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|insufficient_balance_behavior_changed';
  END IF;

  PERFORM public.analisar_solicitacao_banco_horas_v3(
    '92000000-0000-4000-8000-000000000001','deferida',NULL,'10000000-0000-4000-8000-000000000002');
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes
      WHERE solicitacao_id='92000000-0000-4000-8000-000000000001'
        AND tipo='debito' AND horas=8 AND turno='A') THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_ASSERT|legacy_pending_request_no_longer_analyzable';
  END IF;

  RAISE NOTICE 'BH_DISPENSA_CARGA_ASSERT|status=PASS|scenarios=A12_B12_OTHER10_OTHER6_AB24|exact_debit=ok|duplicate_deferment=blocked|invalid_combinations=blocked|negative_balance=preserved|legacy_pending_decision=preserved|authorized_ab_debit_protected=ok';
END;
$assert$;
