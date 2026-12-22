-- Unidades rastreáveis de folga e reserva transacional para dispensas.
-- Depende de 20261221_banco_horas_dispensa_aplicacao_escala.sql.
-- Não atribui usos históricos a concessões específicas: o saldo legado
-- líquido é representado como "Saldo anterior — origem não identificada".
BEGIN;

DO $preflight$
DECLARE
  v_solicitacoes oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_movimentacoes oid := pg_catalog.to_regclass('public.banco_horas_movimentacoes');
  v_policiais oid := pg_catalog.to_regclass('public.policiais');
  v_v3 oid := pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)');
  v_v2 oid := pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)');
  v_register oid := pg_catalog.to_regprocedure('public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb)');
  v_edit oid := pg_catalog.to_regprocedure('public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text)');
  v_delete oid := pg_catalog.to_regprocedure('public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text)');
  v_grant oid := pg_catalog.to_regprocedure('public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb)');
  v_use oid := pg_catalog.to_regprocedure('public.utilizar_folga_banco_horas_audit_v1(uuid,text,uuid,date,numeric,text,text,text)');
BEGIN
  IF current_user <> 'postgres' THEN RAISE EXCEPTION 'BH_FOLGAS_MIGRATION_REQUIRES_POSTGRES_OWNER'; END IF;
  IF v_solicitacoes IS NULL OR v_movimentacoes IS NULL OR v_policiais IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGAS_REQUIRED_TABLE_MISSING';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_solicitacoes AND attname='aplicacao_escala_status' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_solicitacoes AND attname='analisada_por' AND atttypid='pg_catalog.uuid'::pg_catalog.regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_solicitacoes AND attname='origem_dispensa' AND atttypid='pg_catalog.text'::pg_catalog.regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_movimentacoes AND attname='quantidade_folgas' AND atttypid='pg_catalog.int4'::pg_catalog.regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_movimentacoes AND attname='registrado_por' AND atttypid='pg_catalog.uuid'::pg_catalog.regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_movimentacoes AND attname='solicitacao_id' AND atttypid='pg_catalog.uuid'::pg_catalog.regtype AND NOT attisdropped) THEN
    RAISE EXCEPTION 'BH_FOLGAS_SCHEMA_MISMATCH_OR_BASE_MIGRATION_MISSING';
  END IF;
  IF v_v3 IS NULL OR v_v2 IS NULL OR v_register IS NULL OR v_edit IS NULL
     OR v_delete IS NULL OR v_grant IS NULL OR v_use IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGAS_REQUIRED_RPC_MISSING';
  END IF;
  IF md5(pg_catalog.pg_get_functiondef(v_v3)) <> '8c328842e13d9e176646f596c56fa1a7'
     OR md5(pg_catalog.pg_get_functiondef(v_v2)) <> '262a29c31bbb5dbcb116633209bb83ff' THEN
    RAISE EXCEPTION 'BH_FOLGAS_RPC_FINGERPRINT_MISMATCH';
  END IF;
  IF NOT pg_catalog.has_function_privilege('service_role',v_v3,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_v2,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('anon',v_v2,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('authenticated',v_v2,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_v3,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_v3,'EXECUTE')
     OR EXISTS (
       SELECT 1
       FROM (VALUES
         (v_v2,ARRAY['anon','authenticated','postgres','service_role']::text[]),
         (v_v3,ARRAY['postgres','service_role']::text[])
       ) expected(function_oid,grantees)
       JOIN pg_catalog.pg_proc p ON p.oid=expected.function_oid
       LEFT JOIN LATERAL pg_catalog.aclexplode(
         coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))
       ) acl ON true
       GROUP BY expected.function_oid,expected.grantees,p.proowner
       HAVING pg_catalog.pg_get_userbyid(p.proowner)<>'postgres'
          OR count(*)<>pg_catalog.cardinality(expected.grantees)
          OR pg_catalog.array_agg(
               CASE WHEN acl.grantee=0 THEN 'PUBLIC'::text ELSE pg_catalog.pg_get_userbyid(acl.grantee)::text END
               ORDER BY CASE WHEN acl.grantee=0 THEN 'PUBLIC'::text ELSE pg_catalog.pg_get_userbyid(acl.grantee)::text END
             )<>expected.grantees
          OR pg_catalog.bool_or(acl.grantor<>p.proowner OR acl.privilege_type<>'EXECUTE' OR acl.is_grantable)
     ) THEN
    RAISE EXCEPTION 'BH_FOLGAS_RPC_ACL_MISMATCH';
  END IF;
  IF NOT pg_catalog.has_function_privilege('service_role',v_register,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_edit,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_delete,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_grant,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_use,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_register,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_register,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_edit,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_edit,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_delete,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_delete,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_grant,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_grant,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_use,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_use,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_FOLGAS_ADMIN_RPC_ACL_MISMATCH';
  END IF;
  IF pg_catalog.to_regclass('public.banco_horas_folgas_unidades') IS NOT NULL
     OR pg_catalog.to_regclass('public.banco_horas_folgas_reservas') IS NOT NULL
     OR pg_catalog.to_regclass('public.banco_horas_folgas_unidades_historico') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_movimentacoes AND attname='folga_unidade_id' AND NOT attisdropped)
     OR pg_catalog.to_regprocedure('public.cancelar_solicitacao_banco_horas_v1(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'BH_FOLGAS_OBJECT_COLLISION';
  END IF;
  IF NOT pg_catalog.has_table_privilege('service_role', v_solicitacoes, 'SELECT')
     OR NOT pg_catalog.has_table_privilege('service_role', v_solicitacoes, 'UPDATE')
     OR NOT pg_catalog.has_table_privilege('service_role', v_movimentacoes, 'SELECT')
     OR NOT pg_catalog.has_table_privilege('service_role', v_movimentacoes, 'INSERT')
     OR NOT pg_catalog.has_table_privilege('service_role', v_movimentacoes, 'UPDATE')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid=v_solicitacoes AND relrowsecurity)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid=v_movimentacoes AND relrowsecurity) THEN
    RAISE EXCEPTION 'BH_FOLGAS_ACL_OR_RLS_BASELINE_MISMATCH';
  END IF;
  IF EXISTS (
    SELECT m.policial_id
    FROM public.banco_horas_movimentacoes m
    GROUP BY m.policial_id
    HAVING sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas
                    WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END) < 0
  ) THEN RAISE EXCEPTION 'BH_FOLGAS_NEGATIVE_LEGACY_BALANCE'; END IF;
  IF EXISTS (
    SELECT q.policial_id
    FROM public.banco_horas_solicitacoes q
    LEFT JOIN (
      SELECT m.policial_id, sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas
                                     WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END)::integer AS saldo
      FROM public.banco_horas_movimentacoes m GROUP BY m.policial_id
    ) s ON s.policial_id=q.policial_id
    WHERE q.tipo='dispensa' AND q.origem_dispensa='folga' AND q.status='pendente'
    GROUP BY q.policial_id, s.saldo
    HAVING count(*) > coalesce(s.saldo,0)
  ) THEN RAISE EXCEPTION 'BH_FOLGAS_PENDING_REQUESTS_EXCEED_BALANCE'; END IF;
