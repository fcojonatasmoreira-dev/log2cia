\set ON_ERROR_STOP on

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
ALTER ROLE service_role BYPASSRLS;
GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;

CREATE TABLE public.policiais (id uuid PRIMARY KEY, role text NOT NULL);
INSERT INTO public.policiais VALUES
 ('10000000-0000-4000-8000-000000000001','oficial'),
 ('10000000-0000-4000-8000-000000000002','p1'),
 ('10000000-0000-4000-8000-000000000003','policial');

CREATE TABLE public.banco_horas_solicitacoes (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  policial_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  tipo text NOT NULL CHECK (tipo IN ('inclusao_horas','dispensa','folga')),
  horas_solicitadas numeric(7,2) NOT NULL DEFAULT 0,
  data_servico date,
  turno text CHECK (turno IS NULL OR turno IN ('A','B','OUTRO')),
  numero_ocorrencia text,
  justificativa text NOT NULL CHECK (length(pg_catalog.btrim(justificativa))>0),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','deferida','indeferida')),
  analisada_por uuid REFERENCES public.policiais(id) ON DELETE RESTRICT,
  analisada_em timestamptz,
  parecer text,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  quantidade_folgas integer NOT NULL DEFAULT 0,
  origem_dispensa text,
  turno_descricao text,
  data_fato_beneficio date,
  CONSTRAINT banco_horas_analise_consistente CHECK (
    status='pendente' AND analisada_por IS NULL AND analisada_em IS NULL
    OR status IN ('deferida','indeferida') AND analisada_por IS NOT NULL AND analisada_em IS NOT NULL
  ),
  CONSTRAINT banco_horas_solicitacao_folga_data_fato_check CHECK (
    tipo='folga' AND data_fato_beneficio IS NOT NULL OR tipo<>'folga' AND data_fato_beneficio IS NULL
  ),
  CONSTRAINT banco_horas_solicitacao_folga_qtd_check CHECK (
    tipo='folga' AND quantidade_folgas>0 AND data_servico IS NULL AND turno IS NULL
    OR tipo<>'folga' AND quantidade_folgas=0 AND data_servico IS NOT NULL AND turno IS NOT NULL
  ),
  CONSTRAINT banco_horas_solicitacao_origem_dispensa_check CHECK (
    tipo='dispensa' AND origem_dispensa IN ('banco_horas','folga') OR tipo<>'dispensa' AND origem_dispensa IS NULL
  ),
  CONSTRAINT banco_horas_solicitacoes_horas_check CHECK (
    tipo IN ('inclusao_horas','dispensa') AND horas_solicitadas>0 OR tipo='folga' AND horas_solicitadas=0
  )
);
ALTER TABLE public.banco_horas_solicitacoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banco_horas_solicitacoes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,UPDATE ON public.banco_horas_solicitacoes TO service_role;

CREATE TABLE public.banco_horas_movimentacoes (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  policial_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  tipo text NOT NULL CHECK (tipo IN ('credito','debito','ajuste_zeragem','concessao_folga','utilizacao_folga')),
  horas numeric(7,2) NOT NULL,
  descricao text NOT NULL CHECK (length(pg_catalog.btrim(descricao))>0),
  data_referencia date,
  turno text CHECK (turno IS NULL OR turno IN ('A','B','OUTRO')),
  solicitacao_id uuid UNIQUE REFERENCES public.banco_horas_solicitacoes(id) ON DELETE RESTRICT,
  registrado_por uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  justificativa_ajuste text,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  quantidade_folgas integer NOT NULL DEFAULT 0 CHECK (quantidade_folgas>=0),
  horas_servico numeric(7,2),
  turno_descricao text,
  CONSTRAINT banco_horas_movimentacao_horas_servico_check CHECK (horas_servico IS NULL OR horas_servico>0),
  CONSTRAINT banco_horas_movimentacao_valor_valido CHECK (
    tipo IN ('credito','debito') AND horas>0 AND quantidade_folgas=0
    OR tipo='ajuste_zeragem' AND horas<>0 AND quantidade_folgas=0 AND length(pg_catalog.btrim(coalesce(justificativa_ajuste,'')))>0
    OR tipo='concessao_folga' AND horas=0 AND quantidade_folgas>0
    OR tipo='utilizacao_folga' AND horas=0 AND quantidade_folgas=1 AND horas_servico>0
  ),
  CONSTRAINT banco_horas_movimentacao_turno_descricao_check CHECK (
    turno='OUTRO' AND length(pg_catalog.btrim(coalesce(turno_descricao,'')))>0
    OR turno<>'OUTRO' AND turno_descricao IS NULL OR turno IS NULL
  )
);
ALTER TABLE public.banco_horas_movimentacoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.banco_horas_movimentacoes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.banco_horas_movimentacoes TO service_role;

