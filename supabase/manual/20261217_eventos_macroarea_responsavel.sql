-- Indicação administrativa de macroárea em Eventos.
-- Preserva os campos e registros históricos de equipe. Aplicação manual somente
-- após confirmar o catálogo real das tabelas solicitacoes_eventos e macroareas_operacao.
BEGIN;

DO $preflight$
DECLARE
  v_tipo_macro_id oid;
  v_tipo_macro_nome oid;
  v_tipo_macro_ativa oid;
  v_tipo_evento_id oid;
  v_tipo_evento_equipe oid;
  v_tipo_policiais_id oid;
  v_tipo_coluna_existente oid;
BEGIN
  IF to_regclass('public.solicitacoes_eventos') IS NULL
     OR to_regclass('public.macroareas_operacao') IS NULL
     OR to_regclass('public.policiais') IS NULL THEN
    RAISE EXCEPTION 'Eventos/Áreas: tabelas necessárias ausentes; nenhuma alteração foi aplicada.';
  END IF;

  SELECT atttypid INTO v_tipo_macro_id FROM pg_attribute
   WHERE attrelid = 'public.macroareas_operacao'::regclass AND attname = 'id' AND attnum > 0 AND NOT attisdropped;
  SELECT atttypid INTO v_tipo_macro_nome FROM pg_attribute
   WHERE attrelid = 'public.macroareas_operacao'::regclass AND attname = 'nome' AND attnum > 0 AND NOT attisdropped;
  SELECT atttypid INTO v_tipo_macro_ativa FROM pg_attribute
   WHERE attrelid = 'public.macroareas_operacao'::regclass AND attname = 'ativa' AND attnum > 0 AND NOT attisdropped;
  SELECT atttypid INTO v_tipo_evento_id FROM pg_attribute
   WHERE attrelid = 'public.solicitacoes_eventos'::regclass AND attname = 'id' AND attnum > 0 AND NOT attisdropped;
  SELECT atttypid INTO v_tipo_evento_equipe FROM pg_attribute
   WHERE attrelid = 'public.solicitacoes_eventos'::regclass AND attname = 'equipe_responsavel' AND attnum > 0 AND NOT attisdropped;
  SELECT atttypid INTO v_tipo_policiais_id FROM pg_attribute
   WHERE attrelid = 'public.policiais'::regclass AND attname = 'id' AND attnum > 0 AND NOT attisdropped;

  IF v_tipo_macro_id IS DISTINCT FROM 'uuid'::regtype
     OR v_tipo_macro_nome IS DISTINCT FROM 'text'::regtype
     OR v_tipo_macro_ativa IS DISTINCT FROM 'bool'::regtype
     OR v_tipo_evento_id IS DISTINCT FROM 'uuid'::regtype
     OR v_tipo_evento_equipe IS DISTINCT FROM 'text'::regtype
     OR v_tipo_policiais_id IS DISTINCT FROM 'uuid'::regtype THEN
    RAISE EXCEPTION 'Eventos/Áreas: tipos de colunas incompatíveis; nenhuma alteração foi aplicada.';
  END IF;

  SELECT atttypid INTO v_tipo_coluna_existente FROM pg_attribute
   WHERE attrelid = 'public.solicitacoes_eventos'::regclass AND attname = 'macroarea_responsavel_id' AND attnum > 0 AND NOT attisdropped;
  IF v_tipo_coluna_existente IS NOT NULL AND v_tipo_coluna_existente <> 'uuid'::regtype THEN
    RAISE EXCEPTION 'Eventos/Áreas: macroarea_responsavel_id já existe com tipo incompatível.';
  END IF;

  IF to_regclass('public.solicitacao_evento_areas_historico') IS NOT NULL THEN
    RAISE EXCEPTION 'Eventos/Áreas: tabela de histórico já existe; confira sua estrutura antes de reaplicar esta migration.';
  END IF;
END
$preflight$;

