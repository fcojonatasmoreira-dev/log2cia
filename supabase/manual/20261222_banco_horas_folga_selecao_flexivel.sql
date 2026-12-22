-- Banco de Horas: seleção da folga pelo Oficial ou, após deferimento,
-- identificação pelo escalante. Requer M1 e M2 aplicadas.
-- Não altera saldos antigos nem reexecuta M1/M2.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $preflight$
DECLARE
  v_req oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_res oid := pg_catalog.to_regclass('public.banco_horas_folgas_reservas');
  v_units oid := pg_catalog.to_regclass('public.banco_horas_folgas_unidades');
  v_mov oid := pg_catalog.to_regclass('public.banco_horas_movimentacoes');
  v_v2 oid := pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)');
  v_v3 oid := pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)');
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'postgres'
     OR pg_catalog.current_setting('server_version_num')::integer < 170000
     OR v_req IS NULL OR v_res IS NULL OR v_units IS NULL OR v_mov IS NULL
     OR v_v2 IS NULL OR v_v3 IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_FLEX_ABORT|identity_or_required_object';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute WHERE attrelid=v_req AND attname IN
       ('aplicacao_escala_status','aplicacao_escala_por','aplicacao_escala_em') AND NOT attisdropped) <> 3
     OR pg_catalog.to_regprocedure('public.banco_horas_dispensa_aplicacao_escala_estado_v1()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_req
       AND tgname='banco_horas_dispensa_aplicacao_escala_estado_v1' AND NOT tgisinternal)
     OR pg_catalog.to_regprocedure('public.bh_exigir_reserva_dispensa_folga_transicao_v1()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_req
       AND tgname='bh_exigir_reserva_dispensa_folga_transicao_v1' AND NOT tgisinternal)
     OR pg_catalog.md5(pg_catalog.pg_get_functiondef(v_v2)) <> '76638f61ba13764eba8939b29d790e34'
     OR pg_catalog.md5(pg_catalog.pg_get_functiondef(v_v3)) <> 'edc2b7bcc96abdb052eb20564fe61fa4'
     OR pg_catalog.has_function_privilege('anon',v_v2,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_v2,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_v2,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_FOLGA_FLEX_ABORT|m1_m2_or_v2_security_mismatch';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_res AND NOT attisdropped
       AND attname IN ('indicada_por','indicada_em','identificada_por','identificada_em'))
     OR pg_catalog.to_regclass('public.banco_horas_folgas_reservas_historico') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.indicar_folga_dispensa_banco_horas_v1(uuid,uuid,uuid)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid)') IS NOT NULL
     OR pg_catalog.to_regclass('public.banco_horas_folga_atribuicao_capacidade') IS NOT NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_FLEX_ABORT|objects_already_present';
  END IF;
  IF NOT pg_catalog.has_table_privilege('service_role',v_res,'SELECT,UPDATE')
     OR NOT pg_catalog.has_table_privilege('service_role',v_units,'SELECT,UPDATE')
     OR NOT pg_catalog.has_table_privilege('service_role',v_mov,'SELECT,UPDATE')
     OR pg_catalog.has_table_privilege('anon',v_res,'SELECT,INSERT,UPDATE,DELETE')
     OR pg_catalog.has_table_privilege('authenticated',v_res,'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'BH_FOLGA_FLEX_ABORT|table_acl_mismatch';
  END IF;
END;
$preflight$;

ALTER TABLE public.banco_horas_folgas_reservas
  ADD COLUMN indicada_por uuid REFERENCES public.policiais(id) ON DELETE RESTRICT,
  ADD COLUMN indicada_em timestamptz,
  ADD COLUMN identificada_por uuid REFERENCES public.policiais(id) ON DELETE RESTRICT,
  ADD COLUMN identificada_em timestamptz,
  ADD CONSTRAINT banco_horas_folgas_reserva_indicacao_check
    CHECK ((indicada_por IS NULL AND indicada_em IS NULL) OR (indicada_por IS NOT NULL AND indicada_em IS NOT NULL)),
  ADD CONSTRAINT banco_horas_folgas_reserva_identificacao_check
    CHECK ((identificada_por IS NULL AND identificada_em IS NULL) OR (identificada_por IS NOT NULL AND identificada_em IS NOT NULL));

CREATE TABLE public.banco_horas_folgas_reservas_historico (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  reserva_id uuid NOT NULL REFERENCES public.banco_horas_folgas_reservas(id) ON DELETE RESTRICT,
  solicitacao_id uuid NOT NULL REFERENCES public.banco_horas_solicitacoes(id) ON DELETE RESTRICT,
  unidade_anterior_id uuid REFERENCES public.banco_horas_folgas_unidades(id) ON DELETE RESTRICT,
  unidade_nova_id uuid REFERENCES public.banco_horas_folgas_unidades(id) ON DELETE RESTRICT,
  evento text NOT NULL CHECK (evento IN ('oficial_indicou','oficial_deixou_escalante','escalante_identificou')),
  ator_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  ocorrido_em timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
ALTER TABLE public.banco_horas_folgas_reservas_historico OWNER TO postgres;
ALTER TABLE public.banco_horas_folgas_reservas_historico ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banco_horas_folgas_reservas_historico FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.banco_horas_folgas_reservas_historico TO service_role;
CREATE INDEX banco_horas_folgas_reservas_historico_solicitacao_idx
  ON public.banco_horas_folgas_reservas_historico(solicitacao_id,ocorrido_em,id);

-- Capability is transaction-scoped and consumed by the movement trigger.
-- A caller cannot reproduce the attribution-only exception by setting a GUC.
CREATE TABLE public.banco_horas_folga_atribuicao_capacidade (
  transaction_id xid8 PRIMARY KEY,
  movimentacao_id uuid NOT NULL REFERENCES public.banco_horas_movimentacoes(id) ON DELETE RESTRICT,
  unidade_anterior_id uuid NOT NULL REFERENCES public.banco_horas_folgas_unidades(id) ON DELETE RESTRICT,
  unidade_nova_id uuid NOT NULL REFERENCES public.banco_horas_folgas_unidades(id) ON DELETE RESTRICT,
  ator_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT
);
ALTER TABLE public.banco_horas_folga_atribuicao_capacidade OWNER TO postgres;
ALTER TABLE public.banco_horas_folga_atribuicao_capacidade ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banco_horas_folga_atribuicao_capacidade FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.bloquear_alteracao_historico_reserva_folga_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'BH_FOLGA_RESERVA_HISTORICO_APPEND_ONLY';
END;
$$;
ALTER FUNCTION public.bloquear_alteracao_historico_reserva_folga_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.bloquear_alteracao_historico_reserva_folga_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER banco_horas_folgas_reservas_historico_append_only
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.banco_horas_folgas_reservas_historico
FOR EACH STATEMENT EXECUTE FUNCTION public.bloquear_alteracao_historico_reserva_folga_v1();

CREATE OR REPLACE FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(
  p_actor_id uuid, p_folga_unidade_id uuid, p_horas_solicitadas numeric,
  p_data_servico date, p_turno text, p_turno_descricao text,
  p_justificativa text, p_numero_ocorrencia text
) RETURNS public.banco_horas_solicitacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_unidade public.banco_horas_folgas_unidades;
  v_solicitacao public.banco_horas_solicitacoes;
BEGIN
  IF p_actor_id IS NULL OR p_data_servico IS NULL OR p_horas_solicitadas IS NULL OR p_horas_solicitadas<=0
     OR p_turno NOT IN ('A','B','OUTRO') OR length(pg_catalog.btrim(coalesce(p_justificativa,'')))=0
     OR (p_turno='OUTRO' AND length(pg_catalog.btrim(coalesce(p_turno_descricao,'')))=0) THEN
    RAISE EXCEPTION 'DADOS_DISPENSA_INVALIDOS';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_actor_id::text));
  IF p_folga_unidade_id IS NULL THEN
    SELECT * INTO v_unidade FROM public.banco_horas_folgas_unidades
    WHERE policial_id=p_actor_id AND situacao='disponivel'
    ORDER BY legado DESC,data_concessao NULLS FIRST,unidade_numero,id
    FOR UPDATE SKIP LOCKED LIMIT 1;
  ELSE
    SELECT * INTO v_unidade FROM public.banco_horas_folgas_unidades
    WHERE id=p_folga_unidade_id AND policial_id=p_actor_id AND situacao='disponivel' FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
  INSERT INTO public.banco_horas_solicitacoes
    (policial_id,tipo,origem_dispensa,horas_solicitadas,quantidade_folgas,data_fato_beneficio,
     data_servico,turno,turno_descricao,numero_ocorrencia,justificativa,status)
  VALUES (p_actor_id,'dispensa','folga',p_horas_solicitadas,0,NULL,p_data_servico,p_turno,
    CASE WHEN p_turno='OUTRO' THEN pg_catalog.btrim(p_turno_descricao) ELSE NULL END,
    nullif(pg_catalog.btrim(p_numero_ocorrencia),''),pg_catalog.btrim(p_justificativa),'pendente')
  RETURNING * INTO v_solicitacao;
  INSERT INTO public.banco_horas_folgas_reservas(folga_unidade_id,solicitacao_id,situacao,solicitada_por)
  VALUES (v_unidade.id,v_solicitacao.id,'reservada',p_actor_id);
  UPDATE public.banco_horas_folgas_unidades SET situacao='reservada',situacao_em=pg_catalog.clock_timestamp(),
    situacao_por=p_actor_id,motivo_situacao='Reservada para solicitação de dispensa; origem ainda não indicada pelo Oficial'
  WHERE id=v_unidade.id AND situacao='disponivel';
  IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
  RETURN v_solicitacao;
