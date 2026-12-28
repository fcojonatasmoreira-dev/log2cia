-- Garante atomicamente que solicitações com comprovante não sejam elegíveis
-- para análise nem notificadas antes da validação integral do arquivo privado.
BEGIN;
SET LOCAL lock_timeout='3s';
LOCK TABLE public.banco_horas_solicitacoes IN ACCESS EXCLUSIVE MODE;

DO $precheck$
DECLARE
  v_solicitacoes oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_anexos oid := pg_catalog.to_regclass('public.banco_horas_solicitacao_anexos');
  v_notificacoes oid := pg_catalog.to_regclass('public.notificacoes_internas');
BEGIN
  IF current_setting('server_version_num')::integer <> 170006
     OR v_solicitacoes IS NULL OR v_anexos IS NULL OR v_notificacoes IS NULL
     OR pg_catalog.to_regprocedure('public.notificacoes_banco_horas_v1()') IS NULL THEN
    RAISE EXCEPTION 'BH_SUBMISSION_SYNC|precondition_required_schema_missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_solicitacoes
      AND attname IN ('anexo_submissao_pendente','anexo_submissao_sha256') AND NOT attisdropped)
     OR pg_catalog.to_regprocedure('public.confirmar_anexo_solicitacao_banco_horas_v1(uuid,uuid,uuid)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.concluir_solicitacao_sem_anexo_banco_horas_v1(uuid,uuid)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.solicitar_dispensa_folga_banco_horas_protocolo_v2(uuid,numeric,date,text,text,text,text,uuid,text,integer,boolean,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'BH_SUBMISSION_SYNC|partial_or_already_installed';
  END IF;
END
$precheck$;

ALTER TABLE public.banco_horas_solicitacoes
  ADD COLUMN anexo_submissao_pendente boolean,
  ADD COLUMN anexo_submissao_sha256 text;
-- Preserva como bloqueada qualquer solicitação pendente legada sem arquivo
-- DISPONIVEL, inclusive a janela antiga entre INSERT e reserva do anexo.
-- Sem hash conhecido, o proprietário pode retomar com uma nova reserva.
-- NULL permanece fail-closed para inserts de instâncias antigas pós-migration.
UPDATE public.banco_horas_solicitacoes s
   SET anexo_submissao_pendente=(s.status::text='pendente' AND s.tipo::text IN ('inclusao_horas','folga')
       AND a.estado IS DISTINCT FROM 'DISPONIVEL'),
       anexo_submissao_sha256=CASE WHEN s.status::text='pendente' AND s.tipo::text IN ('inclusao_horas','folga')
         AND a.estado IN ('PENDENTE_UPLOAD','REJEITADO') THEN a.sha256 ELSE NULL END
  FROM public.banco_horas_solicitacao_anexos a
 WHERE s.id=a.solicitacao_id AND s.anexo_submissao_pendente IS NULL;
UPDATE public.banco_horas_solicitacoes s
   SET anexo_submissao_pendente=(s.status::text='pendente' AND s.tipo::text IN ('inclusao_horas','folga')),
       anexo_submissao_sha256=NULL
 WHERE s.anexo_submissao_pendente IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.banco_horas_solicitacao_anexos a WHERE a.solicitacao_id=s.id);
ALTER TABLE public.banco_horas_solicitacoes
  ADD CONSTRAINT banco_horas_submissao_anexo_hash_check
  CHECK (anexo_submissao_pendente IS DISTINCT FROM true OR anexo_submissao_sha256 IS NULL
         OR anexo_submissao_sha256 ~ '^[0-9a-f]{64}$');

