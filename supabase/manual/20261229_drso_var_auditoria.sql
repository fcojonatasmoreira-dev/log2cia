-- Auditoria atômica de cada fechamento e reabertura de escala DRSO.
-- Não cria eventos retroativos; metadados antigos só são copiados no momento
-- em que uma escala fechada é reaberta.
BEGIN;

DO $preflight$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'DRSO_VAR_AUDIT_PREFLIGHT|postgres_owner_required';
  END IF;
  IF to_regclass('public.drso_escalas') IS NULL
     OR to_regclass('public.drso_voluntarios') IS NULL
     OR to_regprocedure('public.publicar_drso_escala_v1(uuid,uuid)') IS NULL
     OR to_regrole('service_role') IS NULL
     OR to_regrole('anon') IS NULL
     OR to_regrole('authenticated') IS NULL THEN
    RAISE EXCEPTION 'DRSO_VAR_AUDIT_PREFLIGHT|base_schema_missing';
  END IF;
  IF to_regclass('public.drso_escalas_auditoria') IS NOT NULL
     OR to_regprocedure('public.reabrir_drso_escala_v1(uuid,uuid)') IS NOT NULL
     OR to_regprocedure('public.drso_auditar_transicao_escala_v1()') IS NOT NULL THEN
    RAISE EXCEPTION 'DRSO_VAR_AUDIT_PREFLIGHT|target_objects_already_exist';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute a
      WHERE a.attrelid='public.drso_escalas'::regclass AND a.attnum>0 AND NOT a.attisdropped
        AND ((a.attname='status' AND a.atttypid='text'::regtype)
          OR (a.attname='fechada_em' AND a.atttypid='timestamptz'::regtype)
          OR (a.attname='fechada_por' AND a.atttypid='uuid'::regtype))) <> 3 THEN
    RAISE EXCEPTION 'DRSO_VAR_AUDIT_PREFLIGHT|scale_schema_mismatch';
  END IF;
END;
$preflight$;

CREATE TABLE public.drso_escalas_auditoria (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  escala_id uuid NOT NULL,
  ator_id uuid NOT NULL,
  ocorrido_em timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  estado_anterior text NOT NULL,
  estado_novo text NOT NULL,
  fechada_em_anterior timestamptz,
  fechada_por_anterior uuid,
  fechada_em_nova timestamptz,
  fechada_por_nova uuid,
  CONSTRAINT drso_escalas_auditoria_transicao_ck CHECK (
    (estado_anterior='aberta' AND estado_novo='fechada'
      AND fechada_em_nova IS NOT NULL AND fechada_por_nova=ator_id)
    OR
    (estado_anterior='fechada' AND estado_novo='aberta'
      AND fechada_em_nova IS NULL AND fechada_por_nova IS NULL)
  )
);
CREATE INDEX drso_escalas_auditoria_escala_tempo_idx
  ON public.drso_escalas_auditoria (escala_id, ocorrido_em, id);
ALTER TABLE public.drso_escalas_auditoria OWNER TO postgres;
ALTER TABLE public.drso_escalas_auditoria ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.drso_escalas_auditoria FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.drso_escalas_auditoria_id_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.drso_auditar_transicao_escala_v1()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_ator_id uuid;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
  IF NOT ((OLD.status='aberta' AND NEW.status='fechada') OR (OLD.status='fechada' AND NEW.status='aberta')) THEN
    RETURN NEW;
  END IF;
  v_ator_id:=nullif(pg_catalog.current_setting('log2cia.drso_var_actor_id',true),'')::uuid;
  IF v_ator_id IS NULL THEN
    RAISE EXCEPTION USING errcode='42501', message='DRSO_TRANSICAO_EXIGE_RPC_AUDITADA';
  END IF;
  IF NEW.status='fechada' AND (NEW.fechada_em IS NULL OR NEW.fechada_por IS DISTINCT FROM v_ator_id) THEN
    RAISE EXCEPTION USING errcode='42501', message='DRSO_FECHAMENTO_AUDITORIA_INCONSISTENTE';
  END IF;
  IF NEW.status='aberta' AND (NEW.fechada_em IS NOT NULL OR NEW.fechada_por IS NOT NULL) THEN
    RAISE EXCEPTION USING errcode='23514', message='DRSO_REABERTURA_METADATA_ATUAL_INCONSISTENTE';
  END IF;

  INSERT INTO public.drso_escalas_auditoria
    (escala_id,ator_id,estado_anterior,estado_novo,fechada_em_anterior,fechada_por_anterior,fechada_em_nova,fechada_por_nova)
  VALUES
    (NEW.id,v_ator_id,OLD.status,NEW.status,OLD.fechada_em,OLD.fechada_por,NEW.fechada_em,NEW.fechada_por);
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.drso_auditar_transicao_escala_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.drso_auditar_transicao_escala_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER drso_escalas_auditoria_estado_trg
AFTER UPDATE OF status ON public.drso_escalas
FOR EACH ROW EXECUTE FUNCTION public.drso_auditar_transicao_escala_v1();