ALTER TABLE public.solicitacoes_eventos
  ADD COLUMN IF NOT EXISTS macroarea_responsavel_id uuid;

DO $fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.solicitacoes_eventos'::regclass
       AND conname = 'solicitacoes_eventos_macroarea_responsavel_id_fkey'
  ) THEN
    ALTER TABLE public.solicitacoes_eventos
      ADD CONSTRAINT solicitacoes_eventos_macroarea_responsavel_id_fkey
      FOREIGN KEY (macroarea_responsavel_id)
      REFERENCES public.macroareas_operacao(id)
      ON DELETE RESTRICT;
  ELSIF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.solicitacoes_eventos'::regclass
       AND conname = 'solicitacoes_eventos_macroarea_responsavel_id_fkey'
       AND contype = 'f'
       AND confrelid = 'public.macroareas_operacao'::regclass
       AND confdeltype = 'r'
       AND convalidated
  ) THEN
    RAISE EXCEPTION 'Eventos/Áreas: FK existente incompatível; nenhuma alteração foi aplicada.';
  END IF;
END
$fk$;

CREATE INDEX IF NOT EXISTS solicitacoes_eventos_macroarea_responsavel_idx
  ON public.solicitacoes_eventos (macroarea_responsavel_id)
  WHERE macroarea_responsavel_id IS NOT NULL;

CREATE TABLE public.solicitacao_evento_areas_historico (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evento_id uuid NOT NULL REFERENCES public.solicitacoes_eventos(id) ON DELETE CASCADE,
  macroarea_id uuid NOT NULL REFERENCES public.macroareas_operacao(id) ON DELETE RESTRICT,
  macroarea_nome text NOT NULL CHECK (length(btrim(macroarea_nome)) > 0),
  registrado_por uuid NOT NULL REFERENCES public.policiais(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX solicitacao_evento_areas_historico_evento_idx
  ON public.solicitacao_evento_areas_historico (evento_id, created_at, id);

ALTER TABLE public.solicitacao_evento_areas_historico ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.solicitacao_evento_areas_historico FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.solicitacao_evento_areas_historico TO service_role;

CREATE POLICY solicitacao_evento_areas_historico_backend_read
  ON public.solicitacao_evento_areas_historico
  FOR SELECT TO service_role USING (true);

CREATE OR REPLACE FUNCTION public.solicitacao_evento_definir_area(
  p_evento_id uuid,
  p_usuario_id uuid,
  p_macroarea_id uuid
) RETURNS public.solicitacoes_eventos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_evento public.solicitacoes_eventos%ROWTYPE;
  v_macroarea public.macroareas_operacao%ROWTYPE;
BEGIN
  IF p_evento_id IS NULL OR p_usuario_id IS NULL OR p_macroarea_id IS NULL THEN
    RAISE EXCEPTION 'Dados de indicação inválidos.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_evento
    FROM public.solicitacoes_eventos
   WHERE id = p_evento_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_macroarea
    FROM public.macroareas_operacao
   WHERE id = p_macroarea_id AND ativa IS TRUE
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MACROAREA_EVENTO_INATIVA' USING ERRCODE = 'P0001';
  END IF;

  IF v_evento.macroarea_responsavel_id IS NOT DISTINCT FROM p_macroarea_id THEN
    RETURN v_evento;
  END IF;

  UPDATE public.solicitacoes_eventos
     SET macroarea_responsavel_id = p_macroarea_id
   WHERE id = p_evento_id
   RETURNING * INTO v_evento;

  INSERT INTO public.solicitacao_evento_areas_historico (
    evento_id, macroarea_id, macroarea_nome, registrado_por
  ) VALUES (
    p_evento_id, v_macroarea.id, v_macroarea.nome, p_usuario_id
  );

  RETURN v_evento;
END
$function$;

REVOKE ALL ON FUNCTION public.solicitacao_evento_definir_area(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.solicitacao_evento_definir_area(uuid, uuid, uuid) TO service_role;

COMMIT;
