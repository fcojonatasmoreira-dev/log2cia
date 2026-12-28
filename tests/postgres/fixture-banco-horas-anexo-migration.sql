DO $fixture_roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='anon') THEN
    EXECUTE 'CREATE ROLE anon NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='authenticated') THEN
    EXECUTE 'CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='service_role') THEN
    EXECUTE 'CREATE ROLE service_role NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated')
      AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)) THEN
    RAISE EXCEPTION 'BH_FIXTURE_ROLE_MISMATCH|client_roles_must_be_nonlogin_nonprivileged';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='service_role'
      AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR NOT rolbypassrls)) THEN
    RAISE EXCEPTION 'BH_FIXTURE_ROLE_MISMATCH|service_role_attributes_invalid';
  END IF;
END
$fixture_roles$;
CREATE SCHEMA storage;
CREATE TABLE public.policiais(id uuid PRIMARY KEY);
CREATE TABLE public.banco_horas_solicitacoes(
  id uuid PRIMARY KEY,
  policial_id uuid NOT NULL REFERENCES public.policiais(id),
  tipo text NOT NULL,
  status text NOT NULL DEFAULT 'pendente',
  turno text CONSTRAINT banco_horas_solicitacoes_turno_check CHECK(turno IS NULL OR turno IN ('A','B','OUTRO','A+B'))
);
ALTER TABLE public.banco_horas_solicitacoes ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.banco_horas_movimentacoes(id uuid PRIMARY KEY,tipo text NOT NULL,turno text CONSTRAINT banco_horas_movimentacoes_turno_check CHECK(turno IS NULL OR turno IN ('A','B','OUTRO','A+B')));
GRANT SELECT,UPDATE(status) ON public.banco_horas_solicitacoes TO service_role;
CREATE FUNCTION public.solicitar_dispensa_folga_banco_horas_v1(uuid,uuid,numeric,date,text,text,text,text)
RETURNS public.banco_horas_solicitacoes LANGUAGE sql AS 'SELECT NULL::public.banco_horas_solicitacoes';
CREATE FUNCTION public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb)
RETURNS public.banco_horas_movimentacoes LANGUAGE sql AS 'SELECT NULL::public.banco_horas_movimentacoes';
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text NOT NULL,public boolean NOT NULL,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid PRIMARY KEY,bucket_id text NOT NULL,name text NOT NULL);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY bh_fixture_existing_storage_policy ON storage.objects FOR SELECT TO authenticated USING (bucket_id <> 'blocked-fixture');
INSERT INTO storage.buckets VALUES('banco-horas-comprovantes','banco-horas-comprovantes',false,5242880,ARRAY['application/pdf','image/jpeg','image/png']::text[]);
INSERT INTO public.policiais VALUES('10000000-0000-4000-8000-000000000001');
INSERT INTO public.banco_horas_solicitacoes VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','inclusao_horas','pendente',NULL),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','dispensa','pendente',NULL),
 ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','folga','pendente',NULL),
 ('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','inclusao_horas','pendente',NULL);