CREATE TABLE public.banco_horas_movimentacoes_auditoria (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  movimentacao_id uuid,
  operacao text NOT NULL,
  ator_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
CREATE FUNCTION public.auditar_movimentacao_banco_horas()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  INSERT INTO public.banco_horas_movimentacoes_auditoria (movimentacao_id,operacao,ator_id)
  VALUES (CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END,TG_OP,
    nullif(pg_catalog.current_setting('log2cia.bh_actor_id',true),'')::uuid);
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.auditar_movimentacao_banco_horas() OWNER TO postgres;
CREATE TRIGGER banco_horas_movimentacoes_audit_row AFTER INSERT OR UPDATE OR DELETE
ON public.banco_horas_movimentacoes FOR EACH ROW EXECUTE FUNCTION public.auditar_movimentacao_banco_horas();

CREATE TABLE public.bh_fixture_notifications (id bigint GENERATED ALWAYS AS IDENTITY, request_id uuid, status text);
CREATE FUNCTION public.notificacoes_banco_horas_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  INSERT INTO public.bh_fixture_notifications(request_id,status) VALUES (NEW.id,NEW.status);
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.notificacoes_banco_horas_v1() OWNER TO postgres;
CREATE TRIGGER notificacoes_banco_horas_v1 AFTER INSERT OR UPDATE OF status
ON public.banco_horas_solicitacoes FOR EACH ROW EXECUTE FUNCTION public.notificacoes_banco_horas_v1();

CREATE OR REPLACE FUNCTION public.analisar_solicitacao_banco_horas_v3(p_solicitacao_id uuid, p_status text, p_parecer text, p_analisada_por uuid)
 RETURNS public.banco_horas_solicitacoes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_solicitacao public.banco_horas_solicitacoes;
    v_disponiveis integer;
BEGIN
    IF p_status NOT IN ('deferida', 'indeferida') THEN
        RAISE EXCEPTION 'STATUS_INVALIDO';
    END IF;

    SELECT *
      INTO v_solicitacao
      FROM public.banco_horas_solicitacoes
     WHERE id = p_solicitacao_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SOLICITACAO_NAO_ENCONTRADA';
    END IF;

    IF v_solicitacao.status <> 'pendente' THEN
        RAISE EXCEPTION 'SOLICITACAO_NAO_PENDENTE';
    END IF;

    IF p_status = 'indeferida'
       AND length(trim(coalesce(p_parecer, ''))) = 0 THEN
        RAISE EXCEPTION 'PARECER_OBRIGATORIO';
    END IF;

    -- Verifica a disponibilidade de folgas e evita análises
    -- simultâneas concorrentes para o mesmo policial.
    IF p_status = 'deferida'
       AND v_solicitacao.tipo = 'dispensa'
       AND v_solicitacao.origem_dispensa = 'folga' THEN

        PERFORM pg_advisory_xact_lock(
            hashtext(v_solicitacao.policial_id::text)
        );

        SELECT COALESCE(
            SUM(
                CASE
                    WHEN tipo = 'concessao_folga'
                        THEN quantidade_folgas
                    WHEN tipo = 'utilizacao_folga'
                        THEN -quantidade_folgas
                    ELSE 0
                END
            ), 0
        )::integer
          INTO v_disponiveis
          FROM public.banco_horas_movimentacoes
         WHERE policial_id = v_solicitacao.policial_id;

        IF v_disponiveis <= 0 THEN
            RAISE EXCEPTION 'FOLGA_INDISPONIVEL';
        END IF;
    END IF;

    UPDATE public.banco_horas_solicitacoes
       SET status = p_status,
           analisada_por = p_analisada_por,
           analisada_em = now(),
           parecer = NULLIF(trim(p_parecer), ''),
           updated_at = now()
     WHERE id = p_solicitacao_id;

    IF p_status = 'deferida' THEN

        IF v_solicitacao.tipo = 'inclusao_horas' THEN

            INSERT INTO public.banco_horas_movimentacoes
                (policial_id, tipo, horas, quantidade_folgas, descricao,
                 data_referencia, turno, turno_descricao,
                 solicitacao_id, registrado_por)
            VALUES
                (v_solicitacao.policial_id, 'credito',
                 v_solicitacao.horas_solicitadas, 0,
                 'Crédito de horas — solicitação deferida',
                 v_solicitacao.data_servico, v_solicitacao.turno,
                 v_solicitacao.turno_descricao,
                 v_solicitacao.id, p_analisada_por);

        ELSIF v_solicitacao.tipo = 'dispensa'
          AND v_solicitacao.origem_dispensa = 'banco_horas' THEN

            INSERT INTO public.banco_horas_movimentacoes
                (policial_id, tipo, horas, quantidade_folgas, descricao,
                 data_referencia, turno, turno_descricao,
                 solicitacao_id, registrado_por)
            VALUES
                (v_solicitacao.policial_id, 'debito',
                 v_solicitacao.horas_solicitadas, 0,
                 'Dispensa de serviço — débito no Banco de Horas',
                 v_solicitacao.data_servico, v_solicitacao.turno,
                 v_solicitacao.turno_descricao,
                 v_solicitacao.id, p_analisada_por);

        ELSIF v_solicitacao.tipo = 'dispensa'
          AND v_solicitacao.origem_dispensa = 'folga' THEN

            INSERT INTO public.banco_horas_movimentacoes
                (policial_id, tipo, horas, quantidade_folgas,
                 horas_servico, descricao, data_referencia,
                 turno, turno_descricao, solicitacao_id, registrado_por)
            VALUES
                (v_solicitacao.policial_id, 'utilizacao_folga', 0, 1,
                 v_solicitacao.horas_solicitadas,
                 'Dispensa de serviço — utilização de folga',
                 v_solicitacao.data_servico, v_solicitacao.turno,
                 v_solicitacao.turno_descricao,
                 v_solicitacao.id, p_analisada_por);

        ELSIF v_solicitacao.tipo = 'folga' THEN

            INSERT INTO public.banco_horas_movimentacoes
                (policial_id, tipo, horas, quantidade_folgas,
                 descricao, solicitacao_id, registrado_por)
            VALUES
                (v_solicitacao.policial_id, 'concessao_folga', 0,
                 v_solicitacao.quantidade_folgas,
                 'Concessão de folga de serviço — solicitação deferida',
                 v_solicitacao.id, p_analisada_por);

        END IF;
    END IF;

    SELECT *
      INTO v_solicitacao
      FROM public.banco_horas_solicitacoes
     WHERE id = p_solicitacao_id;

    RETURN v_solicitacao;
END;
$function$;
CREATE OR REPLACE FUNCTION public.registrar_utilizacao_folga_banco_horas_v2(p_policial_id uuid, p_data_referencia date, p_horas_servico numeric, p_turno text, p_turno_descricao text, p_descricao text, p_registrado_por uuid)
 RETURNS public.banco_horas_movimentacoes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_disponiveis integer;
    v_mov public.banco_horas_movimentacoes;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(p_policial_id::text));

    IF p_data_referencia IS NULL THEN
        RAISE EXCEPTION 'DADOS_FOLGA_INVALIDOS';
    END IF;

    IF p_turno IS NOT NULL
       AND p_turno NOT IN ('A', 'B', 'OUTRO') THEN
        RAISE EXCEPTION 'TURNO_INVALIDO';
    END IF;

    IF p_turno = 'OUTRO'
       AND length(trim(coalesce(p_turno_descricao, ''))) = 0 THEN
        RAISE EXCEPTION 'TURNO_DESCRICAO_OBRIGATORIA';
    END IF;

    SELECT COALESCE(
        SUM(
            CASE
                WHEN tipo = 'concessao_folga' THEN quantidade_folgas
                WHEN tipo = 'utilizacao_folga' THEN -quantidade_folgas
                ELSE 0
            END
        ),
        0
    )::integer
    INTO v_disponiveis
    FROM public.banco_horas_movimentacoes
    WHERE policial_id = p_policial_id;

    IF v_disponiveis <= 0 THEN
        RAISE EXCEPTION 'FOLGA_INDISPONIVEL';
    END IF;

    INSERT INTO public.banco_horas_movimentacoes
        (
            policial_id,
            tipo,
            horas,
            quantidade_folgas,
            horas_servico,
            descricao,
            data_referencia,
            turno,
            turno_descricao,
            registrado_por
        )
    VALUES
        (
            p_policial_id,
            'utilizacao_folga',
            0,
            1,
            NULL,
            COALESCE(
                NULLIF(trim(p_descricao), ''),
                'Utilização de folga de serviço'
            ),
            p_data_referencia,
            p_turno,
            CASE
                WHEN p_turno = 'OUTRO'
                THEN trim(p_turno_descricao)
                ELSE NULL
            END,
            p_registrado_por
        )
    RETURNING * INTO v_mov;

    RETURN v_mov;
