-- Guard de transição estreito: impede somente novas dispensas por folga
-- sem a reserva que a M2 passa a exigir. Não bloqueia outras escritas.
-- Aplicar uma vez, com M1 completa e M2 ausente, antes da M2.
BEGIN;

DO $guard_preflight$
DECLARE
  v_req oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
BEGIN
  IF current_database() <> 'postgres'
     OR current_user <> 'postgres'
     OR pg_catalog.current_setting('server_version_num')::integer < 170000
     OR v_req IS NULL THEN
    RAISE EXCEPTION 'BH_TRANSITION_GUARD_ABORT|identity_or_required_object';
  END IF;

  IF (SELECT count(*) FROM pg_catalog.pg_attribute
      WHERE attrelid=v_req AND attname IN ('aplicacao_escala_status','aplicacao_escala_por','aplicacao_escala_em') AND NOT attisdropped)<>3
     OR (SELECT count(*) FROM pg_catalog.pg_constraint
         WHERE conrelid=v_req AND conname IN ('banco_horas_solicitacoes_aplicacao_escala_por_fkey','banco_horas_solicitacoes_aplicacao_escala_estado_check'))<>2
     OR pg_catalog.to_regprocedure('public.banco_horas_dispensa_aplicacao_escala_estado_v1()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger
                    WHERE tgrelid=v_req AND tgname='banco_horas_dispensa_aplicacao_escala_estado_v1' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'BH_TRANSITION_GUARD_ABORT|expected_m1_complete_m2_absent';
  END IF;
  IF pg_catalog.to_regclass('public.banco_horas_folgas_unidades') IS NOT NULL
     OR pg_catalog.to_regclass('public.banco_horas_folgas_reservas') IS NOT NULL
     OR pg_catalog.to_regclass('public.banco_horas_folgas_unidades_historico') IS NOT NULL
     OR (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
         WHERE n.nspname='public' AND p.proname IN (
           'bloquear_alteracao_historico_folga_v1','registrar_historico_unidade_folga_v1',
           'proteger_integridade_folga_movimentacao_v1','sincronizar_unidades_folga_banco_horas_v1',
           'solicitar_dispensa_folga_banco_horas_v1','cancelar_solicitacao_banco_horas_v1'))<>0
     OR pg_catalog.to_regprocedure('public.bh_exigir_reserva_dispensa_folga_transicao_v1()') IS NOT NULL THEN
    RAISE EXCEPTION 'BH_TRANSITION_GUARD_ABORT|expected_m2_absent';
  END IF;
  IF pg_catalog.to_regprocedure('public.bh_exigir_reserva_dispensa_folga_transicao_v1()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_trigger
                WHERE tgrelid=v_req AND tgname='bh_exigir_reserva_dispensa_folga_transicao_v1'
                  AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'BH_TRANSITION_GUARD_ABORT|already_present';
  END IF;
END;
$guard_preflight$;

CREATE FUNCTION public.bh_exigir_reserva_dispensa_folga_transicao_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $guard$
DECLARE
  v_payload jsonb := pg_catalog.to_jsonb(NEW);
  v_has_reservation boolean := false;
BEGIN
  IF v_payload->>'tipo'='dispensa'
     AND v_payload->>'origem_dispensa'='folga'
     AND coalesce(v_payload->>'status','pendente')='pendente' THEN
    IF pg_catalog.to_regclass('public.banco_horas_folgas_reservas') IS NULL THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='BH_FOLGA_RESERVA_OBRIGATORIA';
    END IF;
    EXECUTE 'SELECT EXISTS (
      SELECT 1
      FROM public.banco_horas_folgas_reservas r
      JOIN public.banco_horas_folgas_unidades u ON u.id=r.folga_unidade_id
      WHERE r.solicitacao_id=$1
        AND r.situacao=''reservada''
        AND u.situacao=''reservada''
    )' INTO v_has_reservation USING NEW.id;
    IF NOT v_has_reservation THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='BH_FOLGA_RESERVA_OBRIGATORIA';
    END IF;
  END IF;
  RETURN NEW;
END;
$guard$;
ALTER FUNCTION public.bh_exigir_reserva_dispensa_folga_transicao_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.bh_exigir_reserva_dispensa_folga_transicao_v1()
  FROM PUBLIC,anon,authenticated,service_role;

CREATE CONSTRAINT TRIGGER bh_exigir_reserva_dispensa_folga_transicao_v1
AFTER INSERT ON public.banco_horas_solicitacoes
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.bh_exigir_reserva_dispensa_folga_transicao_v1();

COMMIT;