END;
$preflight$;

CREATE TABLE public.banco_horas_folgas_unidades (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  policial_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  concessao_movimentacao_id uuid REFERENCES public.banco_horas_movimentacoes(id) ON DELETE SET NULL,
  origem_movimentacao_uuid uuid,
  unidade_numero integer NOT NULL,
  origem_descricao text NOT NULL,
  data_concessao timestamptz,
  concedida_por uuid REFERENCES public.policiais(id) ON DELETE RESTRICT,
  legado boolean NOT NULL DEFAULT false,
  situacao text NOT NULL CHECK (situacao IN ('disponivel','reservada','utilizada','revogada','legado_nao_reconciliado')),
  situacao_em timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  situacao_por uuid REFERENCES public.policiais(id) ON DELETE RESTRICT,
  motivo_situacao text,
  criada_em timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT banco_horas_folgas_unidade_origem_check CHECK (
    (origem_movimentacao_uuid IS NULL AND legado
      AND concessao_movimentacao_id IS NULL
      AND origem_descricao='Saldo anterior — origem não identificada'
      AND data_concessao IS NULL AND concedida_por IS NULL)
    OR (origem_movimentacao_uuid IS NOT NULL
      AND (concessao_movimentacao_id IS NULL OR concessao_movimentacao_id=origem_movimentacao_uuid)
      AND length(pg_catalog.btrim(origem_descricao)) > 0
      AND data_concessao IS NOT NULL AND concedida_por IS NOT NULL)
  )
);
ALTER TABLE public.banco_horas_folgas_unidades OWNER TO postgres;
ALTER TABLE public.banco_horas_folgas_unidades ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banco_horas_folgas_unidades FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.banco_horas_folgas_unidades TO service_role;
CREATE INDEX banco_horas_folgas_unidades_disponiveis_idx
  ON public.banco_horas_folgas_unidades (policial_id, data_concessao, id)
  WHERE situacao='disponivel';
CREATE UNIQUE INDEX banco_horas_folgas_unidades_origem_ordem_uidx
  ON public.banco_horas_folgas_unidades (origem_movimentacao_uuid, unidade_numero)
  WHERE origem_movimentacao_uuid IS NOT NULL;

CREATE TABLE public.banco_horas_folgas_reservas (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  folga_unidade_id uuid NOT NULL REFERENCES public.banco_horas_folgas_unidades(id) ON DELETE RESTRICT,
  solicitacao_id uuid NOT NULL REFERENCES public.banco_horas_solicitacoes(id) ON DELETE RESTRICT,
  situacao text NOT NULL CHECK (situacao IN ('reservada','consumida','liberada')),
  reservada_em timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  solicitada_por uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  consumida_em timestamptz,
  liberada_em timestamptz,
  liberada_por uuid REFERENCES public.policiais(id) ON DELETE RESTRICT,
  motivo_liberacao text,
  criada_em timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT banco_horas_folgas_reserva_estado_check CHECK (
    (situacao='reservada' AND consumida_em IS NULL AND liberada_em IS NULL AND liberada_por IS NULL)
    OR (situacao='consumida' AND consumida_em IS NOT NULL AND liberada_em IS NULL AND liberada_por IS NULL)
    OR (situacao='liberada' AND consumida_em IS NULL AND liberada_em IS NOT NULL AND liberada_por IS NOT NULL AND motivo_liberacao IN ('indeferida','cancelada'))
  )
);
ALTER TABLE public.banco_horas_folgas_reservas OWNER TO postgres;
ALTER TABLE public.banco_horas_folgas_reservas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banco_horas_folgas_reservas FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.banco_horas_folgas_reservas TO service_role;
CREATE UNIQUE INDEX banco_horas_folgas_reserva_ativa_unidade_uidx
  ON public.banco_horas_folgas_reservas (folga_unidade_id)
  WHERE situacao IN ('reservada','consumida');
CREATE UNIQUE INDEX banco_horas_folgas_reserva_solicitacao_uidx
  ON public.banco_horas_folgas_reservas (solicitacao_id);
CREATE INDEX banco_horas_folgas_reservas_situacao_idx
  ON public.banco_horas_folgas_reservas (situacao, solicitacao_id);

