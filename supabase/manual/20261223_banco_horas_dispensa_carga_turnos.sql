\set ON_ERROR_STOP on
BEGIN;

DO $preflight$
DECLARE
  v_solicitacao_check text;
  v_movimentacao_check text;
BEGIN
  IF current_user <> 'postgres' AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=current_user AND rolsuper
  ) THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_PREFLIGHT|executor_not_postgres_or_superuser';
  END IF;
  IF pg_catalog.to_regclass('public.banco_horas_solicitacoes') IS NULL
     OR pg_catalog.to_regclass('public.banco_horas_movimentacoes') IS NULL
     OR pg_catalog.to_regclass('public.policiais') IS NULL
     OR pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_PREFLIGHT|required_schema_missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.banco_horas_solicitacoes'::regclass AND attname='horas_solicitadas' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.banco_horas_solicitacoes'::regclass AND attname='turno' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.banco_horas_solicitacoes'::regclass AND attname='origem_dispensa' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.banco_horas_movimentacoes'::regclass AND attname='turno' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_PREFLIGHT|required_columns_missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc
    WHERE oid IN (
      pg_catalog.to_regprocedure('public.validar_dispensa_carga_turno_banco_horas_v1()'),
      pg_catalog.to_regprocedure('public.validar_turno_movimentacao_dispensa_banco_horas_v1()')
    )
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE NOT tgisinternal AND tgname IN (
      'banco_horas_validar_dispensa_carga_turno_v1',
      'banco_horas_validar_turno_movimentacao_dispensa_v1'
    )
  ) THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_PREFLIGHT|target_already_exists';
  END IF;
  SELECT pg_catalog.pg_get_constraintdef(oid, false) INTO v_solicitacao_check
  FROM pg_catalog.pg_constraint
  WHERE conrelid='public.banco_horas_solicitacoes'::regclass
    AND conname='banco_horas_solicitacoes_turno_check' AND contype='c' AND convalidated;
  SELECT pg_catalog.pg_get_constraintdef(oid, false) INTO v_movimentacao_check
  FROM pg_catalog.pg_constraint
  WHERE conrelid='public.banco_horas_movimentacoes'::regclass
    AND conname='banco_horas_movimentacoes_turno_check' AND contype='c' AND convalidated;
  IF pg_catalog.regexp_replace(pg_catalog.lower(coalesce(v_solicitacao_check,'')),'[[:space:]()]','','g')
       <> 'checkturnoisnullorturno=anyarray[''a''::text,''b''::text,''outro''::text]'
     OR pg_catalog.regexp_replace(pg_catalog.lower(coalesce(v_movimentacao_check,'')),'[[:space:]()]','','g')
       <> 'checkturnoisnullorturno=anyarray[''a''::text,''b''::text,''outro''::text]' THEN
    RAISE EXCEPTION 'BH_DISPENSA_CARGA_PREFLIGHT|turno_constraint_definition_drift';
  END IF;
END;
$preflight$;

ALTER TABLE public.banco_horas_solicitacoes
  DROP CONSTRAINT banco_horas_solicitacoes_turno_check,
  ADD CONSTRAINT banco_horas_solicitacoes_turno_check
    CHECK (turno IS NULL OR turno IN ('A','B','OUTRO','A+B'));

ALTER TABLE public.banco_horas_movimentacoes
  DROP CONSTRAINT banco_horas_movimentacoes_turno_check,
  ADD CONSTRAINT banco_horas_movimentacoes_turno_check
    CHECK (turno IS NULL OR turno IN ('A','B','OUTRO','A+B'));

