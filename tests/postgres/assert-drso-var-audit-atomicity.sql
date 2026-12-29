CREATE FUNCTION public.drso_var_test_fail_audit_insert_v1()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.escala_id IN (
    '20000000-0000-4000-8000-000000000008'::uuid,
    '20000000-0000-4000-8000-000000000009'::uuid
  ) THEN
    RAISE EXCEPTION 'DRSO_VAR_TEST_AUDIT_INSERT_FAILURE';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER drso_var_test_fail_audit_insert
BEFORE INSERT ON public.drso_escalas_auditoria
FOR EACH ROW EXECUTE FUNCTION public.drso_var_test_fail_audit_insert_v1();

INSERT INTO public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas,status)
VALUES ('20000000-0000-4000-8000-000000000009',date '2044-01-10',time '06:00',time '12:00',1,'aberta');
INSERT INTO public.drso_voluntarios(escala_id,policial_id,status,realizacao_status)
VALUES ('20000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000002','selecionado','LEGADO_NAO_CONFIRMADO');

DO $$
DECLARE
  v_reopen_rolled_back boolean:=false;
  v_close_rolled_back boolean:=false;
  v_legacy_api_blocked boolean:=false;
BEGIN
  BEGIN
    UPDATE public.drso_escalas SET status='aberta',fechada_em=NULL,fechada_por=NULL
    WHERE id='20000000-0000-4000-8000-000000000008';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM='DRSO_TRANSICAO_EXIGE_RPC_AUDITADA' THEN v_legacy_api_blocked:=true; ELSE RAISE; END IF;
  END;
  IF NOT v_legacy_api_blocked OR
     (SELECT status FROM public.drso_escalas WHERE id='20000000-0000-4000-8000-000000000008')<>'fechada' OR
     EXISTS (SELECT 1 FROM public.drso_escalas_auditoria WHERE escala_id='20000000-0000-4000-8000-000000000008') THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|published_api_gap_not_blocked';
  END IF;

  BEGIN
    PERFORM public.reabrir_drso_escala_v1('20000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000002');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='DRSO_VAR_TEST_AUDIT_INSERT_FAILURE' THEN v_reopen_rolled_back:=true; ELSE RAISE; END IF;
  END;
  IF NOT v_reopen_rolled_back OR
     (SELECT status FROM public.drso_escalas WHERE id='20000000-0000-4000-8000-000000000008')<>'fechada' OR
     (SELECT fechada_em FROM public.drso_escalas WHERE id='20000000-0000-4000-8000-000000000008')<>'2026-12-02 09:15:00+00'::timestamptz OR
     EXISTS (SELECT 1 FROM public.drso_escalas_auditoria WHERE escala_id='20000000-0000-4000-8000-000000000008') THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|reopen_audit_failure_not_atomic';
  END IF;

  BEGIN
    PERFORM public.publicar_drso_escala_v1('20000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000001');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='DRSO_VAR_TEST_AUDIT_INSERT_FAILURE' THEN v_close_rolled_back:=true; ELSE RAISE; END IF;
  END;
  IF NOT v_close_rolled_back OR
     (SELECT status FROM public.drso_escalas WHERE id='20000000-0000-4000-8000-000000000009')<>'aberta' OR
     (SELECT fechada_em FROM public.drso_escalas WHERE id='20000000-0000-4000-8000-000000000009') IS NOT NULL OR
     (SELECT realizacao_status FROM public.drso_voluntarios WHERE escala_id='20000000-0000-4000-8000-000000000009')<>'LEGADO_NAO_CONFIRMADO' OR
     EXISTS (SELECT 1 FROM public.drso_escalas_auditoria WHERE escala_id='20000000-0000-4000-8000-000000000009') THEN
    RAISE EXCEPTION 'DRSO_VAR_ASSERT|close_audit_failure_not_atomic';
  END IF;
END $$;

DROP TRIGGER drso_var_test_fail_audit_insert ON public.drso_escalas_auditoria;
DROP FUNCTION public.drso_var_test_fail_audit_insert_v1();
SELECT 'DRSO_VAR_AUDIT_ATOMICITY|status=PASS|legacy_direct_reopen=blocked|close=rollback|reopen=rollback' AS result;