CREATE TABLE public.banco_horas_folgas_unidades_historico (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  folga_unidade_id uuid NOT NULL REFERENCES public.banco_horas_folgas_unidades(id) ON DELETE RESTRICT,
  reserva_id uuid REFERENCES public.banco_horas_folgas_reservas(id) ON DELETE RESTRICT,
  situacao_anterior text,
  situacao_nova text NOT NULL,
  ator_id uuid REFERENCES public.policiais(id) ON DELETE RESTRICT,
  ocorrido_em timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  motivo text,
  origem_movimentacao_uuid uuid
);
ALTER TABLE public.banco_horas_folgas_unidades_historico OWNER TO postgres;
ALTER TABLE public.banco_horas_folgas_unidades_historico ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banco_horas_folgas_unidades_historico FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.banco_horas_folgas_unidades_historico TO service_role;
CREATE INDEX banco_horas_folgas_unidades_historico_unidade_idx
  ON public.banco_horas_folgas_unidades_historico (folga_unidade_id, ocorrido_em, id);

CREATE FUNCTION public.bloquear_alteracao_historico_folga_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'HISTORICO_FOLGA_APPEND_ONLY';
END;
$$;
ALTER FUNCTION public.bloquear_alteracao_historico_folga_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.bloquear_alteracao_historico_folga_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER banco_horas_folgas_unidades_historico_append_only
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.banco_horas_folgas_unidades_historico
FOR EACH STATEMENT EXECUTE FUNCTION public.bloquear_alteracao_historico_folga_v1();

CREATE FUNCTION public.registrar_historico_unidade_folga_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_reserva uuid;
BEGIN
  SELECT r.id INTO v_reserva FROM public.banco_horas_folgas_reservas r
  WHERE r.folga_unidade_id=NEW.id ORDER BY r.criada_em DESC, r.id DESC LIMIT 1;
  INSERT INTO public.banco_horas_folgas_unidades_historico
    (folga_unidade_id, reserva_id, situacao_anterior, situacao_nova, ator_id, motivo, origem_movimentacao_uuid)
  VALUES (NEW.id, v_reserva,
    CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.situacao END,
    NEW.situacao, NEW.situacao_por, NEW.motivo_situacao, NEW.origem_movimentacao_uuid);
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.registrar_historico_unidade_folga_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.registrar_historico_unidade_folga_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER banco_horas_folgas_unidades_historico_v1
AFTER INSERT OR UPDATE OF situacao ON public.banco_horas_folgas_unidades
FOR EACH ROW EXECUTE FUNCTION public.registrar_historico_unidade_folga_v1();

ALTER TABLE public.banco_horas_movimentacoes
  ADD COLUMN folga_unidade_id uuid REFERENCES public.banco_horas_folgas_unidades(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX banco_horas_movimentacoes_folga_unidade_uidx
  ON public.banco_horas_movimentacoes (folga_unidade_id)
  WHERE folga_unidade_id IS NOT NULL;

CREATE FUNCTION public.proteger_integridade_folga_movimentacao_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_policial_id uuid;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.tipo='utilizacao_folga' AND NEW.folga_unidade_id IS NULL THEN
      RAISE EXCEPTION 'FOLGA_UNIDADE_OBRIGATORIA';
    END IF;
    IF NEW.tipo='utilizacao_folga'
       AND coalesce(current_setting('log2cia.bh_origin',true),'') NOT IN ('rpc_utilizacao_folga_v2','supabase_rpc_analisar_solicitacao') THEN
      RAISE EXCEPTION 'FOLGA_UTILIZACAO_FORA_DA_RPC_AUTORIZADA';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(NEW.policial_id::text));
    RETURN NEW;
  END IF;

  IF OLD.tipo='utilizacao_folga' OR (TG_OP='UPDATE' AND NEW.tipo='utilizacao_folga') THEN
    RAISE EXCEPTION 'UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL';
  END IF;
  FOR v_policial_id IN
    SELECT DISTINCT ids.policial_id
    FROM (VALUES (OLD.policial_id), (CASE WHEN TG_OP='UPDATE' THEN NEW.policial_id ELSE OLD.policial_id END)) AS ids(policial_id)
    ORDER BY ids.policial_id
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_policial_id::text));
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.proteger_integridade_folga_movimentacao_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.proteger_integridade_folga_movimentacao_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER banco_horas_proteger_integridade_folga_movimentacao_v1
BEFORE INSERT OR UPDATE OR DELETE ON public.banco_horas_movimentacoes
FOR EACH ROW EXECUTE FUNCTION public.proteger_integridade_folga_movimentacao_v1();

ALTER TABLE public.banco_horas_solicitacoes
  ADD COLUMN cancelada_por uuid REFERENCES public.policiais(id) ON DELETE RESTRICT,
  ADD COLUMN cancelada_em timestamptz;
ALTER TABLE public.banco_horas_solicitacoes DROP CONSTRAINT banco_horas_solicitacoes_status_check;
ALTER TABLE public.banco_horas_solicitacoes
  ADD CONSTRAINT banco_horas_solicitacoes_status_check CHECK (status IN ('pendente','deferida','indeferida','cancelada'));
ALTER TABLE public.banco_horas_solicitacoes DROP CONSTRAINT banco_horas_analise_consistente;
ALTER TABLE public.banco_horas_solicitacoes
  ADD CONSTRAINT banco_horas_analise_consistente CHECK (
    (status='pendente' AND analisada_por IS NULL AND analisada_em IS NULL AND cancelada_por IS NULL AND cancelada_em IS NULL)
    OR (status IN ('deferida','indeferida') AND analisada_por IS NOT NULL AND analisada_em IS NOT NULL AND cancelada_por IS NULL AND cancelada_em IS NULL)
    OR (status='cancelada' AND analisada_por IS NULL AND analisada_em IS NULL AND cancelada_por=policial_id AND cancelada_em IS NOT NULL)
  );

-- Concessões históricas ficam identificadas, mas não são marcadas como
-- disponíveis/consumidas porque o extrato antigo não liga cada uso à origem.
INSERT INTO public.banco_horas_folgas_unidades
  (policial_id, concessao_movimentacao_id, origem_movimentacao_uuid, unidade_numero,
   origem_descricao, data_concessao, concedida_por, legado, situacao, situacao_por, motivo_situacao)