-- A RPC de concessão administrativa não aceita comprovante. Atualiza o gate
-- explicitamente na mesma transação; a assinatura antiga é fail-closed.
CREATE OR REPLACE FUNCTION public.solicitar_dispensa_folga_banco_horas_idempotente_v1(
  p_actor_id uuid,p_horas_solicitadas numeric,p_data_servico date,p_turno text,
  p_turno_descricao text,p_justificativa text,p_numero_ocorrencia text,
  p_chave_idempotencia uuid,p_hash_idempotencia text
) RETURNS public.banco_horas_solicitacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_existente public.banco_horas_solicitacoes; v_nova public.banco_horas_solicitacoes;
BEGIN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='BH_SUBMISSION_PROTOCOL_REQUIRED';
END;
$$;
ALTER FUNCTION public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text) TO service_role;

CREATE FUNCTION public.solicitar_dispensa_folga_banco_horas_protocolo_v2(
  p_actor_id uuid,p_horas_solicitadas numeric,p_data_servico date,p_turno text,
  p_turno_descricao text,p_justificativa text,p_numero_ocorrencia text,
  p_chave_idempotencia uuid,p_hash_idempotencia text,p_protocolo_submissao integer,
  p_anexo_submissao_pendente boolean,p_anexo_submissao_sha256 text
) RETURNS public.banco_horas_solicitacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_existente public.banco_horas_solicitacoes; v_nova public.banco_horas_solicitacoes;
BEGIN
  IF p_actor_id IS NULL OR p_chave_idempotencia IS NULL OR p_hash_idempotencia IS NULL
     OR p_hash_idempotencia !~ '^[0-9a-f]{64}$' OR p_protocolo_submissao IS DISTINCT FROM 2
     OR p_anexo_submissao_pendente IS DISTINCT FROM false
     OR p_anexo_submissao_sha256 IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='BH_SUBMISSION_PROTOCOL_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('bh-request:'||p_actor_id::text||':'||p_chave_idempotencia::text,0));
  SELECT * INTO v_existente FROM public.banco_horas_solicitacoes
   WHERE policial_id=p_actor_id AND chave_idempotencia=p_chave_idempotencia FOR UPDATE;
  IF FOUND THEN
    IF v_existente.hash_idempotencia IS DISTINCT FROM p_hash_idempotencia THEN
      RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='IDEMPOTENCY_KEY_REUSED';
    END IF;
    RETURN v_existente;
  END IF;
  v_nova:=public.solicitar_dispensa_folga_banco_horas_v1(
    p_actor_id,NULL,p_horas_solicitadas,p_data_servico,p_turno,p_turno_descricao,p_justificativa,p_numero_ocorrencia);
  IF NOT p_anexo_submissao_pendente THEN
    INSERT INTO public.banco_horas_submissao_liberacoes_internas(transacao_id,solicitacao_id,motivo)
    VALUES(pg_catalog.pg_current_xact_id(),v_nova.id,'concluir_sem_anexo');
  END IF;
  UPDATE public.banco_horas_solicitacoes
     SET chave_idempotencia=p_chave_idempotencia,hash_idempotencia=p_hash_idempotencia,
         anexo_submissao_pendente=p_anexo_submissao_pendente,
         anexo_submissao_sha256=p_anexo_submissao_sha256
   WHERE id=v_nova.id RETURNING * INTO v_nova;
  RETURN v_nova;
