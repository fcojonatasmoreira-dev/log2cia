-- Corrige a validação trigger preservada pela adoção de anexos do PR #28.
-- Libera comprovantes somente para solicitação pendente de inclusão ou folga.
-- Não altera solicitações, anexos, Storage, ACLs, RLS ou saldo.
BEGIN;

DO $precheck$
DECLARE
  v_function oid := pg_catalog.to_regprocedure('public.banco_horas_validar_anexo_pendente_v1()');
  v_definition text;
BEGIN
  IF current_setting('server_version_num')::int <> 170006
     OR v_function IS NULL
     OR to_regclass('public.banco_horas_solicitacoes') IS NULL
     OR to_regclass('public.banco_horas_solicitacao_anexos') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger
       WHERE tgrelid='public.banco_horas_solicitacao_anexos'::regclass
         AND tgname='banco_horas_anexo_pendente_v1'
         AND tgenabled='O' AND tgfoid=v_function AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'BH_ANEXO_FOLGA_HOTFIX|precondition_schema_or_trigger_mismatch';
  END IF;

  IF (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid=v_function)
     OR pg_catalog.pg_get_userbyid((SELECT proowner FROM pg_catalog.pg_proc WHERE oid=v_function)) <> 'postgres'
     OR NOT (SELECT proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
             FROM pg_catalog.pg_proc WHERE oid=v_function)
     OR NOT pg_catalog.has_function_privilege('service_role',v_function,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_function,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_function,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_ANEXO_FOLGA_HOTFIX|precondition_function_security_or_acl_mismatch';
  END IF;

  v_definition := lower(pg_catalog.pg_get_functiondef(v_function));
  IF position('v_tipo is distinct from ''inclusao_horas''' IN v_definition)=0
     AND position('v_tipo not in (''inclusao_horas'', ''folga'')' IN v_definition)=0 THEN
    RAISE EXCEPTION 'BH_ANEXO_FOLGA_HOTFIX|precondition_unrecognized_function_definition';
  END IF;
END
$precheck$;

CREATE OR REPLACE FUNCTION public.banco_horas_validar_anexo_pendente_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_tipo text;
  v_status text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.upload_token_expira_em := greatest(OLD.upload_token_expira_em, NEW.upload_token_expira_em);
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.solicitacao_id IS NOT DISTINCT FROM OLD.solicitacao_id
     AND NOT (
       (NEW.estado IN ('PENDENTE_UPLOAD', 'DISPONIVEL') AND OLD.estado IS DISTINCT FROM NEW.estado)
       OR (NEW.estado = 'PENDENTE_UPLOAD' AND OLD.estado = 'PENDENTE_UPLOAD'
           AND NEW.upload_token_expira_em IS DISTINCT FROM OLD.upload_token_expira_em)
     ) THEN
    RETURN NEW;
  END IF;

  SELECT s.tipo::text, s.status::text
    INTO v_tipo, v_status
    FROM public.banco_horas_solicitacoes s
   WHERE s.id = NEW.solicitacao_id
   FOR UPDATE;

  IF NOT FOUND
     OR v_tipo NOT IN ('inclusao_horas', 'folga')
     OR v_status IS DISTINCT FROM 'pendente' THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'ANEXO_SOLICITACAO_NAO_PENDENTE';
  END IF;

  RETURN NEW;
END;
$function$;

DO $postcheck$
DECLARE
  v_function oid := pg_catalog.to_regprocedure('public.banco_horas_validar_anexo_pendente_v1()');
  v_definition text;
BEGIN
  v_definition := lower(pg_catalog.pg_get_functiondef(v_function));
  IF (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid=v_function)
     OR pg_catalog.pg_get_userbyid((SELECT proowner FROM pg_catalog.pg_proc WHERE oid=v_function)) <> 'postgres'
     OR NOT (SELECT proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
             FROM pg_catalog.pg_proc WHERE oid=v_function)
     OR position('v_tipo not in (''inclusao_horas'', ''folga'')' IN v_definition)=0
     OR NOT pg_catalog.has_function_privilege('service_role',v_function,'EXECUTE')
     OR pg_catalog.has_function_privilege('anon',v_function,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_function,'EXECUTE')
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger
       WHERE tgrelid='public.banco_horas_solicitacao_anexos'::regclass
         AND tgname='banco_horas_anexo_pendente_v1'
         AND tgenabled='O' AND tgfoid=v_function AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'BH_ANEXO_FOLGA_HOTFIX|postcondition_security_or_behavior_mismatch';
  END IF;
END
$postcheck$;

COMMIT;
