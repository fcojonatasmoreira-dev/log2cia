\set ON_ERROR_STOP on
CREATE TABLE public.banco_horas_movimentacao_idempotencia (
  ator_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  chave uuid NOT NULL,
  hash text NOT NULL,
  movimentacao_id uuid NOT NULL UNIQUE REFERENCES public.banco_horas_movimentacoes(id) ON DELETE RESTRICT,
  PRIMARY KEY (ator_id,chave)
);

DO $$
DECLARE
  v_p1 uuid := '10000000-0000-4000-8000-000000000002';
  v_policial uuid := '10000000-0000-4000-8000-000000000003';
  v_mov public.banco_horas_movimentacoes;
  v_unidade uuid;
  v_count integer;
  v_saldo_antes integer;
  v_saldo_depois integer;
  v_blocked boolean := false;
BEGIN
  v_mov := public.conceder_folga_banco_horas_audit_v1(v_p1,'p1',
    pg_catalog.jsonb_build_object('policial_id',v_policial,'quantidade_folgas',2,
      'descricao','Concessão sintética estorno','data_referencia','2026-12-20'));
  INSERT INTO public.banco_horas_movimentacao_idempotencia(ator_id,chave,hash,movimentacao_id)
  VALUES(v_p1,'71000000-0000-4000-8000-000000000001',repeat('a',64),v_mov.id);

  BEGIN
    DELETE FROM public.banco_horas_movimentacoes WHERE id=v_mov.id;
  EXCEPTION WHEN foreign_key_violation THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'ASSERT_LEGACY_DELETE_DID_NOT_HIT_RESTRICT_FK'; END IF;
  v_blocked := false;
  BEGIN
    PERFORM public.excluir_movimentacao_banco_horas_audit_v1(v_p1,'p1',v_mov.id,'teste do bloqueio legado');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'CONCESSAO_FOLGA_DEVE_SER_ESTORNADA' THEN RAISE; END IF;
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'ASSERT_LEGACY_RPC_BYPASSED_REVERSAL'; END IF;
  v_blocked := false;
  BEGIN
    PERFORM public.estornar_concessao_folga_banco_horas_v1(v_p1,NULL,v_mov.id,'perfil nulo sintético');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'BH_AUDIT_INVALID_ACTOR' THEN RAISE; END IF;
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'ASSERT_NULL_ACTOR_ROLE_NOT_REJECTED'; END IF;
  SELECT count(*) INTO v_count FROM public.banco_horas_folgas_unidades
    WHERE origem_movimentacao_uuid=v_mov.id AND situacao='disponivel';
  IF v_count<>2 THEN RAISE EXCEPTION 'ASSERT_FAILED_DELETE_CHANGED_UNITS'; END IF;

  SELECT count(*) INTO v_saldo_antes FROM public.banco_horas_folgas_unidades
    WHERE policial_id=v_policial AND situacao='disponivel';
  PERFORM public.estornar_concessao_folga_banco_horas_v1(v_p1,'p1',v_mov.id,'Correção contábil sintética');
  SELECT count(*) INTO v_saldo_depois FROM public.banco_horas_folgas_unidades
    WHERE policial_id=v_policial AND situacao='disponivel';
  IF v_saldo_depois<>v_saldo_antes-2 THEN RAISE EXCEPTION 'ASSERT_AVAILABLE_FOLGA_BALANCE_NOT_REDUCED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes WHERE id=v_mov.id
      AND tipo='concessao_folga' AND quantidade_folgas=2 AND descricao='Concessão sintética estorno')
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacao_idempotencia WHERE movimentacao_id=v_mov.id) THEN
    RAISE EXCEPTION 'ASSERT_ESTORNO_DID_NOT_PRESERVE_LEDGER_OR_IDEMPOTENCY';
  END IF;
  SELECT count(*) INTO v_count FROM public.banco_horas_folgas_unidades
    WHERE origem_movimentacao_uuid=v_mov.id AND situacao='revogada';
  IF v_count<>2 THEN RAISE EXCEPTION 'ASSERT_ESTORNO_DID_NOT_REVOKE_AVAILABLE_UNITS'; END IF;
  SELECT count(*) INTO v_count FROM public.banco_horas_folgas_unidades_historico
    WHERE origem_movimentacao_uuid=v_mov.id AND situacao_nova='revogada' AND ator_id=v_p1;
  IF v_count<>2 THEN RAISE EXCEPTION 'ASSERT_UNIT_HISTORY_NOT_AUDITED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_concessao_estornos
      WHERE movimentacao_id=v_mov.id AND quantidade_folgas=2 AND estornado_por=v_p1
        AND justificativa='Correção contábil sintética') THEN
    RAISE EXCEPTION 'ASSERT_REVERSAL_AUDIT_MISSING';
  END IF;
  v_blocked := false;
  BEGIN
    PERFORM public.editar_movimentacao_banco_horas_audit_v1(v_p1,'p1',v_mov.id,
      pg_catalog.jsonb_build_object('tipo','concessao_folga','horas',0,'quantidade_folgas',2,
        'descricao','Tentativa de recriar crédito','data_referencia','2026-12-20','turno',NULL,'turno_descricao',NULL),
      'tentativa de edição sintética');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'CONCESSAO_FOLGA_ESTORNADA_IMUTAVEL' THEN RAISE; END IF;
    v_blocked := true;
  END;
  SELECT count(*) INTO v_count FROM public.banco_horas_folgas_unidades
    WHERE origem_movimentacao_uuid=v_mov.id AND situacao='disponivel';
  IF NOT v_blocked OR v_count<>0 OR NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes
      WHERE id=v_mov.id AND descricao='Concessão sintética estorno') THEN
    RAISE EXCEPTION 'ASSERT_EDIT_RECREATED_REVERSED_GRANT';
  END IF;
  v_blocked := false;
  BEGIN
    PERFORM public.estornar_concessao_folga_banco_horas_v1(v_p1,'p1',v_mov.id,'repetição');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'CONCESSAO_FOLGA_JA_ESTORNADA' THEN RAISE; END IF;
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'ASSERT_DUPLICATE_REVERSAL_NOT_BLOCKED'; END IF;

  v_mov := public.conceder_folga_banco_horas_audit_v1(v_p1,'p1',
    pg_catalog.jsonb_build_object('policial_id',v_policial,'quantidade_folgas',1,
      'descricao','Concessão sintética reservada','data_referencia','2026-12-21'));
  SELECT id INTO v_unidade FROM public.banco_horas_folgas_unidades WHERE origem_movimentacao_uuid=v_mov.id;
  UPDATE public.banco_horas_folgas_unidades SET situacao='reservada',situacao_por=v_p1,
    motivo_situacao='Reserva sintética protegida' WHERE id=v_unidade;
  v_blocked := false;
  BEGIN
    PERFORM public.estornar_concessao_folga_banco_horas_v1(v_p1,'p1',v_mov.id,'tentativa bloqueada');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'FOLGA_COM_RESERVA_OU_UTILIZACAO' THEN RAISE; END IF;
    v_blocked := true;
  END;
  IF NOT v_blocked OR EXISTS (SELECT 1 FROM public.banco_horas_folgas_concessao_estornos WHERE movimentacao_id=v_mov.id)
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes WHERE id=v_mov.id) THEN
    RAISE EXCEPTION 'ASSERT_RESERVED_UNIT_NOT_PROTECTED';
  END IF;

  v_mov := public.conceder_folga_banco_horas_audit_v1(v_p1,'p1',
    pg_catalog.jsonb_build_object('policial_id',v_policial,'quantidade_folgas',1,
      'descricao','Concessão sintética consumida','data_referencia','2026-12-22'));
  SELECT id INTO v_unidade FROM public.banco_horas_folgas_unidades WHERE origem_movimentacao_uuid=v_mov.id;
  UPDATE public.banco_horas_folgas_unidades SET situacao='utilizada',situacao_por=v_p1,
    motivo_situacao='Consumo sintético protegido' WHERE id=v_unidade;
  v_blocked := false;
  BEGIN
    PERFORM public.estornar_concessao_folga_banco_horas_v1(v_p1,'p1',v_mov.id,'tentativa bloqueada');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'FOLGA_COM_RESERVA_OU_UTILIZACAO' THEN RAISE; END IF;
    v_blocked := true;
  END;
  IF NOT v_blocked OR EXISTS (SELECT 1 FROM public.banco_horas_folgas_concessao_estornos WHERE movimentacao_id=v_mov.id)
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes WHERE id=v_mov.id) THEN
    RAISE EXCEPTION 'ASSERT_CONSUMED_UNIT_NOT_PROTECTED';
  END IF;
END;
$$;