CREATE OR REPLACE FUNCTION public.publicar_drso_escala_v1(p_escala_id uuid, p_usuario_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_escala public.drso_escalas%rowtype;
  v_selecionados integer;
  v_conflitos integer;
  v_pessoa record;
BEGIN
  IF p_usuario_id IS NULL THEN RAISE EXCEPTION USING errcode='22023', message='ATOR_INVALIDO'; END IF;
  SELECT * INTO v_escala FROM public.drso_escalas WHERE id=p_escala_id FOR UPDATE;
  IF NOT FOUND OR v_escala.status<>'aberta' THEN RAISE EXCEPTION USING errcode='P0001', message='ESCALA_NAO_ABERTA'; END IF;
  SELECT count(*) INTO v_selecionados FROM public.drso_voluntarios WHERE escala_id=p_escala_id AND status='selecionado';
  IF v_selecionados <> v_escala.vagas THEN RAISE EXCEPTION USING errcode='P0001', message='QUANTIDADE_VAGAS_INCORRETA'; END IF;
  FOR v_pessoa IN
    SELECT DISTINCT coalesce(policial_id,policial_externo_id)::text AS pessoa
    FROM public.drso_voluntarios WHERE escala_id=p_escala_id AND status='selecionado' ORDER BY pessoa
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:'||v_pessoa.pessoa,0));
  END LOOP;
  SELECT count(*) INTO v_conflitos FROM public.drso_voluntarios a
  JOIN public.drso_voluntarios b ON b.status='selecionado' AND b.escala_id<>a.escala_id
    AND (a.policial_id=b.policial_id OR a.policial_externo_id=b.policial_externo_id)
  JOIN public.drso_escalas other_e ON other_e.id=b.escala_id
  WHERE a.escala_id=p_escala_id AND a.status='selecionado'
    AND other_e.data_servico+other_e.horario_inicio < v_escala.data_servico+v_escala.horario_fim
      + CASE WHEN v_escala.horario_fim<=v_escala.horario_inicio THEN interval '1 day' ELSE interval '0 day' END
    AND other_e.data_servico+other_e.horario_fim
      + CASE WHEN other_e.horario_fim<=other_e.horario_inicio THEN interval '1 day' ELSE interval '0 day' END
      > v_escala.data_servico+v_escala.horario_inicio;
  IF v_conflitos>0 THEN RAISE EXCEPTION USING errcode='P0001', message='CONFLITO_SERVICO'; END IF;

  PERFORM pg_catalog.set_config('log2cia.drso_var_actor_id',p_usuario_id::text,true);
  UPDATE public.drso_voluntarios
     SET realizacao_status='PROGRAMADO', realizacao_atualizada_em=pg_catalog.clock_timestamp(), realizacao_por=p_usuario_id
   WHERE escala_id=p_escala_id AND status='selecionado'
     AND (realizacao_status='LEGADO_NAO_CONFIRMADO' OR (realizacao_status='PROGRAMADO' AND realizacao_por IS NULL));
  UPDATE public.drso_escalas
     SET status='fechada', fechada_em=pg_catalog.clock_timestamp(), fechada_por=p_usuario_id
   WHERE id=p_escala_id RETURNING * INTO v_escala;
  RETURN pg_catalog.to_jsonb(v_escala);
END;
$$;
ALTER FUNCTION public.publicar_drso_escala_v1(uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.publicar_drso_escala_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.publicar_drso_escala_v1(uuid,uuid) TO service_role;

CREATE FUNCTION public.reabrir_drso_escala_v1(p_escala_id uuid, p_usuario_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_anterior public.drso_escalas%rowtype;
  v_atual public.drso_escalas%rowtype;
BEGIN
  IF p_usuario_id IS NULL THEN RAISE EXCEPTION USING errcode='22023', message='ATOR_INVALIDO'; END IF;
  SELECT * INTO v_anterior FROM public.drso_escalas WHERE id=p_escala_id FOR UPDATE;
  IF NOT FOUND OR v_anterior.status<>'fechada' THEN
    RAISE EXCEPTION USING errcode='P0001', message='ESCALA_NAO_FECHADA';
  END IF;

  PERFORM pg_catalog.set_config('log2cia.drso_var_actor_id',p_usuario_id::text,true);
  UPDATE public.drso_escalas
     SET status='aberta', fechada_em=NULL, fechada_por=NULL
   WHERE id=p_escala_id RETURNING * INTO v_atual;
  RETURN pg_catalog.to_jsonb(v_atual);
END;
$$;
ALTER FUNCTION public.reabrir_drso_escala_v1(uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reabrir_drso_escala_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reabrir_drso_escala_v1(uuid,uuid) TO service_role;

COMMIT;