END;
$$;
ALTER FUNCTION public.solicitar_dispensa_folga_banco_horas_protocolo_v2(uuid,numeric,date,text,text,text,text,uuid,text,integer,boolean,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.solicitar_dispensa_folga_banco_horas_protocolo_v2(uuid,numeric,date,text,text,text,text,uuid,text,integer,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.solicitar_dispensa_folga_banco_horas_protocolo_v2(uuid,numeric,date,text,text,text,text,uuid,text,integer,boolean,text) TO service_role;

CREATE FUNCTION public.banco_horas_bloquear_decisao_submissao_incompleta_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF OLD.status::text IS DISTINCT FROM NEW.status::text
     AND NEW.status::text IN ('deferida','indeferida')
     AND OLD.anexo_submissao_pendente IS DISTINCT FROM false THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='SUBMISSAO_ANEXO_INCOMPLETA';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.banco_horas_bloquear_decisao_submissao_incompleta_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.banco_horas_bloquear_decisao_submissao_incompleta_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER banco_horas_bloquear_decisao_submissao_incompleta_v1
BEFORE UPDATE OF status ON public.banco_horas_solicitacoes
FOR EACH ROW EXECUTE FUNCTION public.banco_horas_bloquear_decisao_submissao_incompleta_v1();

-- Autorizações de liberação existem apenas dentro da transação do RPC.
-- A role da API não pode inserir, consultar ou alterar esta tabela.
CREATE TABLE public.banco_horas_submissao_liberacoes_internas (
  transacao_id xid8 NOT NULL,
  solicitacao_id uuid NOT NULL,
  motivo text NOT NULL CHECK (motivo IN ('confirmar_anexo','concluir_sem_anexo')),
  PRIMARY KEY (transacao_id,solicitacao_id)
);
ALTER TABLE public.banco_horas_submissao_liberacoes_internas OWNER TO postgres;
REVOKE ALL ON TABLE public.banco_horas_submissao_liberacoes_internas FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.banco_horas_guardar_liberacao_submissao_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_autorizada boolean;
BEGIN
  IF OLD.anexo_submissao_pendente IS DISTINCT FROM false AND NEW.anexo_submissao_pendente=false THEN
    DELETE FROM public.banco_horas_submissao_liberacoes_internas
     WHERE transacao_id=pg_catalog.pg_current_xact_id() AND solicitacao_id=OLD.id
     RETURNING true INTO v_autorizada;
    IF v_autorizada IS DISTINCT FROM true THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SUBMISSAO_LIBERACAO_NAO_AUTORIZADA';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.banco_horas_guardar_liberacao_submissao_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.banco_horas_guardar_liberacao_submissao_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER banco_horas_guardar_liberacao_submissao_v1
BEFORE UPDATE OF anexo_submissao_pendente ON public.banco_horas_solicitacoes
FOR EACH ROW EXECUTE FUNCTION public.banco_horas_guardar_liberacao_submissao_v1();

-- Inserts de instâncias antigas sem intenção explícita ficam em preparação.
CREATE FUNCTION public.banco_horas_bloquear_insert_sem_protocolo_v2()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.anexo_submissao_pendente IS NULL THEN
    NEW.anexo_submissao_pendente:=true;
    NEW.anexo_submissao_sha256:=NULL;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.banco_horas_bloquear_insert_sem_protocolo_v2() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.banco_horas_bloquear_insert_sem_protocolo_v2() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER banco_horas_bloquear_insert_sem_protocolo_v2
BEFORE INSERT ON public.banco_horas_solicitacoes
FOR EACH ROW EXECUTE FUNCTION public.banco_horas_bloquear_insert_sem_protocolo_v2();

CREATE FUNCTION public.confirmar_anexo_solicitacao_banco_horas_v1(
  p_actor_id uuid,p_solicitacao_id uuid,p_anexo_id uuid
) RETURNS public.banco_horas_solicitacao_anexos
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_solicitacao public.banco_horas_solicitacoes;
  v_anexo public.banco_horas_solicitacao_anexos;
BEGIN
  IF p_actor_id IS NULL OR p_solicitacao_id IS NULL OR p_anexo_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='ANEXO_IDENTIFICADOR_INVALIDO';
  END IF;
  SELECT * INTO v_solicitacao FROM public.banco_horas_solicitacoes
   WHERE id=p_solicitacao_id FOR UPDATE;
  IF NOT FOUND OR v_solicitacao.policial_id<>p_actor_id THEN
    RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='SOLICITACAO_NAO_ENCONTRADA';
  END IF;
  IF v_solicitacao.status::text<>'pendente'
     OR v_solicitacao.tipo::text NOT IN ('inclusao_horas','folga') THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ANEXO_SOLICITACAO_NAO_PENDENTE';
  END IF;
  SELECT * INTO v_anexo FROM public.banco_horas_solicitacao_anexos
   WHERE id=p_anexo_id AND solicitacao_id=p_solicitacao_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='ANEXO_NAO_ENCONTRADO'; END IF;
  IF v_solicitacao.anexo_submissao_pendente IS DISTINCT FROM false
     AND v_solicitacao.anexo_submissao_sha256 IS NOT NULL
     AND v_solicitacao.anexo_submissao_sha256 IS DISTINCT FROM v_anexo.sha256 THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ANEXO_HASH_DIVERGENTE';
  END IF;
  IF v_anexo.estado='DISPONIVEL' THEN
    IF v_solicitacao.anexo_submissao_pendente IS DISTINCT FROM false THEN
      INSERT INTO public.banco_horas_submissao_liberacoes_internas(transacao_id,solicitacao_id,motivo)
      VALUES(pg_catalog.pg_current_xact_id(),p_solicitacao_id,'confirmar_anexo');
      UPDATE public.banco_horas_solicitacoes SET anexo_submissao_pendente=false
       WHERE id=p_solicitacao_id AND anexo_submissao_pendente IS DISTINCT FROM false;
    END IF;
    RETURN v_anexo;
  END IF;
  IF v_anexo.estado<>'PENDENTE_UPLOAD' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ANEXO_ESTADO_INVALIDO';
  END IF;
  UPDATE public.banco_horas_solicitacao_anexos
     SET estado='DISPONIVEL',atualizado_em=pg_catalog.clock_timestamp()
   WHERE id=p_anexo_id AND estado='PENDENTE_UPLOAD'
   RETURNING * INTO v_anexo;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='ANEXO_ESTADO_CONCORRENTE'; END IF;
  INSERT INTO public.banco_horas_submissao_liberacoes_internas(transacao_id,solicitacao_id,motivo)
  VALUES(pg_catalog.pg_current_xact_id(),p_solicitacao_id,'confirmar_anexo');
  UPDATE public.banco_horas_solicitacoes SET anexo_submissao_pendente=false
   WHERE id=p_solicitacao_id AND anexo_submissao_pendente IS DISTINCT FROM false;
  RETURN v_anexo;
END;
$$;
ALTER FUNCTION public.confirmar_anexo_solicitacao_banco_horas_v1(uuid,uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.confirmar_anexo_solicitacao_banco_horas_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.confirmar_anexo_solicitacao_banco_horas_v1(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.concluir_solicitacao_sem_anexo_banco_horas_v1(
  p_actor_id uuid,p_solicitacao_id uuid
) RETURNS public.banco_horas_solicitacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_solicitacao public.banco_horas_solicitacoes;
  v_anexo public.banco_horas_solicitacao_anexos;
BEGIN
  IF p_actor_id IS NULL OR p_solicitacao_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='ANEXO_IDENTIFICADOR_INVALIDO';
  END IF;
  SELECT * INTO v_solicitacao FROM public.banco_horas_solicitacoes
   WHERE id=p_solicitacao_id FOR UPDATE;
  IF NOT FOUND OR v_solicitacao.policial_id<>p_actor_id THEN
    RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='SOLICITACAO_NAO_ENCONTRADA';
  END IF;
  IF v_solicitacao.status::text<>'pendente' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SUBMISSAO_NAO_PENDENTE';
  END IF;
  SELECT * INTO v_anexo FROM public.banco_horas_solicitacao_anexos
   WHERE solicitacao_id=p_solicitacao_id FOR UPDATE;
  IF FOUND AND v_anexo.estado='DISPONIVEL' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ANEXO_JA_DISPONIVEL';
  END IF;
  -- Resposta perdida após commit: repetir a operação retorna o estado já
  -- concluído, sem gerar uma segunda transição ou notificação.
  IF v_solicitacao.anexo_submissao_pendente IS NOT DISTINCT FROM false THEN
    RETURN v_solicitacao;
  END IF;
  IF FOUND THEN
    IF v_anexo.estado IN ('PENDENTE_UPLOAD','REJEITADO') THEN
      UPDATE public.banco_horas_solicitacao_anexos SET estado='CANCELADO',atualizado_em=pg_catalog.clock_timestamp()
       WHERE id=v_anexo.id AND estado=v_anexo.estado;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='ANEXO_ESTADO_CONCORRENTE'; END IF;
    ELSIF v_anexo.estado<>'CANCELADO' THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ANEXO_ESTADO_INVALIDO';
    END IF;
  END IF;
  INSERT INTO public.banco_horas_submissao_liberacoes_internas(transacao_id,solicitacao_id,motivo)
  VALUES(pg_catalog.pg_current_xact_id(),p_solicitacao_id,'concluir_sem_anexo');
  UPDATE public.banco_horas_solicitacoes SET anexo_submissao_pendente=false
   WHERE id=p_solicitacao_id AND anexo_submissao_pendente IS DISTINCT FROM false
   RETURNING * INTO v_solicitacao;
  RETURN v_solicitacao;
END;
$$;
ALTER FUNCTION public.concluir_solicitacao_sem_anexo_banco_horas_v1(uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.concluir_solicitacao_sem_anexo_banco_horas_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.concluir_solicitacao_sem_anexo_banco_horas_v1(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.notificacoes_banco_horas_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_destinatario uuid; v_tipo text;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.status::text<>'pendente' OR NEW.anexo_submissao_pendente IS DISTINCT FROM false
       OR NEW.tipo::text NOT IN ('inclusao_horas','dispensa') THEN RETURN NEW; END IF;
    FOR v_destinatario IN
      SELECT DISTINCT p.id FROM public.policiais p
       WHERE pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))) IN ('master','p1','oficial')
          OR pg_catalog.to_jsonb(p)->>'is_master'='true'
    LOOP
      INSERT INTO public.notificacoes_internas(destinatario_id,banco_horas_solicitacao_id,tipo)
      VALUES(v_destinatario,NEW.id,'BANCO_HORAS_NOVA')
      ON CONFLICT (destinatario_id,banco_horas_solicitacao_id,tipo)
       WHERE banco_horas_solicitacao_id IS NOT NULL DO NOTHING;
    END LOOP;
    RETURN NEW;
  END IF;
  IF OLD.anexo_submissao_pendente IS DISTINCT FROM false AND NEW.anexo_submissao_pendente=false
     AND NEW.status::text='pendente' AND NEW.tipo::text IN ('inclusao_horas','dispensa') THEN
    FOR v_destinatario IN
      SELECT DISTINCT p.id FROM public.policiais p
       WHERE pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))) IN ('master','p1','oficial')
          OR pg_catalog.to_jsonb(p)->>'is_master'='true'
    LOOP
      INSERT INTO public.notificacoes_internas(destinatario_id,banco_horas_solicitacao_id,tipo)
      VALUES(v_destinatario,NEW.id,'BANCO_HORAS_NOVA')
      ON CONFLICT (destinatario_id,banco_horas_solicitacao_id,tipo)
       WHERE banco_horas_solicitacao_id IS NOT NULL DO NOTHING;
    END LOOP;
    RETURN NEW;
  END IF;
  IF OLD.status::text IS NOT DISTINCT FROM NEW.status::text
     OR NEW.tipo::text NOT IN ('inclusao_horas','dispensa') THEN RETURN NEW; END IF;
  v_tipo:=CASE NEW.status::text WHEN 'deferida' THEN 'BANCO_HORAS_DEFERIDA'
    WHEN 'indeferida' THEN 'BANCO_HORAS_INDEFERIDA' ELSE NULL END;
  IF v_tipo IS NOT NULL THEN
    INSERT INTO public.notificacoes_internas(destinatario_id,banco_horas_solicitacao_id,tipo)
    VALUES(NEW.policial_id,NEW.id,v_tipo)
    ON CONFLICT (destinatario_id,banco_horas_solicitacao_id,tipo)
     WHERE banco_horas_solicitacao_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.notificacoes_banco_horas_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notificacoes_banco_horas_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER notificacoes_banco_horas_v1 ON public.banco_horas_solicitacoes;
