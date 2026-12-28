-- NOVA FIXTURE SINTÉTICA RECONSTRUÍDA — NÃO É A MIGRATION HISTÓRICA.
-- Derivada apenas do fixture sintético reconstruído e dos fatos pós-check
-- informados pelo operador. Não representa cópia nem equivalência do SQL
-- aplicado em produção. Uso restrito ao runner PostgreSQL 17.6 descartável.
-- Storage gerenciado, trigger aplicado ou migration histórica.

BEGIN;

DO $guard$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'SYNTHETIC_FIXTURE_REQUIRES_DISPOSABLE_POSTGRES_OWNER';
  END IF;
  IF current_database() <> 'log2cia_bh_admin_rebuild_test' THEN
    RAISE EXCEPTION 'SYNTHETIC_FIXTURE_WRONG_DATABASE';
  END IF;
  IF current_setting('server_version_num')::integer <> 170006 THEN
    RAISE EXCEPTION 'SYNTHETIC_FIXTURE_REQUIRES_POSTGRESQL_17';
  END IF;
  IF pg_catalog.to_regclass('public.policiais') IS NOT NULL
     OR pg_catalog.to_regclass('public.banco_horas_solicitacoes') IS NOT NULL
     OR pg_catalog.to_regclass('public.banco_horas_movimentacoes') IS NOT NULL
     OR pg_catalog.to_regclass('public.banco_horas_solicitacao_anexos') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'SYNTHETIC_FIXTURE_OBJECTS_ALREADY_EXIST';
  END IF;
END;
$guard$;

-- Roles de teste isoladas; não altera anon/authenticated/service_role globais.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE bh_fixture_anon
  NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
CREATE ROLE bh_fixture_authenticated
  NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
-- BYPASSRLS espelha somente o atributo informado para service_role no ambiente
-- de produção. Os grants abaixo permanecem restritos às tabelas deste fixture.
CREATE ROLE bh_fixture_service_role
  NOLOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;

CREATE TABLE public.policiais (
  id uuid PRIMARY KEY,
  nome_guerra text NOT NULL,
  numeral integer,
  matricula text
);

CREATE TABLE public.banco_horas_solicitacoes (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  policial_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  tipo text NOT NULL CHECK (tipo IN ('dispensa', 'inclusao_horas', 'folga')),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'deferida', 'indeferida')),
  horas_solicitadas numeric(8,2),
  quantidade_folgas integer,
  data_fato_beneficio date,
  data_servico date,
  turno text CHECK (turno IS NULL OR turno IN ('A', 'B', 'OUTRO')),
  turno_descricao text,
  numero_ocorrencia text,
  origem_dispensa text,
  justificativa text,
  parecer text,
  analisada_por uuid REFERENCES public.policiais(id) ON DELETE RESTRICT,
  analisada_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.banco_horas_movimentacoes (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  policial_id uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  tipo text NOT NULL,
  horas numeric(8,2),
  quantidade_folgas integer,
  horas_servico numeric(8,2),
  descricao text NOT NULL,
  data_referencia date,
  turno text,
  turno_descricao text,
  solicitacao_id uuid REFERENCES public.banco_horas_solicitacoes(id) ON DELETE RESTRICT,
  registrado_por uuid REFERENCES public.policiais(id) ON DELETE RESTRICT,
  justificativa_ajuste text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE SCHEMA storage;
CREATE TABLE storage.buckets(
  id text primary key, public boolean not null,
  file_size_limit bigint, allowed_mime_types text[]
);
INSERT INTO storage.buckets(id,public,file_size_limit,allowed_mime_types)
VALUES('banco-horas-comprovantes',false,5242880,ARRAY['application/pdf','image/jpeg','image/png']::text[]);
CREATE TABLE storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text not null);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY banco_horas_comprovantes_deny_direct_client ON storage.objects AS RESTRICTIVE
FOR ALL TO anon,authenticated USING(bucket_id<>'banco-horas-comprovantes')
WITH CHECK(bucket_id<>'banco-horas-comprovantes');
CREATE FUNCTION public.conceder_folga_banco_horas_audit_v1(p_actor_id uuid,p_actor_role text,p_payload jsonb)
RETURNS public.banco_horas_movimentacoes LANGUAGE plpgsql AS $$
DECLARE v public.banco_horas_movimentacoes;
BEGIN
  INSERT INTO public.banco_horas_movimentacoes(policial_id,tipo,quantidade_folgas,descricao,registrado_por)
  VALUES((p_payload->>'policial_id')::uuid,'concessao_folga',(p_payload->>'quantidade_folgas')::integer,p_payload->>'descricao',p_actor_id)
  RETURNING * INTO v;
  RETURN v;
END;
$$;

