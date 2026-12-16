DO $test$
DECLARE
  v_actor constant uuid := '10000000-0000-4000-8000-000000000001';
  v_policial constant uuid := '20000000-0000-4000-8000-000000000002';
  v_row public.banco_horas_movimentacoes;
  v_id uuid;
  v_total integer;
  v_saldo numeric(12,2);
  v_folgas integer;
BEGIN
  SELECT * INTO v_row FROM public.registrar_movimentacao_banco_horas_audit_v1(
    v_actor, 'master', jsonb_build_object('policial_id',v_policial,'tipo','credito','horas',4,
      'quantidade_folgas',0,'descricao','fixture sintética','data_referencia','2026-12-01','turno','A')
  );
  IF v_row.registrado_por <> v_actor OR v_row.policial_id <> v_policial THEN RAISE EXCEPTION 'ASSERT_INSERT_ROW'; END IF;
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes_auditoria WHERE movimentacao_id=v_row.id AND operacao='INSERT'
      AND ator_id=v_actor AND ator_tipo='humano_autenticado' AND origem='api_movimentar'
      AND valores_anteriores IS NULL AND valores_posteriores->>'horas'='4.00') <> 1 THEN
    RAISE EXCEPTION 'ASSERT_INSERT_EVENT';
  END IF;

  SELECT * INTO v_row FROM public.editar_movimentacao_banco_horas_audit_v1(
    v_actor,'p1',v_row.id,jsonb_build_object('tipo','credito','horas',5,'quantidade_folgas',0,
      'descricao','fixture editada','data_referencia','2026-12-01','turno','A'),NULL
  );
  IF v_row.horas <> 5 OR (SELECT count(*) FROM public.banco_horas_movimentacoes_auditoria
      WHERE movimentacao_id=v_row.id AND operacao='UPDATE' AND valores_anteriores->>'horas'='4.00'
      AND valores_posteriores->>'horas'='5.00') <> 1 THEN RAISE EXCEPTION 'ASSERT_UPDATE_EVENT'; END IF;

  v_id := public.excluir_movimentacao_banco_horas_audit_v1(v_actor,'oficial',v_row.id,'motivo sintético');
  IF v_id <> v_row.id OR (SELECT count(*) FROM public.banco_horas_movimentacoes WHERE id=v_id) <> 0
    OR (SELECT count(*) FROM public.banco_horas_movimentacoes_auditoria WHERE movimentacao_id=v_id AND operacao='DELETE'
      AND ator_id=v_actor AND justificativa='motivo sintético' AND valores_anteriores IS NOT NULL AND valores_posteriores IS NULL) <> 1 THEN
    RAISE EXCEPTION 'ASSERT_DELETE_EVENT';
  END IF;

  SELECT * INTO v_row FROM public.conceder_folga_banco_horas_audit_v1(
    v_actor,'master',jsonb_build_object('policial_id',v_policial,'quantidade_folgas',2,'descricao','folga sintética')
  );
  IF v_row.tipo <> 'concessao_folga' OR v_row.quantidade_folgas <> 2 THEN RAISE EXCEPTION 'ASSERT_LEAVE_WRITER'; END IF;

  SELECT * INTO v_row FROM public.utilizar_folga_banco_horas_audit_v1(
    v_actor,'p1',v_policial,'2026-12-02',NULL,'A',NULL,'uso sintético'
  );
  IF v_row.tipo <> 'utilizacao_folga' OR (SELECT count(*) FROM public.banco_horas_movimentacoes_auditoria
      WHERE movimentacao_id=v_row.id AND origem='api_utilizacao_folga' AND ator_id=v_actor) <> 1 THEN
    RAISE EXCEPTION 'ASSERT_USE_LEAVE_WRITER';
  END IF;

  -- Uma RPC legada sem contexto confiável é auditada sem atribuir falsamente o p_registrado_por.
  SELECT * INTO v_row FROM public.registrar_utilizacao_folga_banco_horas_v2(
    v_policial,'2026-12-03',NULL,'A',NULL,'RPC sintética',v_actor
  );
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes_auditoria WHERE movimentacao_id=v_row.id
      AND ator_id IS NULL AND ator_tipo='tecnico' AND origem='database_writer_unclassified') <> 1 THEN
    RAISE EXCEPTION 'ASSERT_TECHNICAL_WRITER';
  END IF;

  PERFORM set_config('request.path','/rpc/analisar_solicitacao_banco_horas_v3',true);
  PERFORM public.analisar_solicitacao_banco_horas_v3(
    '40000000-0000-4000-8000-000000000004','deferida',NULL,v_actor
  );
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes_auditoria a
      JOIN public.banco_horas_movimentacoes m ON m.id=a.movimentacao_id
      WHERE m.solicitacao_id='40000000-0000-4000-8000-000000000004'
      AND a.ator_id IS NULL AND a.ator_tipo='tecnico' AND a.origem='supabase_rpc_analisar_solicitacao'
      AND a.operacao='INSERT') <> 1 THEN
    RAISE EXCEPTION 'ASSERT_APPROVAL_RPC_WRITER';
  END IF;
  PERFORM set_config('request.path','',true);

  SELECT count(*) INTO v_total FROM public.banco_horas_movimentacoes_auditoria;
  BEGIN
    PERFORM public.registrar_movimentacao_banco_horas_audit_v1(
      v_actor,'master',jsonb_build_object('policial_id',v_policial,'tipo','credito','horas',1,'descricao','rollback')
    );
    RAISE EXCEPTION 'ROLLBACK_SENTINEL';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'ROLLBACK_SENTINEL' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes_auditoria) <> v_total THEN RAISE EXCEPTION 'ASSERT_ATOMIC_ROLLBACK'; END IF;

  IF has_table_privilege('anon','public.banco_horas_movimentacoes_auditoria','SELECT')
    OR has_table_privilege('authenticated','public.banco_horas_movimentacoes_auditoria','SELECT')
    OR has_table_privilege('service_role','public.banco_horas_movimentacoes_auditoria','INSERT')
    OR has_table_privilege('service_role','public.banco_horas_movimentacoes_auditoria','UPDATE')
    OR has_table_privilege('service_role','public.banco_horas_movimentacoes_auditoria','DELETE') THEN
    RAISE EXCEPTION 'ASSERT_AUDIT_ACL';
  END IF;
  IF has_function_privilege('anon','public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'ASSERT_WRITER_RPC_ACL';
  END IF;
  IF (SELECT count(*) FROM public.banco_horas_movimentacoes
      WHERE solicitacao_id='30000000-0000-4000-8000-000000000003') <> 1
    OR (SELECT count(*) FROM public.banco_horas_movimentacoes_auditoria
      WHERE movimentacao_id IN (SELECT id FROM public.banco_horas_movimentacoes
        WHERE solicitacao_id='30000000-0000-4000-8000-000000000003') AND operacao='INSERT') <> 1 THEN
    RAISE EXCEPTION 'ASSERT_CONCURRENT_DUPLICATE_AUDIT';
  END IF;

  SELECT coalesce(sum(CASE WHEN tipo IN ('credito','ajuste_zeragem') THEN horas
                           WHEN tipo='debito' THEN -horas ELSE 0 END),0),
         coalesce(sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
                           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END),0)::integer
    INTO v_saldo,v_folgas
    FROM public.banco_horas_movimentacoes;
  IF v_saldo <> 3 OR v_folgas <> 0 THEN RAISE EXCEPTION 'ASSERT_BALANCE_INTEGRITY'; END IF;

  BEGIN
    UPDATE public.banco_horas_movimentacoes_auditoria SET origem='tamper' WHERE id=1;
    RAISE EXCEPTION 'EXPECTED_APPEND_ONLY';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'BH_AUDIT_APPEND_ONLY' THEN RAISE; END IF;
  END;
END;
$test$;

SELECT 'BANK_HOURS_AUDIT_SYNTHETIC|status=ok' AS result;