SELECT m.policial_id, m.id, m.id, g.unidade_numero,
       m.descricao, m.created_at, m.registrado_por, true,
       'legado_nao_reconciliado', m.registrado_por,
       'Concessão histórica identificada; consumo anterior sem vínculo individual comprovável'
FROM public.banco_horas_movimentacoes m
CROSS JOIN LATERAL pg_catalog.generate_series(1, m.quantidade_folgas) AS g(unidade_numero)
WHERE m.tipo='concessao_folga';

-- O saldo líquido atual vira unidades anônimas separadas. As pendências
-- antigas recebem reserva explícita dessas unidades; não se inventa a origem.
WITH saldos AS (
  SELECT p.id AS policial_id,
         coalesce(sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas
                           WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END),0)::integer AS saldo
  FROM public.policiais p LEFT JOIN public.banco_horas_movimentacoes m ON m.policial_id=p.id
  GROUP BY p.id
)
INSERT INTO public.banco_horas_folgas_unidades
  (policial_id, unidade_numero, origem_descricao, legado, situacao, situacao_por, motivo_situacao)
SELECT s.policial_id, g.unidade_numero,
       'Saldo anterior — origem não identificada', true, 'disponivel', NULL,
       'Saldo líquido anterior à individualização; origem não identificada'
FROM saldos s
CROSS JOIN LATERAL pg_catalog.generate_series(1, greatest(s.saldo,0)) AS g(unidade_numero)
WHERE s.saldo > 0;

WITH pendentes AS (
  SELECT q.id AS solicitacao_id, q.policial_id,
         row_number() OVER (PARTITION BY q.policial_id ORDER BY q.created_at, q.id) AS ordem
  FROM public.banco_horas_solicitacoes q
  WHERE q.tipo='dispensa' AND q.origem_dispensa='folga' AND q.status='pendente'
), unidades AS (
  SELECT u.id, u.policial_id,
         row_number() OVER (PARTITION BY u.policial_id ORDER BY u.unidade_numero, u.id) AS ordem
  FROM public.banco_horas_folgas_unidades u
  WHERE u.legado AND u.origem_movimentacao_uuid IS NULL AND u.situacao='disponivel'
)
INSERT INTO public.banco_horas_folgas_reservas
  (folga_unidade_id, solicitacao_id, situacao, reservada_em, solicitada_por)
SELECT u.id, p.solicitacao_id, 'reservada', q.created_at, q.policial_id
FROM pendentes p JOIN unidades u ON u.policial_id=p.policial_id AND u.ordem=p.ordem
JOIN public.banco_horas_solicitacoes q ON q.id=p.solicitacao_id;
UPDATE public.banco_horas_folgas_unidades u SET situacao='reservada',
  situacao_por=r.solicitada_por,
  motivo_situacao='Solicitação pendente anterior; reserva preservada na individualização'
FROM public.banco_horas_folgas_reservas r
WHERE r.folga_unidade_id=u.id AND r.situacao='reservada';