CREATE FUNCTION public.validar_dispensa_carga_turno_banco_horas_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Existing legacy rows may have values accepted by the published API.
  -- Status/decision updates remain possible unless a protected business field changes.
  IF TG_OP='UPDATE'
     AND NEW.tipo IS NOT DISTINCT FROM OLD.tipo
     AND NEW.origem_dispensa IS NOT DISTINCT FROM OLD.origem_dispensa
     AND NEW.horas_solicitadas IS NOT DISTINCT FROM OLD.horas_solicitadas
     AND NEW.turno IS NOT DISTINCT FROM OLD.turno THEN
    RETURN NEW;
  END IF;

  IF NEW.tipo::text='dispensa' THEN
    IF NEW.origem_dispensa IS NULL OR NEW.origem_dispensa::text NOT IN ('banco_horas','folga')
       OR NEW.turno IS NULL
       OR NEW.horas_solicitadas IS NULL OR NEW.horas_solicitadas<=0
       OR NOT (
         (NEW.turno::text IN ('A','B') AND NEW.horas_solicitadas=12)
         OR (NEW.turno::text='A+B' AND NEW.origem_dispensa::text='banco_horas' AND NEW.horas_solicitadas=24)
         OR (NEW.turno::text='OUTRO' AND NEW.horas_solicitadas<>24)
       ) THEN
      RAISE EXCEPTION USING ERRCODE='23514',
        CONSTRAINT='banco_horas_solicitacoes_dispensa_carga_turno_check',
        MESSAGE='A carga horária e o turno da dispensa são incompatíveis.';
    END IF;
  ELSIF NEW.turno::text='A+B' THEN
    RAISE EXCEPTION USING ERRCODE='23514',
      CONSTRAINT='banco_horas_solicitacoes_dispensa_carga_turno_check',
      MESSAGE='O turno A + B só pode ser usado em dispensa compensada pelo Banco de Horas.';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.validar_dispensa_carga_turno_banco_horas_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.validar_dispensa_carga_turno_banco_horas_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER banco_horas_validar_dispensa_carga_turno_v1
BEFORE INSERT OR UPDATE OF tipo,origem_dispensa,horas_solicitadas,turno
ON public.banco_horas_solicitacoes
FOR EACH ROW EXECUTE FUNCTION public.validar_dispensa_carga_turno_banco_horas_v1();

CREATE FUNCTION public.validar_turno_movimentacao_dispensa_banco_horas_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.turno::text='A+B'
     AND (
       NEW.turno IS DISTINCT FROM OLD.turno
       OR NEW.tipo IS DISTINCT FROM OLD.tipo
       OR NEW.horas IS DISTINCT FROM OLD.horas
       OR NEW.policial_id IS DISTINCT FROM OLD.policial_id
       OR NEW.solicitacao_id IS DISTINCT FROM OLD.solicitacao_id
       OR NEW.data_referencia IS DISTINCT FROM OLD.data_referencia
     ) THEN
    RAISE EXCEPTION USING ERRCODE='23514',
      CONSTRAINT='banco_horas_movimentacoes_turno_check',
      MESSAGE='O débito A + B não pode ser desvinculado da dispensa autorizada.';
  END IF;
  IF NEW.turno::text IS DISTINCT FROM 'A+B' THEN RETURN NEW; END IF;
  IF NEW.tipo::text<>'debito' OR NEW.horas<>24 OR NEW.solicitacao_id IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.banco_horas_solicitacoes s
       WHERE s.id=NEW.solicitacao_id AND s.tipo::text='dispensa'
         AND s.origem_dispensa::text='banco_horas'
         AND s.horas_solicitadas=24 AND s.turno::text='A+B'
         AND s.policial_id=NEW.policial_id
         AND s.data_servico=NEW.data_referencia
         AND s.turno_descricao IS NOT DISTINCT FROM NEW.turno_descricao
     ) THEN
    RAISE EXCEPTION USING ERRCODE='23514',
      CONSTRAINT='banco_horas_movimentacoes_turno_check',
      MESSAGE='Turno A + B exige débito de 24 horas vinculado a uma dispensa do Banco de Horas.';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.validar_turno_movimentacao_dispensa_banco_horas_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.validar_turno_movimentacao_dispensa_banco_horas_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER banco_horas_validar_turno_movimentacao_dispensa_v1
BEFORE INSERT OR UPDATE OF tipo,horas,turno,solicitacao_id,policial_id,data_referencia,turno_descricao
ON public.banco_horas_movimentacoes
FOR EACH ROW EXECUTE FUNCTION public.validar_turno_movimentacao_dispensa_banco_horas_v1();

COMMIT;