END;
$$;
ALTER FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(uuid,uuid,numeric,date,text,text,text,text) OWNER TO postgres;

CREATE FUNCTION public.indicar_folga_dispensa_banco_horas_v1(
  p_solicitacao_id uuid,p_folga_unidade_id uuid,p_ator_id uuid
) RETURNS public.banco_horas_folgas_reservas
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_solicitacao public.banco_horas_solicitacoes;
  v_reserva public.banco_horas_folgas_reservas;
  v_alvo public.banco_horas_folgas_unidades;
  v_unidade_anterior_id uuid;
  v_role text;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
BEGIN
  IF p_solicitacao_id IS NULL OR p_ator_id IS NULL THEN RAISE EXCEPTION 'DADOS_FOLGA_INDICACAO_INVALIDOS'; END IF;
  SELECT pg_catalog.lower(pg_catalog.btrim(coalesce(role,''))) INTO v_role FROM public.policiais WHERE id=p_ator_id;
  IF NOT FOUND OR v_role NOT IN ('master','p1','oficial') THEN RAISE EXCEPTION 'ATOR_NAO_AUTORIZADO'; END IF;
  SELECT * INTO v_solicitacao FROM public.banco_horas_solicitacoes WHERE id=p_solicitacao_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SOLICITACAO_NAO_ENCONTRADA'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_solicitacao.policial_id::text));
  IF v_solicitacao.tipo<>'dispensa' OR v_solicitacao.origem_dispensa<>'folga' OR v_solicitacao.status<>'pendente' THEN
    RAISE EXCEPTION 'SOLICITACAO_NAO_PENDENTE';
  END IF;
  SELECT * INTO v_reserva FROM public.banco_horas_folgas_reservas
    WHERE solicitacao_id=p_solicitacao_id AND situacao='reservada' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_RESERVA_AUSENTE'; END IF;
  v_unidade_anterior_id := v_reserva.folga_unidade_id;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_ator_id::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',v_role,true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','rpc_indicar_folga_dispensa',true);
  IF p_folga_unidade_id IS NOT NULL THEN
    SELECT * INTO v_alvo FROM public.banco_horas_folgas_unidades
      WHERE id=p_folga_unidade_id AND policial_id=v_solicitacao.policial_id FOR UPDATE;
    IF NOT FOUND OR (v_alvo.id<>v_reserva.folga_unidade_id AND v_alvo.situacao<>'disponivel') THEN
      RAISE EXCEPTION 'FOLGA_INDISPONIVEL';
    END IF;
    IF v_alvo.id<>v_reserva.folga_unidade_id THEN
      UPDATE public.banco_horas_folgas_unidades SET situacao='disponivel',situacao_em=pg_catalog.clock_timestamp(),
        situacao_por=p_ator_id,motivo_situacao='Reserva provisória substituída por indicação do Oficial'
      WHERE id=v_reserva.folga_unidade_id AND situacao='reservada';
      IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_RESERVA_AUSENTE'; END IF;
      UPDATE public.banco_horas_folgas_unidades SET situacao='reservada',situacao_em=pg_catalog.clock_timestamp(),
        situacao_por=p_ator_id,motivo_situacao='Indicada pelo Oficial para dispensa pendente'
      WHERE id=v_alvo.id AND situacao='disponivel';
      IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
      UPDATE public.banco_horas_folgas_reservas SET folga_unidade_id=v_alvo.id
      WHERE id=v_reserva.id AND situacao='reservada';
    END IF;
    UPDATE public.banco_horas_folgas_reservas SET indicada_por=p_ator_id,indicada_em=pg_catalog.clock_timestamp()
    WHERE id=v_reserva.id AND situacao='reservada' RETURNING * INTO v_reserva;
    INSERT INTO public.banco_horas_folgas_reservas_historico
      (reserva_id,solicitacao_id,unidade_anterior_id,unidade_nova_id,evento,ator_id)
    VALUES (v_reserva.id,p_solicitacao_id,v_unidade_anterior_id,v_alvo.id,'oficial_indicou',p_ator_id);
  ELSE
    UPDATE public.banco_horas_folgas_reservas SET indicada_por=NULL,indicada_em=NULL
    WHERE id=v_reserva.id AND situacao='reservada' RETURNING * INTO v_reserva;
    INSERT INTO public.banco_horas_folgas_reservas_historico
      (reserva_id,solicitacao_id,unidade_anterior_id,unidade_nova_id,evento,ator_id)
    VALUES (v_reserva.id,p_solicitacao_id,v_reserva.folga_unidade_id,v_reserva.folga_unidade_id,'oficial_deixou_escalante',p_ator_id);
  END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  RETURN v_reserva;