CREATE FUNCTION public.sincronizar_unidades_folga_banco_horas_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_id uuid;
  v_ativos integer;
  v_protegidos integer;
  v_remover integer;
  v_actor uuid;
  v_reason text := nullif(current_setting('log2cia.bh_justification',true),'');
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.tipo='concessao_folga' THEN
      INSERT INTO public.banco_horas_folgas_unidades
        (policial_id, concessao_movimentacao_id, origem_movimentacao_uuid, unidade_numero,
         origem_descricao, data_concessao, concedida_por, situacao, situacao_por, motivo_situacao)
      SELECT NEW.policial_id, NEW.id, NEW.id, g.unidade_numero,
             NEW.descricao, NEW.created_at, NEW.registrado_por, 'disponivel', NEW.registrado_por,
             'Unidade individual gerada por concessão registrada'
      FROM pg_catalog.generate_series(1,NEW.quantidade_folgas) AS g(unidade_numero);
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP='DELETE' THEN
    IF OLD.tipo<>'concessao_folga' THEN RETURN OLD; END IF;
  ELSIF OLD.tipo<>'concessao_folga' AND NEW.tipo<>'concessao_folga' THEN
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades u
             WHERE u.origem_movimentacao_uuid=OLD.id AND u.legado
               AND u.situacao='legado_nao_reconciliado') THEN
    RAISE EXCEPTION 'FOLGA_LEGADA_NAO_RECONCILIADA';
  END IF;
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades u
               WHERE u.origem_movimentacao_uuid=OLD.id AND u.situacao IN ('reservada','utilizada')) THEN
      RAISE EXCEPTION 'FOLGA_COM_RESERVA_OU_UTILIZACAO';
    END IF;
    v_actor := nullif(current_setting('log2cia.bh_actor_id',true),'')::uuid;
    UPDATE public.banco_horas_folgas_unidades SET situacao='revogada', situacao_em=pg_catalog.clock_timestamp(),
      situacao_por=v_actor, motivo_situacao=coalesce(v_reason,'Concessão excluída por operação autorizada')
    WHERE origem_movimentacao_uuid=OLD.id AND situacao='disponivel';
    RETURN OLD;
  END IF;

  IF EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades u
             WHERE u.origem_movimentacao_uuid=OLD.id AND u.legado
               AND u.situacao='legado_nao_reconciliado') THEN
    RAISE EXCEPTION 'FOLGA_LEGADA_NAO_RECONCILIADA';
  END IF;
  SELECT count(*) FILTER (WHERE situacao IN ('reservada','utilizada')),
         count(*) FILTER (WHERE situacao<>'revogada')
    INTO v_protegidos, v_ativos
  FROM public.banco_horas_folgas_unidades
  WHERE origem_movimentacao_uuid=OLD.id;
  IF NEW.tipo<>'concessao_folga' THEN
    IF v_protegidos>0 THEN RAISE EXCEPTION 'FOLGA_COM_RESERVA_OU_UTILIZACAO'; END IF;
    UPDATE public.banco_horas_folgas_unidades SET concessao_movimentacao_id=NULL,
      situacao='revogada', situacao_em=pg_catalog.clock_timestamp(),
      situacao_por=nullif(current_setting('log2cia.bh_actor_id',true),'')::uuid,
      motivo_situacao=coalesce(v_reason,'Concessão alterada por operação autorizada')
    WHERE origem_movimentacao_uuid=OLD.id AND situacao='disponivel';
    RETURN NEW;
  END IF;
  IF NEW.quantidade_folgas < v_protegidos THEN RAISE EXCEPTION 'FOLGA_COM_RESERVA_OU_UTILIZACAO'; END IF;
  v_remover := greatest(v_ativos-NEW.quantidade_folgas,0);
  FOR v_id IN SELECT id FROM public.banco_horas_folgas_unidades
    WHERE origem_movimentacao_uuid=OLD.id AND situacao='disponivel'
    ORDER BY unidade_numero DESC, id DESC LIMIT v_remover FOR UPDATE
  LOOP
    UPDATE public.banco_horas_folgas_unidades SET situacao='revogada', situacao_em=pg_catalog.clock_timestamp(),
      situacao_por=nullif(current_setting('log2cia.bh_actor_id',true),'')::uuid,
      motivo_situacao=coalesce(v_reason,'Quantidade da concessão reduzida por operação autorizada') WHERE id=v_id;
  END LOOP;
  SELECT coalesce(max(unidade_numero),0) INTO v_ativos
  FROM public.banco_horas_folgas_unidades WHERE origem_movimentacao_uuid=NEW.id;
  IF NEW.quantidade_folgas > (SELECT count(*) FROM public.banco_horas_folgas_unidades
      WHERE origem_movimentacao_uuid=NEW.id AND situacao<>'revogada') THEN
    INSERT INTO public.banco_horas_folgas_unidades
      (policial_id, concessao_movimentacao_id, origem_movimentacao_uuid, unidade_numero,
       origem_descricao, data_concessao, concedida_por, situacao, situacao_por, motivo_situacao)
    SELECT NEW.policial_id, NEW.id, NEW.id, g.unidade_numero,
           NEW.descricao, NEW.created_at, NEW.registrado_por, 'disponivel', NEW.registrado_por,
           'Unidade individual gerada por concessão registrada'
    FROM pg_catalog.generate_series(v_ativos+1,
      v_ativos + NEW.quantidade_folgas - (SELECT count(*) FROM public.banco_horas_folgas_unidades
        WHERE origem_movimentacao_uuid=NEW.id AND situacao<>'revogada')) AS g(unidade_numero);
  END IF;
  UPDATE public.banco_horas_folgas_unidades SET policial_id=NEW.policial_id,
      origem_descricao=NEW.descricao, data_concessao=NEW.created_at, concedida_por=NEW.registrado_por
  WHERE origem_movimentacao_uuid=NEW.id AND situacao IN ('disponivel','reservada');
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.sincronizar_unidades_folga_banco_horas_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sincronizar_unidades_folga_banco_horas_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER sincronizar_unidades_folga_banco_horas_v1
AFTER INSERT OR UPDATE OR DELETE ON public.banco_horas_movimentacoes
FOR EACH ROW EXECUTE FUNCTION public.sincronizar_unidades_folga_banco_horas_v1();

-- Os escritores administrativos existentes passam a usar o mesmo lock por
-- policial que solicitação, deferimento e utilização individual.
CREATE OR REPLACE FUNCTION public.registrar_movimentacao_banco_horas_audit_v1(
  p_actor_id uuid, p_actor_role text, p_payload jsonb
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_row public.banco_horas_movimentacoes;
  v_policial_id uuid;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
  v_prev_justification text := current_setting('log2cia.bh_justification',true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','p1')
     OR p_payload IS NULL OR pg_catalog.jsonb_typeof(p_payload)<>'object' THEN
    RAISE EXCEPTION 'BH_AUDIT_INVALID_ACTOR_OR_PAYLOAD';
  END IF;
  v_policial_id := nullif(p_payload->>'policial_id','')::uuid;
  IF v_policial_id IS NULL THEN RAISE EXCEPTION 'BH_AUDIT_INVALID_POLICIAL'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_policial_id::text));
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_actor_id::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',p_actor_role,true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',
    CASE WHEN p_payload->>'tipo'='concessao_folga' THEN 'api_conceder_folga' ELSE 'api_movimentar' END,true);
  INSERT INTO public.banco_horas_movimentacoes
    (policial_id,tipo,horas,quantidade_folgas,horas_servico,descricao,data_referencia,
     turno,turno_descricao,registrado_por)
  VALUES (v_policial_id,p_payload->>'tipo',(p_payload->>'horas')::numeric,
    coalesce((p_payload->>'quantidade_folgas')::integer,0),
    nullif(p_payload->>'horas_servico','')::numeric,p_payload->>'descricao',
    nullif(p_payload->>'data_referencia','')::date,p_payload->>'turno',
    p_payload->>'turno_descricao',p_actor_id)
  RETURNING * INTO v_row;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(v_prev_justification,''),true);
  RETURN v_row;