CREATE TRIGGER notificacoes_banco_horas_v1
AFTER INSERT OR UPDATE OF status,anexo_submissao_pendente ON public.banco_horas_solicitacoes
FOR EACH ROW EXECUTE FUNCTION public.notificacoes_banco_horas_v1();

DO $postcheck$
BEGIN
  IF (SELECT attnotnull OR atthasdef FROM pg_catalog.pg_attribute
      WHERE attrelid='public.banco_horas_solicitacoes'::regclass AND attname='anexo_submissao_pendente' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.banco_horas_solicitacoes'::regclass
       AND conname='banco_horas_submissao_anexo_hash_check' AND convalidated)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.banco_horas_solicitacoes'::regclass
       AND tgname='banco_horas_bloquear_decisao_submissao_incompleta_v1' AND tgenabled='O' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.banco_horas_solicitacoes'::regclass
       AND tgname='banco_horas_guardar_liberacao_submissao_v1' AND tgenabled='O' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.banco_horas_solicitacoes'::regclass
       AND tgname='banco_horas_bloquear_insert_sem_protocolo_v2' AND tgenabled='O' AND NOT tgisinternal)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.banco_horas_solicitacoes'::regclass
       AND tgname='banco_horas_inicializar_dispensa_sem_anexo_v1' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.banco_horas_solicitacoes'::regclass
       AND tgname='notificacoes_banco_horas_v1' AND tgenabled='O' AND NOT tgisinternal)
     OR NOT pg_catalog.has_function_privilege('service_role','public.confirmar_anexo_solicitacao_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.confirmar_anexo_solicitacao_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.confirmar_anexo_solicitacao_banco_horas_v1(uuid,uuid,uuid)','EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role','public.concluir_solicitacao_sem_anexo_banco_horas_v1(uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.concluir_solicitacao_sem_anexo_banco_horas_v1(uuid,uuid)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.concluir_solicitacao_sem_anexo_banco_horas_v1(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_SYNC|postcondition_failed';
  END IF;
  IF pg_catalog.to_regprocedure('public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text)') IS NULL
     OR position('BH_SUBMISSION_PROTOCOL_REQUIRED' IN pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text)')))=0
     OR NOT pg_catalog.has_function_privilege('service_role','public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text)','EXECUTE')
     OR pg_catalog.to_regprocedure('public.solicitar_dispensa_folga_banco_horas_protocolo_v2(uuid,numeric,date,text,text,text,text,uuid,text,integer,boolean,text)') IS NULL
     OR NOT pg_catalog.has_function_privilege('service_role','public.solicitar_dispensa_folga_banco_horas_protocolo_v2(uuid,numeric,date,text,text,text,text,uuid,text,integer,boolean,text)','EXECUTE')
     OR pg_catalog.has_function_privilege('anon','public.solicitar_dispensa_folga_banco_horas_protocolo_v2(uuid,numeric,date,text,text,text,text,uuid,text,integer,boolean,text)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.solicitar_dispensa_folga_banco_horas_protocolo_v2(uuid,numeric,date,text,text,text,text,uuid,text,integer,boolean,text)','EXECUTE') THEN
    RAISE EXCEPTION 'BH_SUBMISSION_SYNC|dispensa_rpc_acl_mismatch';
  END IF;
END
$postcheck$;
NOTIFY pgrst,'reload schema';
COMMIT;
