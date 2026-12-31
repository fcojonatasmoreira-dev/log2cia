-- Preflight somente leitura para a futura implantação do estorno de concessões.
DO $$
BEGIN
  IF to_regclass('public.banco_horas_movimentacoes') IS NULL
     OR to_regclass('public.banco_horas_folgas_unidades') IS NULL
     OR to_regclass('public.banco_horas_folgas_unidades_historico') IS NULL
     OR to_regprocedure('public.registrar_historico_unidade_folga_v1()') IS NULL
     OR to_regprocedure('public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text)') IS NULL
     OR to_regprocedure('public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'BH_CONCESSAO_ESTORNO_PREFLIGHT|missing_base_structure';
  END IF;
  IF to_regclass('public.banco_horas_folgas_concessao_estornos') IS NOT NULL
     OR to_regprocedure('public.estornar_concessao_folga_banco_horas_v1(uuid,text,uuid,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'BH_CONCESSAO_ESTORNO_PREFLIGHT|target_already_exists';
  END IF;
END;
$$;