END;
$$;
ALTER FUNCTION public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.editar_movimentacao_banco_horas_audit_v1(
  p_actor_id uuid, p_actor_role text, p_movimentacao_id uuid, p_payload jsonb, p_justificativa text DEFAULT NULL
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_row public.banco_horas_movimentacoes;
  v_policial_id uuid;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
  v_prev_justification text := current_setting('log2cia.bh_justification',true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','p1') OR p_payload IS NULL
     OR pg_catalog.jsonb_typeof(p_payload)<>'object' THEN RAISE EXCEPTION 'BH_AUDIT_INVALID_ACTOR_OR_PAYLOAD'; END IF;
  SELECT m.policial_id INTO v_policial_id FROM public.banco_horas_movimentacoes m WHERE m.id=p_movimentacao_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_policial_id::text));
  SELECT * INTO v_row FROM public.banco_horas_movimentacoes m WHERE m.id=p_movimentacao_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_row.tipo='utilizacao_folga' OR v_row.folga_unidade_id IS NOT NULL THEN
    RAISE EXCEPTION 'UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL';
  END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_actor_id::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',p_actor_role,true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','api_manual_update',true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(p_justificativa,''),true);
  UPDATE public.banco_horas_movimentacoes SET
    tipo=p_payload->>'tipo', horas=(p_payload->>'horas')::numeric,
    quantidade_folgas=coalesce((p_payload->>'quantidade_folgas')::integer,0),
    descricao=p_payload->>'descricao',data_referencia=nullif(p_payload->>'data_referencia','')::date,
    turno=p_payload->>'turno',turno_descricao=p_payload->>'turno_descricao'
  WHERE id=p_movimentacao_id RETURNING * INTO v_row;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(v_prev_justification,''),true);
  RETURN v_row;
END;
$$;
ALTER FUNCTION public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(
  p_actor_id uuid, p_actor_role text, p_movimentacao_id uuid, p_justificativa text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_id uuid;
  v_row public.banco_horas_movimentacoes;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
  v_prev_justification text := current_setting('log2cia.bh_justification',true);
BEGIN
  IF p_actor_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('master','p1','oficial') THEN RAISE EXCEPTION 'BH_AUDIT_INVALID_ACTOR'; END IF;
  SELECT m.* INTO v_row FROM public.banco_horas_movimentacoes m WHERE m.id=p_movimentacao_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_row.policial_id::text));
  SELECT m.* INTO v_row FROM public.banco_horas_movimentacoes m WHERE m.id=p_movimentacao_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_row.tipo='utilizacao_folga' OR v_row.folga_unidade_id IS NOT NULL THEN
    RAISE EXCEPTION 'UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL';
  END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_actor_id::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',p_actor_role,true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','api_manual_delete',true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(p_justificativa,''),true);
  DELETE FROM public.banco_horas_movimentacoes WHERE id=p_movimentacao_id RETURNING id INTO v_id;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(v_prev_justification,''),true);
  RETURN v_id;
END;
$$;
ALTER FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.registrar_utilizacao_folga_banco_horas_v2(
  p_policial_id uuid, p_data_referencia date, p_horas_servico numeric,
  p_turno text, p_turno_descricao text, p_descricao text, p_registrado_por uuid
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_mov public.banco_horas_movimentacoes;
  v_unidade uuid;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
  v_actor_role text;
BEGIN
  IF p_policial_id IS NULL OR p_registrado_por IS NULL OR p_data_referencia IS NULL
     OR p_horas_servico IS NULL OR p_horas_servico<=0 THEN RAISE EXCEPTION 'DADOS_FOLGA_INVALIDOS'; END IF;
  IF p_turno IS NOT NULL AND p_turno NOT IN ('A','B','OUTRO') THEN RAISE EXCEPTION 'TURNO_INVALIDO'; END IF;
  IF p_turno='OUTRO' AND length(pg_catalog.btrim(coalesce(p_turno_descricao,'')))=0 THEN RAISE EXCEPTION 'TURNO_DESCRICAO_OBRIGATORIA'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_policial_id::text));
  SELECT pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))) INTO v_actor_role
  FROM public.policiais p WHERE p.id=p_registrado_por;
  IF NOT FOUND THEN RAISE EXCEPTION 'ATOR_NAO_ENCONTRADO'; END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_registrado_por::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',v_actor_role,true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','rpc_utilizacao_folga_v2',true);
  SELECT u.id INTO v_unidade FROM public.banco_horas_folgas_unidades u
  WHERE u.policial_id=p_policial_id AND u.situacao='disponivel'
  ORDER BY CASE WHEN u.origem_movimentacao_uuid IS NULL THEN 0 ELSE 1 END,
           u.data_concessao NULLS FIRST, u.id
  FOR UPDATE SKIP LOCKED LIMIT 1;
  IF v_unidade IS NULL THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
  INSERT INTO public.banco_horas_movimentacoes
    (policial_id,tipo,horas,quantidade_folgas,horas_servico,descricao,data_referencia,turno,turno_descricao,registrado_por,folga_unidade_id)
  VALUES (p_policial_id,'utilizacao_folga',0,1,p_horas_servico,
    coalesce(nullif(pg_catalog.btrim(p_descricao),''),'Utilização de 1 folga disponível no saldo de folgas'),
    p_data_referencia,p_turno,CASE WHEN p_turno='OUTRO' THEN pg_catalog.btrim(p_turno_descricao) ELSE NULL END,
    p_registrado_por,v_unidade) RETURNING * INTO v_mov;
  UPDATE public.banco_horas_folgas_unidades SET situacao='utilizada', situacao_em=pg_catalog.clock_timestamp(),
    situacao_por=p_registrado_por, motivo_situacao='Utilização registrada no Banco de Horas'
  WHERE id=v_unidade AND situacao='disponivel';
  IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  RETURN v_mov;
