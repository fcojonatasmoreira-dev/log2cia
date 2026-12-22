\set ON_ERROR_STOP on
DO $assert$
DECLARE
  v_solicitacao uuid;
  v_reserva uuid;
  v_unidade_reservada uuid;
BEGIN
  IF (SELECT count(*) FROM public.banco_horas_folgas_unidades
      WHERE policial_id='10000000-0000-4000-8000-000000000010')<>4
     OR (SELECT count(*) FROM public.banco_horas_folgas_unidades
      WHERE policial_id='10000000-0000-4000-8000-000000000010' AND situacao='revogada'
        AND origem_movimentacao_uuid IS NULL)<>2
     OR (SELECT count(*) FROM public.banco_horas_folgas_unidades
      WHERE policial_id='10000000-0000-4000-8000-000000000010'
        AND origem_movimentacao_uuid='30000000-0000-4000-8000-000000000010'
        AND concessao_movimentacao_id=origem_movimentacao_uuid AND situacao='disponivel')<>1
     OR (SELECT count(*) FROM public.banco_horas_folgas_unidades
      WHERE policial_id='10000000-0000-4000-8000-000000000010'
        AND origem_movimentacao_uuid='30000000-0000-4000-8000-000000000010'
        AND concessao_movimentacao_id=origem_movimentacao_uuid AND situacao='reservada')<>1 THEN
    RAISE EXCEPTION 'ASSERT_SAFE_UNITS_NOT_RECONCILED_ONE_TO_ONE';
  END IF;

  SELECT s.id,r.id,r.folga_unidade_id INTO v_solicitacao,v_reserva,v_unidade_reservada
  FROM public.banco_horas_solicitacoes s
  JOIN public.banco_horas_folgas_reservas r ON r.solicitacao_id=s.id
  JOIN public.banco_horas_folgas_unidades u ON u.id=r.folga_unidade_id
  WHERE s.policial_id='10000000-0000-4000-8000-000000000010'
    AND s.status='pendente' AND r.situacao='reservada'
    AND u.origem_movimentacao_uuid='30000000-0000-4000-8000-000000000010';
  IF v_solicitacao IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.banco_horas_folgas_reservas_historico h
    WHERE h.reserva_id=v_reserva AND h.solicitacao_id=v_solicitacao
      AND h.evento='reconciliacao_inequivoca' AND h.ator_id IS NULL
      AND h.unidade_anterior_id<>h.unidade_nova_id
      AND h.unidade_nova_id=v_unidade_reservada
      AND h.motivo='Origem individual comprovada por concessão única sem utilização contabilizada'
  ) THEN RAISE EXCEPTION 'ASSERT_RESERVATION_NOT_PRESERVED_WITH_SYSTEM_HISTORY'; END IF;

  IF (SELECT sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                      WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END)
      FROM public.banco_horas_movimentacoes WHERE policial_id='10000000-0000-4000-8000-000000000010')<>2
     OR (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE policial_id='10000000-0000-4000-8000-000000000010')<>1 THEN
    RAISE EXCEPTION 'ASSERT_LEDGER_OR_BALANCE_CHANGED';
  END IF;

  IF (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE policial_id='10000000-0000-4000-8000-000000000011')<>2
     OR (SELECT sum(quantidade_folgas) FROM public.banco_horas_movimentacoes WHERE policial_id='10000000-0000-4000-8000-000000000011')<>2
     OR (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE policial_id='10000000-0000-4000-8000-000000000011' AND tipo='utilizacao_folga')<>0
     OR (SELECT sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                         WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END)
         FROM public.banco_horas_movimentacoes WHERE policial_id='10000000-0000-4000-8000-000000000011')<>2 THEN
    RAISE EXCEPTION 'ASSERT_AMBIGUOUS_LEDGER_OR_BALANCE_CHANGED';
  END IF;

  IF (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE policial_id='10000000-0000-4000-8000-000000000012')<>2
     OR (SELECT sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                         WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END)
         FROM public.banco_horas_movimentacoes WHERE policial_id='10000000-0000-4000-8000-000000000012')<>1
     OR (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE policial_id='10000000-0000-4000-8000-000000000012' AND tipo='utilizacao_folga')<>1 THEN
    RAISE EXCEPTION 'ASSERT_CONSUMED_LEDGER_OR_BALANCE_CHANGED';
  END IF;

  IF (SELECT count(*) FROM public.banco_horas_folgas_unidades
      WHERE policial_id='10000000-0000-4000-8000-000000000011'
        AND situacao='legado_nao_reconciliado')<>2
     OR (SELECT count(*) FROM public.banco_horas_folgas_unidades
      WHERE policial_id='10000000-0000-4000-8000-000000000011'
        AND origem_movimentacao_uuid IS NULL AND situacao='disponivel')<>2 THEN
    RAISE EXCEPTION 'ASSERT_MULTIPLE_GRANTS_CASE_WAS_CHANGED';
  END IF;

  IF (SELECT count(*) FROM public.banco_horas_folgas_unidades
      WHERE policial_id='10000000-0000-4000-8000-000000000012'
        AND situacao='legado_nao_reconciliado')<>2
     OR (SELECT count(*) FROM public.banco_horas_folgas_unidades
      WHERE policial_id='10000000-0000-4000-8000-000000000012'
        AND origem_movimentacao_uuid IS NULL AND situacao='utilizada')<>1
     OR (SELECT count(*) FROM public.banco_horas_folgas_unidades
      WHERE policial_id='10000000-0000-4000-8000-000000000012'
        AND origem_movimentacao_uuid IS NULL AND situacao='disponivel')<>1 THEN
    RAISE EXCEPTION 'ASSERT_USED_GRANT_CASE_WAS_CHANGED';
  END IF;

  IF (SELECT count(*) FROM public.banco_horas_folgas_reservas_historico
      WHERE evento='reconciliacao_inequivoca' AND ator_id IS NULL AND length(pg_catalog.btrim(motivo))>0)<>1
     OR (SELECT count(*) FROM public.banco_horas_folgas_unidades_historico
      WHERE motivo LIKE '%Origem histórica reconciliada%' OR motivo LIKE '%Unidade anônima substituída%')<>4 THEN
    RAISE EXCEPTION 'ASSERT_APPEND_ONLY_RECONCILIATION_HISTORY_MISSING';
  END IF;

  BEGIN
    UPDATE public.banco_horas_folgas_reservas_historico
    SET motivo='tentativa sintética de alterar histórico'
    WHERE evento='reconciliacao_inequivoca';
    RAISE EXCEPTION 'ASSERT_RESERVATION_HISTORY_NOT_APPEND_ONLY';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_RESERVATION_HISTORY_NOT_APPEND_ONLY' THEN RAISE; END IF;
    IF SQLERRM<>'BH_FOLGA_RESERVA_HISTORICO_APPEND_ONLY' THEN RAISE; END IF;
  END;

  BEGIN
    DELETE FROM public.banco_horas_folgas_unidades_historico
    WHERE motivo LIKE '%Origem histórica reconciliada%';
    RAISE EXCEPTION 'ASSERT_UNIT_HISTORY_NOT_APPEND_ONLY';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='ASSERT_UNIT_HISTORY_NOT_APPEND_ONLY' THEN RAISE; END IF;
    IF SQLERRM<>'HISTORICO_FOLGA_APPEND_ONLY' THEN RAISE; END IF;
  END;
END;
$assert$;

SELECT 'BH_FOLGA_RECONCILIATION_TEST|status=PASS|safe=1|ambiguous=2|balance=preserved|reservations=preserved|history=append_only|repeat_apply=rollback_safe';