CREATE TABLE public.banco_horas_solicitacao_anexos(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  solicitacao_id uuid NOT NULL UNIQUE REFERENCES public.banco_horas_solicitacoes(id) ON DELETE RESTRICT,
  objeto_path text NOT NULL UNIQUE,
  nome_arquivo text NOT NULL CHECK(length(nome_arquivo) BETWEEN 1 AND 255),
  mime_type text NOT NULL CHECK(mime_type IN ('application/pdf','image/jpeg','image/png')),
  tamanho_bytes integer NOT NULL CHECK(tamanho_bytes BETWEEN 1 AND 5242880),
  sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  upload_token_expira_em timestamptz,
  estado text NOT NULL DEFAULT 'PENDENTE_UPLOAD' CHECK(estado IN ('PENDENTE_UPLOAD','DISPONIVEL','REJEITADO','CANCELADO')),
  criado_por uuid NOT NULL REFERENCES public.policiais(id) ON DELETE RESTRICT,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.banco_horas_solicitacao_anexos ENABLE ROW LEVEL SECURITY;
CREATE POLICY bh_fixture_existing_attachment_policy ON public.banco_horas_solicitacao_anexos AS RESTRICTIVE FOR ALL TO service_role USING(true) WITH CHECK(true);
CREATE POLICY banco_horas_comprovantes_deny_direct_client ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated
  USING(bucket_id <> 'banco-horas-comprovantes') WITH CHECK(bucket_id <> 'banco-horas-comprovantes');
GRANT SELECT,INSERT ON public.banco_horas_solicitacao_anexos TO service_role;
GRANT UPDATE(estado,atualizado_em,upload_token_expira_em) ON public.banco_horas_solicitacao_anexos TO service_role;

CREATE FUNCTION public.banco_horas_validar_anexo_pendente_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_tipo text;
  v_status text;
BEGIN
  -- BH_LEGACY_SENTINEL: a migration de adoção não deve substituir esta função.
  IF TG_OP='UPDATE' THEN
    NEW.upload_token_expira_em:=greatest(OLD.upload_token_expira_em,NEW.upload_token_expira_em);
  END IF;
  IF TG_OP='UPDATE' AND NEW.solicitacao_id IS NOT DISTINCT FROM OLD.solicitacao_id
     AND NOT ((NEW.estado IN ('PENDENTE_UPLOAD','DISPONIVEL') AND OLD.estado IS DISTINCT FROM NEW.estado)
       OR (NEW.estado='PENDENTE_UPLOAD' AND OLD.estado='PENDENTE_UPLOAD'
           AND NEW.upload_token_expira_em IS DISTINCT FROM OLD.upload_token_expira_em)) THEN
    RETURN NEW;
  END IF;
  SELECT s.tipo::text,s.status::text INTO v_tipo,v_status
    FROM public.banco_horas_solicitacoes s WHERE s.id=NEW.solicitacao_id FOR UPDATE;
  IF NOT FOUND OR v_tipo IS DISTINCT FROM 'inclusao_horas' OR v_status IS DISTINCT FROM 'pendente' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ANEXO_SOLICITACAO_NAO_PENDENTE';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.banco_horas_validar_anexo_pendente_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.banco_horas_validar_anexo_pendente_v1() TO service_role;

CREATE TABLE public.bh_fixture_acl_baseline(
  object_name text NOT NULL,
  role_name text NOT NULL,
  scope text NOT NULL,
  privilege_type text NOT NULL,
  granted boolean NOT NULL,
  PRIMARY KEY(object_name,role_name,scope,privilege_type)
);
INSERT INTO public.bh_fixture_acl_baseline
SELECT object_name,role_name,'TABLE',privilege_type,
       has_table_privilege(role_name,object_name,privilege_type)
FROM (VALUES ('public.banco_horas_solicitacao_anexos'),('storage.objects')) objects(object_name)
CROSS JOIN (VALUES ('anon'),('authenticated'),('service_role')) roles(role_name)
CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) privileges(privilege_type);
INSERT INTO public.bh_fixture_acl_baseline
SELECT object_name,role_name,'COLUMN:'||a.attname,privilege_type,
       has_column_privilege(role_name,object_name,a.attname,privilege_type)
FROM (VALUES ('public.banco_horas_solicitacao_anexos'),('storage.objects')) objects(object_name)
CROSS JOIN (VALUES ('anon'),('authenticated'),('service_role')) roles(role_name)
JOIN pg_catalog.pg_class c ON c.oid=to_regclass(objects.object_name)
JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) privileges(privilege_type);
INSERT INTO public.bh_fixture_acl_baseline
SELECT 'public.banco_horas_validar_anexo_pendente_v1()',role_name,'FUNCTION','EXECUTE',
       has_function_privilege(role_name,'public.banco_horas_validar_anexo_pendente_v1()','EXECUTE')
FROM (VALUES ('anon'),('authenticated'),('service_role')) roles(role_name);

INSERT INTO public.banco_horas_solicitacao_anexos VALUES
 ('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001/legacy.pdf','legacy.pdf','application/pdf',128,repeat('a',64),NULL,'DISPONIVEL','10000000-0000-4000-8000-000000000001',now(),now());
INSERT INTO storage.objects VALUES
 ('60000000-0000-4000-8000-000000000001','banco-horas-comprovantes','20000000-0000-4000-8000-000000000001/legacy.pdf');