END;
$$;
ALTER FUNCTION public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.analisar_solicitacao_banco_horas_v3(
  p_solicitacao_id uuid, p_status text, p_parecer text, p_analisada_por uuid
) RETURNS public.banco_horas_solicitacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_solicitacao public.banco_horas_solicitacoes;
  v_mov public.banco_horas_movimentacoes;
  v_reserva public.banco_horas_folgas_reservas;
  v_unidade public.banco_horas_folgas_unidades;
  v_actor_role text;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('deferida','indeferida')
     OR p_solicitacao_id IS NULL OR p_analisada_por IS NULL THEN RAISE EXCEPTION 'STATUS_INVALIDO'; END IF;
  SELECT * INTO v_solicitacao FROM public.banco_horas_solicitacoes WHERE id=p_solicitacao_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SOLICITACAO_NAO_ENCONTRADA'; END IF;
  IF v_solicitacao.status<>'pendente' THEN RAISE EXCEPTION 'SOLICITACAO_NAO_PENDENTE'; END IF;
  IF p_status='indeferida' AND length(pg_catalog.btrim(coalesce(p_parecer,'')))=0 THEN RAISE EXCEPTION 'PARECER_OBRIGATORIO'; END IF;
  IF v_solicitacao.tipo='dispensa' AND v_solicitacao.origem_dispensa='folga' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_solicitacao.policial_id::text));
    SELECT * INTO v_reserva FROM public.banco_horas_folgas_reservas
      WHERE solicitacao_id=v_solicitacao.id AND situacao='reservada' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
    SELECT * INTO v_unidade FROM public.banco_horas_folgas_unidades
      WHERE id=v_reserva.folga_unidade_id AND policial_id=v_solicitacao.policial_id AND situacao='reservada' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
  END IF;
  SELECT pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))) INTO v_actor_role
    FROM public.policiais p WHERE p.id=p_analisada_por;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_analisada_por::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_actor_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','supabase_rpc_analisar_solicitacao',true);
  UPDATE public.banco_horas_solicitacoes SET status=p_status, analisada_por=p_analisada_por,
    analisada_em=pg_catalog.now(), parecer=nullif(pg_catalog.btrim(p_parecer),''), updated_at=pg_catalog.now()
  WHERE id=p_solicitacao_id;
  IF p_status='deferida' THEN
    IF v_solicitacao.tipo='inclusao_horas' THEN
      INSERT INTO public.banco_horas_movimentacoes
        (policial_id,tipo,horas,quantidade_folgas,descricao,data_referencia,turno,turno_descricao,solicitacao_id,registrado_por)
      VALUES (v_solicitacao.policial_id,'credito',v_solicitacao.horas_solicitadas,0,
        'Crédito de horas — solicitação deferida',v_solicitacao.data_servico,v_solicitacao.turno,
        v_solicitacao.turno_descricao,v_solicitacao.id,p_analisada_por);
    ELSIF v_solicitacao.tipo='dispensa' AND v_solicitacao.origem_dispensa='banco_horas' THEN
      INSERT INTO public.banco_horas_movimentacoes
        (policial_id,tipo,horas,quantidade_folgas,descricao,data_referencia,turno,turno_descricao,solicitacao_id,registrado_por)
      VALUES (v_solicitacao.policial_id,'debito',v_solicitacao.horas_solicitadas,0,
        'Utilização de '||pg_catalog.trim_scale(v_solicitacao.horas_solicitadas)::text||' horas disponíveis no Banco de Horas',
        v_solicitacao.data_servico,v_solicitacao.turno,v_solicitacao.turno_descricao,v_solicitacao.id,p_analisada_por);
    ELSIF v_solicitacao.tipo='dispensa' AND v_solicitacao.origem_dispensa='folga' THEN
      INSERT INTO public.banco_horas_movimentacoes
        (policial_id,tipo,horas,quantidade_folgas,horas_servico,descricao,data_referencia,turno,turno_descricao,solicitacao_id,registrado_por,folga_unidade_id)
      VALUES (v_solicitacao.policial_id,'utilizacao_folga',0,1,v_solicitacao.horas_solicitadas,
        'Utilização de 1 folga disponível no saldo de folgas',v_solicitacao.data_servico,v_solicitacao.turno,
        v_solicitacao.turno_descricao,v_solicitacao.id,p_analisada_por,v_unidade.id) RETURNING * INTO v_mov;
      UPDATE public.banco_horas_folgas_unidades SET situacao='utilizada',situacao_em=pg_catalog.clock_timestamp(),
        situacao_por=p_analisada_por,motivo_situacao='Dispensa deferida; unidade consumida uma única vez'
      WHERE id=v_unidade.id AND situacao='reservada';
      IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
      UPDATE public.banco_horas_folgas_reservas SET situacao='consumida',consumida_em=pg_catalog.clock_timestamp()
      WHERE id=v_reserva.id AND situacao='reservada';
      IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
    ELSIF v_solicitacao.tipo='folga' THEN
      INSERT INTO public.banco_horas_movimentacoes
        (policial_id,tipo,horas,quantidade_folgas,descricao,solicitacao_id,registrado_por)
      VALUES (v_solicitacao.policial_id,'concessao_folga',0,v_solicitacao.quantidade_folgas,
        'Concessão de folga de serviço — solicitação deferida',v_solicitacao.id,p_analisada_por);
    END IF;
  ELSIF v_reserva.id IS NOT NULL THEN
    UPDATE public.banco_horas_folgas_reservas SET situacao='liberada',liberada_em=pg_catalog.clock_timestamp(),
      liberada_por=p_analisada_por,motivo_liberacao='indeferida'
    WHERE id=v_reserva.id AND situacao='reservada';
    IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
    UPDATE public.banco_horas_folgas_unidades SET situacao='disponivel',situacao_em=pg_catalog.clock_timestamp(),
      situacao_por=p_analisada_por,motivo_situacao='Solicitação indeferida; reserva liberada'
    WHERE id=v_reserva.folga_unidade_id AND situacao='reservada';
    IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
  END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  SELECT * INTO v_solicitacao FROM public.banco_horas_solicitacoes WHERE id=p_solicitacao_id;
  RETURN v_solicitacao;
END;
$$;
ALTER FUNCTION public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid) OWNER TO postgres;

