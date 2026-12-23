\set ON_ERROR_STOP on
BEGIN;

DO $homologation$
DECLARE
  v_master uuid;
  v_oficial uuid;
  v_policial uuid;
  v_mov public.banco_horas_movimentacoes;
  v_estorno public.banco_horas_folgas_estornos;
  v_unit uuid;
  v_other_unit uuid;
  v_origin uuid;
  v_reused_unit uuid;
  v_hours_before numeric;
  v_hours_after numeric;
  v_balance integer;
  v_units integer;
  v_linked uuid;
  v_request uuid;
  v_deferred public.banco_horas_solicitacoes;
  v_linked_mov public.banco_horas_movimentacoes;
BEGIN
  SELECT id INTO STRICT v_master FROM public.policiais
    WHERE pg_catalog.lower(pg_catalog.btrim(role))='master' ORDER BY id LIMIT 1;
  SELECT id INTO STRICT v_oficial FROM public.policiais
    WHERE pg_catalog.lower(pg_catalog.btrim(role))='oficial' ORDER BY id LIMIT 1;
  SELECT u.policial_id INTO STRICT v_policial
  FROM public.banco_horas_folgas_unidades u
  WHERE u.situacao='disponivel'
    AND NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas r
                    WHERE r.folga_unidade_id=u.id AND r.situacao IN ('reservada','consumida'))
  GROUP BY u.policial_id
  HAVING count(*)>=2
  ORDER BY u.policial_id LIMIT 1;

  SELECT coalesce(sum(CASE WHEN tipo='credito' THEN horas WHEN tipo='debito' THEN -horas
                           WHEN tipo='ajuste_zeragem' THEN horas ELSE 0 END),0)
  INTO v_hours_before FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;

  -- Master realiza e estorna uma utilização manual. O wrapper v2 seleciona
  -- a unidade disponível pela mesma ordenação usada em produção.
  v_mov := public.registrar_utilizacao_folga_banco_horas_v2(
    v_policial, DATE '2026-12-23', 10, NULL, NULL, 'homologacao sintetica estorno', v_master);
  SET CONSTRAINTS banco_horas_folga_utilizacao_ativa_v1 IMMEDIATE;
  v_unit := v_mov.folga_unidade_id;
  SELECT u.id INTO STRICT v_other_unit
  FROM public.banco_horas_folgas_unidades u
  WHERE u.policial_id=v_policial AND u.situacao='disponivel' AND u.id<>v_unit
    AND NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas r
                    WHERE r.folga_unidade_id=u.id AND r.situacao IN ('reservada','consumida'))
  ORDER BY u.id LIMIT 1;
  SELECT origem_movimentacao_uuid INTO v_origin
  FROM public.banco_horas_folgas_unidades WHERE id=v_unit;
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas
                 WHERE folga_unidade_id=v_unit AND movimentacao_id=v_mov.id AND policial_id=v_policial) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|active_use_not_registered';
  END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',v_master::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role','master',true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','rpc_utilizacao_folga_v2',true);
  BEGIN
    INSERT INTO public.banco_horas_movimentacoes
      (policial_id,tipo,horas,quantidade_folgas,horas_servico,descricao,data_referencia,
       registrado_por,folga_unidade_id)
    VALUES (v_policial,'utilizacao_folga',0,1,10,'tentativa sintetica de consumo duplicado',
            DATE '2026-12-23',v_master,v_unit);
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|duplicate_consumption_accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='BH_FOLGA_ESTORNO_TEST|duplicate_consumption_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'BH_FOLGA_UNIDADE_JA_UTILIZADA' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes
      WHERE folga_unidade_id=v_unit AND tipo='utilizacao_folga')<>1
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas
                    WHERE folga_unidade_id=v_unit AND movimentacao_id=v_mov.id) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|duplicate_consumption_changed_state';
  END IF;
  v_estorno := public.estornar_utilizacao_folga_banco_horas_v1(
    v_master,'master',v_mov.id,'teste isolado autorizado');
  IF v_estorno.movimentacao_original_id<>v_mov.id OR v_estorno.folga_unidade_id<>v_unit
     OR v_estorno.ator_id<>v_master OR v_estorno.ocorrido_em IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|master_audit_link';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes
                 WHERE id=v_mov.id AND tipo='utilizacao_folga' AND horas=0
                   AND quantidade_folgas=1 AND folga_unidade_id=v_unit AND solicitacao_id IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades
                    WHERE id=v_unit AND situacao='disponivel'
                      AND origem_movimentacao_uuid IS NOT DISTINCT FROM v_origin) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|master_original_or_same_unit';
  END IF;
  IF EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas
             WHERE folga_unidade_id=v_unit OR movimentacao_id=v_mov.id) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|active_use_not_released_after_estorno';
  END IF;
  BEGIN
    PERFORM public.estornar_utilizacao_folga_banco_horas_v1(
      v_master,'master',v_mov.id,'duplicado deve falhar');
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|duplicate_accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='BH_FOLGA_ESTORNO_TEST|duplicate_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'BH_FOLGA_ESTORNO_JA_REALIZADO' THEN RAISE; END IF;
  END;

  -- Reutiliza a mesma unidade e autoriza o segundo ciclo como Oficial.
  SET CONSTRAINTS banco_horas_folga_utilizacao_ativa_v1 DEFERRED;
  v_mov := public.registrar_utilizacao_folga_banco_horas_v2(
    v_policial, DATE '2026-12-23', 10, NULL, NULL, 'homologacao sintetica segundo ciclo', v_oficial);
  SET CONSTRAINTS banco_horas_folga_utilizacao_ativa_v1 IMMEDIATE;
  v_reused_unit := v_mov.folga_unidade_id;
  IF v_reused_unit<>v_unit THEN RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|same_unit_not_reused'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas
                 WHERE folga_unidade_id=v_unit AND movimentacao_id=v_mov.id AND policial_id=v_policial) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|active_use_reuse_not_registered';
  END IF;
  v_estorno := public.estornar_utilizacao_folga_banco_horas_v1(
    v_oficial,'oficial',v_mov.id,'segundo ciclo isolado autorizado');
  IF v_estorno.ator_id<>v_oficial OR v_estorno.folga_unidade_id<>v_unit THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|official_actor_or_unit';
  END IF;
  IF EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas
             WHERE folga_unidade_id=v_unit OR movimentacao_id=v_mov.id) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|second_active_use_not_released';
  END IF;

  -- Exercita M1/M3: deferimento consome a reserva; aplicação à escala troca
  -- a unidade provisória. A trigger diferida deve guardar o vínculo final.
  SET CONSTRAINTS banco_horas_folga_utilizacao_ativa_v1 DEFERRED;
  v_deferred := public.solicitar_dispensa_folga_banco_horas_v1(
    v_policial,v_other_unit,10,DATE '2026-12-23','A',NULL,
    'homologacao sintetica consumo vinculado',NULL);
  v_deferred := public.analisar_solicitacao_banco_horas_v3(
    v_deferred.id,'deferida','homologacao sintetica',v_master);
  SET CONSTRAINTS banco_horas_folga_utilizacao_ativa_v1 IMMEDIATE;
  SELECT * INTO STRICT v_linked_mov
  FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_deferred.id;
  SET CONSTRAINTS banco_horas_folga_utilizacao_ativa_v1 DEFERRED;
  v_deferred := public.aplicar_dispensa_folga_escala_banco_horas_v1(
    v_deferred.id,v_reused_unit,v_master);
  SET CONSTRAINTS banco_horas_folga_utilizacao_ativa_v1 IMMEDIATE;
  SELECT * INTO STRICT v_linked_mov
  FROM public.banco_horas_movimentacoes WHERE solicitacao_id=v_deferred.id;
  IF NOT EXISTS (
       SELECT 1 FROM public.banco_horas_folgas_reservas r
       JOIN public.banco_horas_folgas_utilizacoes_ativas a
         ON a.folga_unidade_id=r.folga_unidade_id
       WHERE r.solicitacao_id=v_deferred.id AND r.situacao='consumida'
         AND a.movimentacao_id=v_linked_mov.id
         AND r.folga_unidade_id=v_linked_mov.folga_unidade_id
         AND r.folga_unidade_id=v_reused_unit
     ) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|m3_reassignment_not_registered';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades
                 WHERE id=v_other_unit AND situacao='disponivel')
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades
                    WHERE id=v_reused_unit AND situacao='utilizada') THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|m3_reassignment_unit_state';
  END IF;
  SELECT coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)
         + (SELECT count(*) FROM public.banco_horas_folgas_estornos e
            JOIN public.banco_horas_movimentacoes m ON m.id=e.movimentacao_original_id
            WHERE m.policial_id=v_policial)
  INTO v_balance FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  SELECT count(*) FILTER (WHERE situacao IN ('disponivel','reservada'))
  INTO v_units FROM public.banco_horas_folgas_unidades WHERE policial_id=v_policial;
  IF v_balance<>v_units THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|m3_ledger_units_inconsistent';
  END IF;

  SELECT coalesce(sum(CASE WHEN tipo='credito' THEN horas WHEN tipo='debito' THEN -horas
                           WHEN tipo='ajuste_zeragem' THEN horas ELSE 0 END),0)
  INTO v_hours_after FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  SELECT coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)
         + (SELECT count(*) FROM public.banco_horas_folgas_estornos e
            JOIN public.banco_horas_movimentacoes m ON m.id=e.movimentacao_original_id
            WHERE m.policial_id=v_policial)
  INTO v_balance FROM public.banco_horas_movimentacoes WHERE policial_id=v_policial;
  SELECT count(*) FILTER (WHERE situacao IN ('disponivel','reservada'))
  INTO v_units FROM public.banco_horas_folgas_unidades WHERE policial_id=v_policial;
  IF v_hours_before IS DISTINCT FROM v_hours_after OR v_balance<>v_units THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|hours_or_accounting_balance';
  END IF;

  -- Simula uma reserva ativa incompatível com uma utilização manual. A
  -- solicitação/reserva é sintética e todo o bloco termina em ROLLBACK.
  SET CONSTRAINTS banco_horas_folga_utilizacao_ativa_v1 DEFERRED;
  v_mov := public.registrar_utilizacao_folga_banco_horas_v2(
    v_policial, DATE '2026-12-23', 10, NULL, NULL, 'homologacao sintetica reserva', v_master);
  SET CONSTRAINTS banco_horas_folga_utilizacao_ativa_v1 IMMEDIATE;
  v_unit := v_mov.folga_unidade_id;
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas
                 WHERE folga_unidade_id=v_unit AND movimentacao_id=v_mov.id) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|reserved_case_active_use_missing';
  END IF;
  INSERT INTO public.banco_horas_solicitacoes
    (policial_id,tipo,origem_dispensa,horas_solicitadas,data_servico,turno,justificativa,status)
  VALUES (v_policial,'dispensa','folga',12,DATE '2026-12-24','A',
          'reserva sintetica para teste de bloqueio','pendente')
  RETURNING id INTO v_request;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',v_policial::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role','policial',true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','homologacao_estorno_reserva',true);
  INSERT INTO public.banco_horas_folgas_reservas
    (folga_unidade_id,solicitacao_id,situacao,solicitada_por)
  VALUES (v_unit,v_request,'reservada',v_policial);
  BEGIN
    PERFORM public.estornar_utilizacao_folga_banco_horas_v1(
      v_master,'master',v_mov.id,'unidade reservada deve bloquear');
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|reserved_unit_accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='BH_FOLGA_ESTORNO_TEST|reserved_unit_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'BH_FOLGA_ESTORNO_UNIDADE_RESERVADA' THEN RAISE; END IF;
  END;
  UPDATE public.banco_horas_folgas_reservas
  SET situacao='consumida',consumida_em=pg_catalog.clock_timestamp()
  WHERE folga_unidade_id=v_unit AND solicitacao_id=v_request;
  BEGIN
    PERFORM public.estornar_utilizacao_folga_banco_horas_v1(
      v_master,'master',v_mov.id,'unidade consumida deve bloquear');
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|consumed_unit_accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='BH_FOLGA_ESTORNO_TEST|consumed_unit_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'BH_FOLGA_ESTORNO_UNIDADE_RESERVADA' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM public.banco_horas_folgas_estornos WHERE movimentacao_original_id=v_mov.id)
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades
                    WHERE id=v_unit AND situacao='utilizada')
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_utilizacoes_ativas
                    WHERE folga_unidade_id=v_unit AND movimentacao_id=v_mov.id) THEN
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|reservation_rejection_changed_state';
  END IF;

  -- A movimentação que veio de dispensa deferida continua no fluxo próprio.
  BEGIN
    PERFORM public.estornar_utilizacao_folga_banco_horas_v1(
      v_master,'master',v_linked_mov.id,'dispensa deferida deve permanecer no fluxo próprio');
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|deferred_link_accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='BH_FOLGA_ESTORNO_TEST|deferred_link_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'BH_FOLGA_ESTORNO_UTILIZACAO_VINCULADA' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.estornar_utilizacao_folga_banco_horas_v1(
      v_master,'policial',v_linked_mov.id,'role nao autorizado');
    RAISE EXCEPTION 'BH_FOLGA_ESTORNO_TEST|unauthorized_role_accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='BH_FOLGA_ESTORNO_TEST|unauthorized_role_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'BH_FOLGA_ESTORNO_DADOS_INVALIDOS' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'BH_FOLGA_ESTORNO_TEST|status=PASS|master=ok|oficial=ok|unit_reuse=ok|original_preserved=ok|hours=unchanged|ledger_units=consistent|duplicate_estorno=blocked|duplicate_consumption=blocked|reserved=blocked|consumed=blocked|deferred_consumption=ok|m3_reassignment=ok|m3_ledger_units=consistent|deferred_estorno=blocked|unauthorized=blocked';
END;
$homologation$;

ROLLBACK;