END;
$function$;
CREATE FUNCTION public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb)
RETURNS public.banco_horas_movimentacoes LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN RETURN NULL; END;
$$;
CREATE FUNCTION public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text)
RETURNS public.banco_horas_movimentacoes LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN RETURN NULL; END;
$$;
CREATE FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN RETURN NULL; END;
$$;
CREATE FUNCTION public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb)
RETURNS public.banco_horas_movimentacoes LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN RETURN NULL; END;
$$;
CREATE FUNCTION public.utilizar_folga_banco_horas_audit_v1(uuid,text,uuid,date,numeric,text,text,text)
RETURNS public.banco_horas_movimentacoes LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN RETURN NULL; END;
$$;
CREATE OR REPLACE FUNCTION public.conceder_folga_banco_horas_audit_v1(
  p_actor_id uuid,p_actor_role text,p_payload jsonb
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_payload jsonb := p_payload || pg_catalog.jsonb_build_object('tipo','concessao_folga','horas',0,'turno',NULL,'turno_descricao',NULL);
BEGIN RETURN public.registrar_movimentacao_banco_horas_audit_v1(p_actor_id,p_actor_role,v_payload); END;
$$;
CREATE OR REPLACE FUNCTION public.utilizar_folga_banco_horas_audit_v1(
  p_actor_id uuid,p_actor_role text,p_policial_id uuid,p_data_referencia date,
  p_horas_servico numeric,p_turno text,p_turno_descricao text,p_descricao text
) RETURNS public.banco_horas_movimentacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_row public.banco_horas_movimentacoes;
BEGIN
  PERFORM pg_catalog.set_config('log2cia.bh_actor_id',p_actor_id::text,true);
  PERFORM pg_catalog.set_config('log2cia.bh_actor_role',p_actor_role,true);
  SELECT * INTO v_row FROM public.registrar_utilizacao_folga_banco_horas_v2(
    p_policial_id,p_data_referencia,p_horas_servico,p_turno,p_turno_descricao,p_descricao,p_actor_id);
  RETURN v_row;
END;
$$;
ALTER FUNCTION public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid) OWNER TO postgres;
ALTER FUNCTION public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid) OWNER TO postgres;
ALTER FUNCTION public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb) OWNER TO postgres;
ALTER FUNCTION public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text) OWNER TO postgres;
ALTER FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text) OWNER TO postgres;
ALTER FUNCTION public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb) OWNER TO postgres;
ALTER FUNCTION public.utilizar_folga_banco_horas_audit_v1(uuid,text,uuid,date,numeric,text,text,text) OWNER TO postgres;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
REVOKE EXECUTE ON FUNCTION public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid) TO anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.registrar_movimentacao_banco_horas_audit_v1(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.editar_movimentacao_banco_horas_audit_v1(uuid,text,uuid,jsonb,text) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.excluir_movimentacao_banco_horas_audit_v1(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.utilizar_folga_banco_horas_audit_v1(uuid,text,uuid,date,numeric,text,text,text) FROM PUBLIC,anon,authenticated;

INSERT INTO public.banco_horas_solicitacoes
  (id,policial_id,tipo,horas_solicitadas,data_servico,turno,justificativa,status,created_at,origem_dispensa,analisada_por,analisada_em,parecer)
VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','dispensa',12,'2026-12-22','A','pendência legada de teste','pendente','2026-12-20 10:00:00+00','folga',NULL,NULL,NULL),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','dispensa',12,'2026-12-21','B','dispensa histórica deferida','deferida','2026-12-19 10:00:00+00','folga','10000000-0000-4000-8000-000000000001','2026-12-19 11:00:00+00','decisão sintética');

INSERT INTO public.banco_horas_movimentacoes
  (id,policial_id,tipo,horas,quantidade_folgas,descricao,solicitacao_id,registrado_por,created_at)
VALUES
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','concessao_folga',0,2,'Apreensão sintética',NULL,'10000000-0000-4000-8000-000000000002','2026-12-01 10:00:00+00'),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','concessao_folga',0,3,'Mandado sintético',NULL,'10000000-0000-4000-8000-000000000002','2026-12-05 10:00:00+00');
INSERT INTO public.banco_horas_movimentacoes
  (id,policial_id,tipo,horas,quantidade_folgas,horas_servico,descricao,solicitacao_id,registrado_por,created_at)
VALUES
 ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','utilizacao_folga',0,1,12,'Utilização histórica sem unidade individual', '20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','2026-12-19 11:00:00+00'),
 ('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000003','utilizacao_folga',0,1,8,'Utilização agregada anterior',NULL,'10000000-0000-4000-8000-000000000001','2026-12-18 11:00:00+00');

CREATE TABLE public.bh_fixture_balance_before AS
SELECT policial_id,
  sum(CASE WHEN tipo='concessao_folga' THEN quantidade_folgas
           WHEN tipo='utilizacao_folga' THEN -quantidade_folgas ELSE 0 END)::integer AS saldo
FROM public.banco_horas_movimentacoes GROUP BY policial_id;