CREATE FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(
  p_actor_id uuid, p_folga_unidade_id uuid, p_horas_solicitadas numeric,
  p_data_servico date, p_turno text, p_turno_descricao text,
  p_justificativa text, p_numero_ocorrencia text
) RETURNS public.banco_horas_solicitacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_unidade public.banco_horas_folgas_unidades;
  v_solicitacao public.banco_horas_solicitacoes;
BEGIN
  IF p_actor_id IS NULL OR p_folga_unidade_id IS NULL OR p_data_servico IS NULL
     OR p_horas_solicitadas IS NULL OR p_horas_solicitadas<=0
     OR p_turno NOT IN ('A','B','OUTRO') OR length(pg_catalog.btrim(coalesce(p_justificativa,'')))=0
     OR (p_turno='OUTRO' AND length(pg_catalog.btrim(coalesce(p_turno_descricao,'')))=0) THEN
    RAISE EXCEPTION 'DADOS_DISPENSA_INVALIDOS';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_actor_id::text));
  SELECT * INTO v_unidade FROM public.banco_horas_folgas_unidades
    WHERE id=p_folga_unidade_id AND policial_id=p_actor_id AND situacao='disponivel' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
  INSERT INTO public.banco_horas_solicitacoes
    (policial_id,tipo,origem_dispensa,horas_solicitadas,quantidade_folgas,data_fato_beneficio,
     data_servico,turno,turno_descricao,numero_ocorrencia,justificativa,status)
  VALUES (p_actor_id,'dispensa','folga',p_horas_solicitadas,0,NULL,p_data_servico,p_turno,
    CASE WHEN p_turno='OUTRO' THEN pg_catalog.btrim(p_turno_descricao) ELSE NULL END,
    nullif(pg_catalog.btrim(p_numero_ocorrencia),''),pg_catalog.btrim(p_justificativa),'pendente')
  RETURNING * INTO v_solicitacao;
  INSERT INTO public.banco_horas_folgas_reservas
    (folga_unidade_id,solicitacao_id,situacao,solicitada_por)
  VALUES (v_unidade.id,v_solicitacao.id,'reservada',p_actor_id);
  UPDATE public.banco_horas_folgas_unidades SET situacao='reservada',situacao_em=pg_catalog.clock_timestamp(),
    situacao_por=p_actor_id,motivo_situacao='Reservada por solicitação pendente'
  WHERE id=v_unidade.id AND situacao='disponivel';
  IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
  RETURN v_solicitacao;
END;
$$;
ALTER FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(uuid,uuid,numeric,date,text,text,text,text) OWNER TO postgres;

CREATE FUNCTION public.cancelar_solicitacao_banco_horas_v1(p_solicitacao_id uuid,p_actor_id uuid)
RETURNS public.banco_horas_solicitacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_solicitacao public.banco_horas_solicitacoes;
  v_reserva public.banco_horas_folgas_reservas;
BEGIN
  IF p_solicitacao_id IS NULL OR p_actor_id IS NULL THEN RAISE EXCEPTION 'DADOS_CANCELAMENTO_INVALIDOS'; END IF;
  SELECT * INTO v_solicitacao FROM public.banco_horas_solicitacoes
    WHERE id=p_solicitacao_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SOLICITACAO_NAO_ENCONTRADA'; END IF;
  IF v_solicitacao.policial_id<>p_actor_id THEN RAISE EXCEPTION 'SOLICITACAO_NAO_PERTENCE_AO_POLICIAL'; END IF;
  IF v_solicitacao.status<>'pendente' THEN RAISE EXCEPTION 'SOLICITACAO_NAO_PENDENTE'; END IF;
  IF v_solicitacao.tipo='dispensa' AND v_solicitacao.origem_dispensa='folga' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_actor_id::text));
    SELECT * INTO v_reserva FROM public.banco_horas_folgas_reservas
      WHERE solicitacao_id=p_solicitacao_id AND situacao='reservada' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_RESERVA_AUSENTE'; END IF;
    UPDATE public.banco_horas_folgas_reservas SET situacao='liberada',liberada_em=pg_catalog.clock_timestamp(),
      liberada_por=p_actor_id,motivo_liberacao='cancelada' WHERE id=v_reserva.id AND situacao='reservada';
    UPDATE public.banco_horas_folgas_unidades SET situacao='disponivel',situacao_em=pg_catalog.clock_timestamp(),
      situacao_por=p_actor_id,motivo_situacao='Solicitação cancelada; reserva liberada'
    WHERE id=v_reserva.folga_unidade_id AND situacao='reservada';
    IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_RESERVA_AUSENTE'; END IF;
  END IF;
  UPDATE public.banco_horas_solicitacoes SET status='cancelada',cancelada_por=p_actor_id,
    cancelada_em=pg_catalog.clock_timestamp(),updated_at=pg_catalog.clock_timestamp()
  WHERE id=p_solicitacao_id RETURNING * INTO v_solicitacao;
  RETURN v_solicitacao;
END;
$$;
ALTER FUNCTION public.cancelar_solicitacao_banco_horas_v1(uuid,uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(uuid,uuid,numeric,date,text,text,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancelar_solicitacao_banco_horas_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(uuid,uuid,numeric,date,text,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancelar_solicitacao_banco_horas_v1(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid) TO service_role;

COMMENT ON TABLE public.banco_horas_folgas_unidades IS
  'Unidades de folga identificáveis por UUID. Saldo antigo sem vínculo individual comprovável é explicitamente rotulado como origem não identificada.';
COMMENT ON TABLE public.banco_horas_folgas_reservas IS
  'Histórico da reserva de uma unidade por solicitação; indeferimento/cancelamento libera a unidade sem consumo.';
COMMENT ON COLUMN public.banco_horas_movimentacoes.folga_unidade_id IS
  'Unidade individual consumida por esta utilização de folga; nulo somente para movimentos históricos anteriores à rastreabilidade individual.';

COMMIT;