-- RPC sintética mínima para validar o wrapper de idempotência sem recriar a
-- contabilização real de reservas de folga neste harness de anexos.
CREATE FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(
  p_actor_id uuid,p_folga_unidade_id uuid,p_horas_solicitadas numeric,p_data_servico date,
  p_turno text,p_turno_descricao text,p_justificativa text,p_numero_ocorrencia text
) RETURNS public.banco_horas_solicitacoes LANGUAGE plpgsql AS $$
DECLARE v public.banco_horas_solicitacoes;
BEGIN
  INSERT INTO public.banco_horas_solicitacoes(policial_id,tipo,origem_dispensa,horas_solicitadas,data_servico,turno,turno_descricao,justificativa,numero_ocorrencia)
  VALUES(p_actor_id,'dispensa','folga',p_horas_solicitadas,p_data_servico,p_turno,p_turno_descricao,p_justificativa,p_numero_ocorrencia)
  RETURNING * INTO v;
  RETURN v;
END;
$$;

CREATE TABLE public.banco_horas_solicitacao_anexos (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  solicitacao_id uuid NOT NULL UNIQUE
    REFERENCES public.banco_horas_solicitacoes(id) ON DELETE RESTRICT,
  objeto_path text NOT NULL UNIQUE,
  nome_arquivo text NOT NULL CHECK (length(nome_arquivo) BETWEEN 1 AND 255),
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  tamanho_bytes integer NOT NULL CHECK (tamanho_bytes BETWEEN 1 AND 5242880),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  upload_token_expira_em timestamptz,
  estado text NOT NULL DEFAULT 'PENDENTE_UPLOAD'
    CHECK (estado IN ('PENDENTE_UPLOAD', 'DISPONIVEL', 'REJEITADO', 'CANCELADO')),
  criado_por uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX banco_horas_solicitacoes_policial_created_idx
  ON public.banco_horas_solicitacoes (policial_id, created_at DESC);
CREATE INDEX banco_horas_movimentacoes_policial_created_idx
  ON public.banco_horas_movimentacoes (policial_id, created_at DESC);

ALTER TABLE public.banco_horas_solicitacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banco_horas_movimentacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banco_horas_solicitacao_anexos ENABLE ROW LEVEL SECURITY;

CREATE POLICY bh_fixture_deny_direct_solicitacoes
  ON public.banco_horas_solicitacoes AS RESTRICTIVE
  FOR ALL TO bh_fixture_anon, bh_fixture_authenticated
  USING (false) WITH CHECK (false);
CREATE POLICY bh_fixture_deny_direct_movimentacoes
  ON public.banco_horas_movimentacoes AS RESTRICTIVE
  FOR ALL TO bh_fixture_anon, bh_fixture_authenticated
  USING (false) WITH CHECK (false);
CREATE POLICY bh_fixture_deny_direct_anexos
  ON public.banco_horas_solicitacao_anexos AS RESTRICTIVE
  FOR ALL TO bh_fixture_anon, bh_fixture_authenticated
  USING (false) WITH CHECK (false);

REVOKE ALL ON public.policiais,
  public.banco_horas_solicitacoes,
  public.banco_horas_movimentacoes,
  public.banco_horas_solicitacao_anexos
  FROM PUBLIC, bh_fixture_anon, bh_fixture_authenticated, bh_fixture_service_role;
GRANT USAGE ON SCHEMA public TO bh_fixture_service_role;
GRANT SELECT ON public.policiais, public.banco_horas_solicitacoes,
  public.banco_horas_movimentacoes, public.banco_horas_solicitacao_anexos
  TO bh_fixture_service_role;
GRANT INSERT ON public.banco_horas_solicitacoes TO bh_fixture_service_role;
GRANT UPDATE (status, parecer, analisada_por, analisada_em)
  ON public.banco_horas_solicitacoes TO bh_fixture_service_role;
GRANT INSERT ON public.banco_horas_movimentacoes,
  public.banco_horas_solicitacao_anexos TO bh_fixture_service_role;
GRANT UPDATE (estado, upload_token_expira_em, atualizado_em)
  ON public.banco_horas_solicitacao_anexos TO bh_fixture_service_role;
-- O pós-check de publicação também verifica os grants nominais do Supabase.
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT ON public.banco_horas_solicitacao_anexos TO service_role;
GRANT UPDATE (estado, upload_token_expira_em, atualizado_em)
  ON public.banco_horas_solicitacao_anexos TO service_role;

-- A tabela abaixo registra somente a configuração esperada do bucket como
-- dado sintético; não emula storage.buckets, storage.objects nem suas policies.
CREATE TABLE public.bh_fixture_bucket_config (
  id text PRIMARY KEY,
  public boolean NOT NULL CHECK (public = false),
  file_size_limit integer NOT NULL CHECK (file_size_limit = 5242880),
  allowed_mime_types text[] NOT NULL
    CHECK (allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png']::text[])
);
INSERT INTO public.bh_fixture_bucket_config (id, public, file_size_limit, allowed_mime_types)
VALUES ('banco-horas-comprovantes', false, 5242880,
  ARRAY['application/pdf', 'image/jpeg', 'image/png']::text[]);

-- Trigger sintético: bloqueia anexo se a solicitação não for inclusão de horas
-- pendente. O FOR UPDATE usa a mesma linha pai que a RPC v3 atualiza, para que
-- testes em duas sessões possam verificar serialização analysis/upload.
CREATE FUNCTION public.bh_fixture_validar_anexo_pendente()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_tipo text;
  v_status text;
BEGIN
  SELECT s.tipo, s.status
    INTO v_tipo, v_status
    FROM public.banco_horas_solicitacoes AS s
   WHERE s.id = NEW.solicitacao_id
   FOR UPDATE;

  IF NOT FOUND OR v_tipo IS DISTINCT FROM 'inclusao_horas'
     OR v_status IS DISTINCT FROM 'pendente' THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'SYNTHETIC_ATTACHMENT_REQUEST_NOT_PENDING';
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.bh_fixture_validar_anexo_pendente() FROM PUBLIC,
  bh_fixture_anon, bh_fixture_authenticated, bh_fixture_service_role;
GRANT EXECUTE ON FUNCTION public.bh_fixture_validar_anexo_pendente()
  TO bh_fixture_service_role;
CREATE TRIGGER bh_fixture_anexo_pendente
  BEFORE INSERT OR UPDATE ON public.banco_horas_solicitacao_anexos
  FOR EACH ROW EXECUTE FUNCTION public.bh_fixture_validar_anexo_pendente();

-- RPC v3 sintética para concorrência de estado. Não cria movimentações nem
-- calcula saldo; esses efeitos financeiros não são reproduzidos neste fixture.
CREATE FUNCTION public.analisar_solicitacao_banco_horas_v3(
  p_solicitacao_id uuid,
  p_status text,
  p_parecer text,
  p_analisada_por uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_solicitacao public.banco_horas_solicitacoes;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('deferida', 'indeferida') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'SYNTHETIC_INVALID_DECISION';
  END IF;
  IF p_analisada_por IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'SYNTHETIC_ANALYST_REQUIRED';
  END IF;
  IF p_status = 'indeferida' AND pg_catalog.btrim(COALESCE(p_parecer, '')) = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'SYNTHETIC_REJECTION_REASON_REQUIRED';
  END IF;

  SELECT s.* INTO v_solicitacao
    FROM public.banco_horas_solicitacoes AS s
   WHERE s.id = p_solicitacao_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'SYNTHETIC_REQUEST_NOT_FOUND';
  END IF;
  IF v_solicitacao.status <> 'pendente' THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'SYNTHETIC_REQUEST_NOT_PENDING';
  END IF;

  UPDATE public.banco_horas_solicitacoes
     SET status = p_status,
         parecer = NULLIF(pg_catalog.btrim(p_parecer), ''),
         analisada_por = p_analisada_por,
         analisada_em = pg_catalog.clock_timestamp()
   WHERE id = p_solicitacao_id
   RETURNING * INTO v_solicitacao;

  RETURN pg_catalog.to_jsonb(v_solicitacao);
END;
$function$;
REVOKE ALL ON FUNCTION public.analisar_solicitacao_banco_horas_v3(uuid, text, text, uuid)
  FROM PUBLIC, bh_fixture_anon, bh_fixture_authenticated, bh_fixture_service_role;
GRANT EXECUTE ON FUNCTION public.analisar_solicitacao_banco_horas_v3(uuid, text, text, uuid)
  TO bh_fixture_service_role;

-- Identidades e linhas fictícias, sem arquivos ou conteúdo médico.
INSERT INTO public.policiais (id, nome_guerra, numeral, matricula) VALUES
  ('10000000-0000-4000-8000-000000000001', 'Fixture Solicitante', 9001, 'TESTE-9001'),
  ('10000000-0000-4000-8000-000000000002', 'Fixture Analista', 9002, 'TESTE-9002');

INSERT INTO public.banco_horas_solicitacoes (
  id, policial_id, tipo, status, horas_solicitadas, data_servico, turno,
  justificativa, created_at
) VALUES (
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  'inclusao_horas', 'pendente', 2.00, DATE '2026-01-15', 'A',
  'Fixture sintética para teste de anexo.', TIMESTAMPTZ '2026-01-10 12:00:00+00'
);

INSERT INTO public.banco_horas_movimentacoes (
  id, policial_id, tipo, horas, descricao, solicitacao_id, registrado_por, created_at
) VALUES (
  '30000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  'credito', 1.00, 'Movimentação sintética de fixture.',
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002', TIMESTAMPTZ '2026-01-10 12:05:00+00'
);

INSERT INTO public.banco_horas_solicitacao_anexos (
  id, solicitacao_id, objeto_path, nome_arquivo, mime_type, tamanho_bytes,
  sha256, estado, criado_por
) VALUES (
  '40000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  'fixture/20000000-0000-4000-8000-000000000001/fixture.pdf',
  'fixture.pdf', 'application/pdf', 8,
  repeat('a', 64), 'PENDENTE_UPLOAD',
  '10000000-0000-4000-8000-000000000001'
);

COMMIT;