END;
$$;
ALTER FUNCTION public.indicar_folga_dispensa_banco_horas_v1(uuid,uuid,uuid) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.proteger_integridade_folga_movimentacao_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_policial_id uuid;
  v_capability_consumida boolean := false;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.tipo='utilizacao_folga' AND NEW.folga_unidade_id IS NULL THEN RAISE EXCEPTION 'FOLGA_UNIDADE_OBRIGATORIA'; END IF;
    IF NEW.tipo='utilizacao_folga' AND coalesce(current_setting('log2cia.bh_origin',true),'') NOT IN ('rpc_utilizacao_folga_v2','supabase_rpc_analisar_solicitacao') THEN
      RAISE EXCEPTION 'FOLGA_UTILIZACAO_FORA_DA_RPC_AUTORIZADA';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(NEW.policial_id::text));
    RETURN NEW;
  END IF;
  IF OLD.tipo='utilizacao_folga' OR (TG_OP='UPDATE' AND NEW.tipo='utilizacao_folga') THEN
    IF TG_OP='UPDATE' AND OLD.tipo='utilizacao_folga' AND NEW.tipo='utilizacao_folga'
       AND NEW.folga_unidade_id IS NOT NULL
       AND coalesce(current_setting('log2cia.bh_origin',true),'')='rpc_identificar_folga_dispensa_escala'
       AND (pg_catalog.to_jsonb(NEW)-'folga_unidade_id')=(pg_catalog.to_jsonb(OLD)-'folga_unidade_id') THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(NEW.policial_id::text));
      DELETE FROM public.banco_horas_folga_atribuicao_capacidade
      WHERE transaction_id=pg_catalog.pg_current_xact_id()
        AND movimentacao_id=OLD.id
        AND unidade_anterior_id=OLD.folga_unidade_id
        AND unidade_nova_id=NEW.folga_unidade_id
        AND ator_id=nullif(current_setting('log2cia.bh_actor_id',true),'')::uuid
      RETURNING true INTO v_capability_consumida;
      IF v_capability_consumida THEN RETURN NEW; END IF;
    END IF;
    RAISE EXCEPTION 'UTILIZACAO_FOLGA_CONTABIL_IMUTAVEL';
  END IF;
  FOR v_policial_id IN
    SELECT DISTINCT ids.policial_id FROM (VALUES (OLD.policial_id),(CASE WHEN TG_OP='UPDATE' THEN NEW.policial_id ELSE OLD.policial_id END)) ids(policial_id)
    ORDER BY ids.policial_id
  LOOP PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_policial_id::text)); END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.proteger_integridade_folga_movimentacao_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.proteger_integridade_folga_movimentacao_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.aplicar_dispensa_folga_escala_banco_horas_v1(
  p_solicitacao_id uuid,p_folga_unidade_id uuid,p_ator_id uuid
) RETURNS public.banco_horas_solicitacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_req public.banco_horas_solicitacoes;
  v_res public.banco_horas_folgas_reservas;
  v_atual public.banco_horas_folgas_unidades;
  v_alvo public.banco_horas_folgas_unidades;
  v_mov public.banco_horas_movimentacoes;
  v_role text;
  v_prev_actor text := current_setting('log2cia.bh_actor_id',true);
  v_prev_role text := current_setting('log2cia.bh_actor_role',true);
  v_prev_origin text := current_setting('log2cia.bh_origin',true);
  v_prev_justification text := current_setting('log2cia.bh_justification',true);
BEGIN
  IF p_solicitacao_id IS NULL OR p_ator_id IS NULL THEN RAISE EXCEPTION 'DADOS_APLICACAO_INVALIDOS'; END IF;
  SELECT pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))) INTO v_role FROM public.policiais p WHERE p.id=p_ator_id;
  IF NOT FOUND OR v_role NOT IN ('master','p1','p1_escalante_servico_ordinario') THEN RAISE EXCEPTION 'ATOR_NAO_AUTORIZADO'; END IF;
  SELECT * INTO v_req FROM public.banco_horas_solicitacoes WHERE id=p_solicitacao_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SOLICITACAO_NAO_ENCONTRADA'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_req.policial_id::text));
  IF v_req.tipo<>'dispensa' OR v_req.origem_dispensa<>'folga' OR v_req.status<>'deferida'
     OR v_req.aplicacao_escala_status<>'PENDENTE_NA_ESCALA' THEN RAISE EXCEPTION 'DISPENSA_NAO_PENDENTE_NA_ESCALA'; END IF;
  SELECT * INTO v_res FROM public.banco_horas_folgas_reservas
    WHERE solicitacao_id=p_solicitacao_id AND situacao='consumida' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_RESERVA_AUSENTE'; END IF;
  SELECT * INTO v_atual FROM public.banco_horas_folgas_unidades
    WHERE id=v_res.folga_unidade_id AND policial_id=v_req.policial_id AND situacao='utilizada' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_UNIDADE_INCONSISTENTE'; END IF;
  SELECT * INTO v_mov FROM public.banco_horas_movimentacoes
    WHERE solicitacao_id=p_solicitacao_id AND tipo='utilizacao_folga' AND quantidade_folgas=1
      AND folga_unidade_id=v_atual.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_MOVIMENTACAO_AUSENTE'; END IF;

  IF v_res.indicada_por IS NOT NULL THEN
    IF p_folga_unidade_id IS NOT NULL AND p_folga_unidade_id<>v_res.folga_unidade_id THEN
      RAISE EXCEPTION 'FOLGA_JA_INDICADA_PELO_OFICIAL';
    END IF;
  ELSE
    IF p_folga_unidade_id IS NULL THEN RAISE EXCEPTION 'FOLGA_ESCALANTE_OBRIGATORIA'; END IF;
    SELECT * INTO v_alvo FROM public.banco_horas_folgas_unidades
      WHERE id=p_folga_unidade_id AND policial_id=v_req.policial_id FOR UPDATE;
    IF NOT FOUND OR (v_alvo.id<>v_atual.id AND v_alvo.situacao<>'disponivel') THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
    PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_ator_id::text,true);
    PERFORM pg_catalog.set_config('log2cia.bh_actor_role',v_role,true);
    PERFORM pg_catalog.set_config('log2cia.bh_origin','rpc_identificar_folga_dispensa_escala',true);
    PERFORM pg_catalog.set_config('log2cia.bh_justification','Identificação da folga no registro de aplicação à escala; sem novo lançamento contábil',true);
    IF v_alvo.id<>v_atual.id THEN
      UPDATE public.banco_horas_folgas_unidades SET situacao='disponivel',situacao_em=pg_catalog.clock_timestamp(),
        situacao_por=p_ator_id,motivo_situacao='Unidade provisória substituída pela identificação do escalante'
      WHERE id=v_atual.id AND situacao='utilizada';
      IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_UNIDADE_INCONSISTENTE'; END IF;
      UPDATE public.banco_horas_folgas_unidades SET situacao='utilizada',situacao_em=pg_catalog.clock_timestamp(),
        situacao_por=p_ator_id,motivo_situacao='Unidade identificada pelo escalante na aplicação da dispensa'
      WHERE id=v_alvo.id AND situacao='disponivel';
      IF NOT FOUND THEN RAISE EXCEPTION 'FOLGA_INDISPONIVEL'; END IF;
      INSERT INTO public.banco_horas_folga_atribuicao_capacidade
        (transaction_id,movimentacao_id,unidade_anterior_id,unidade_nova_id,ator_id)
      VALUES (pg_catalog.pg_current_xact_id(),v_mov.id,v_mov.folga_unidade_id,v_alvo.id,p_ator_id);
      UPDATE public.banco_horas_movimentacoes SET folga_unidade_id=v_alvo.id WHERE id=v_mov.id;
      UPDATE public.banco_horas_folgas_reservas SET folga_unidade_id=v_alvo.id,
        identificada_por=p_ator_id,identificada_em=pg_catalog.clock_timestamp() WHERE id=v_res.id;
    ELSE
      UPDATE public.banco_horas_folgas_reservas SET identificada_por=p_ator_id,
        identificada_em=pg_catalog.clock_timestamp() WHERE id=v_res.id;
    END IF;
    INSERT INTO public.banco_horas_folgas_reservas_historico
      (reserva_id,solicitacao_id,unidade_anterior_id,unidade_nova_id,evento,ator_id)
    VALUES (v_res.id,p_solicitacao_id,v_atual.id,v_alvo.id,'escalante_identificou',p_ator_id);
  END IF;

  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_ator_id::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',v_role,true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin','rpc_aplicar_dispensa_escala',true);
  UPDATE public.banco_horas_solicitacoes SET aplicacao_escala_status='APLICADA_NA_ESCALA',
    aplicacao_escala_por=p_ator_id,aplicacao_escala_em=pg_catalog.clock_timestamp()
  WHERE id=p_solicitacao_id AND aplicacao_escala_status='PENDENTE_NA_ESCALA' RETURNING * INTO v_req;
  IF NOT FOUND THEN RAISE EXCEPTION 'DISPENSA_JA_APLICADA'; END IF;
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',coalesce(v_prev_actor,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',coalesce(v_prev_role,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_origin',coalesce(v_prev_origin,''),true);
  PERFORM pg_catalog.set_config('log2cia.bh_justification',coalesce(v_prev_justification,''),true);
  RETURN v_req;
END;
$$;
ALTER FUNCTION public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.indicar_folga_dispensa_banco_horas_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.indicar_folga_dispensa_banco_horas_v1(uuid,uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid) TO service_role;

DO $postcheck$
BEGIN
  IF NOT pg_catalog.has_function_privilege('service_role','public.indicar_folga_dispensa_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.indicar_folga_dispensa_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.indicar_folga_dispensa_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.aplicar_dispensa_folga_escala_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'BH_FOLGA_FLEX_ABORT|post_acl_mismatch';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public'
      AND p.proname IN ('indicar_folga_dispensa_banco_horas_v1','aplicar_dispensa_folga_escala_banco_horas_v1')
      AND (NOT p.prosecdef OR pg_catalog.pg_get_userbyid(p.proowner)<>'postgres'
        OR NOT (p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']))
  ) THEN RAISE EXCEPTION 'BH_FOLGA_FLEX_ABORT|post_function_security_mismatch'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid='public.banco_horas_folga_atribuicao_capacidade'::regclass)
     OR pg_catalog.pg_get_userbyid((SELECT relowner FROM pg_catalog.pg_class WHERE oid='public.banco_horas_folga_atribuicao_capacidade'::regclass))<>'postgres'
     OR pg_catalog.has_table_privilege('service_role','public.banco_horas_folga_atribuicao_capacidade','SELECT,INSERT,UPDATE,DELETE')
     OR pg_catalog.has_table_privilege('anon','public.banco_horas_folga_atribuicao_capacidade','SELECT,INSERT,UPDATE,DELETE')
     OR pg_catalog.has_table_privilege('authenticated','public.banco_horas_folga_atribuicao_capacidade','SELECT,INSERT,UPDATE,DELETE')
     OR pg_catalog.has_function_privilege('anon','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'BH_FOLGA_FLEX_ABORT|capability_or_v2_acl_mismatch';
  END IF;
END;
$postcheck$;
COMMIT;
