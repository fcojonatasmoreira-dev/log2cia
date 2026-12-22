-- Reconcilia concessões históricas somente quando o ledger prova a origem
-- exclusiva de todo o saldo. Não cria movimento nem unidade e não altera saldo.
-- Requer M1, M2 e M3 aplicadas. Casos ambíguos permanecem intactos.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $preflight$
DECLARE
  v_units oid := pg_catalog.to_regclass('public.banco_horas_folgas_unidades');
  v_reservas oid := pg_catalog.to_regclass('public.banco_horas_folgas_reservas');
  v_reservas_hist oid := pg_catalog.to_regclass('public.banco_horas_folgas_reservas_historico');
  v_units_hist oid := pg_catalog.to_regclass('public.banco_horas_folgas_unidades_historico');
  v_mov oid := pg_catalog.to_regclass('public.banco_horas_movimentacoes');
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'postgres'
     OR pg_catalog.current_setting('server_version_num')::integer < 170000
     OR v_units IS NULL OR v_reservas IS NULL OR v_reservas_hist IS NULL
     OR v_units_hist IS NULL OR v_mov IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGA_RECONCILIATION_ABORT|identity_or_required_object';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger
       WHERE tgrelid=v_units AND tgname='banco_horas_folgas_unidades_historico_v1'
         AND NOT tgisinternal AND tgenabled='O')
     OR (SELECT count(*) FROM pg_catalog.pg_index i
       JOIN pg_catalog.pg_class ix ON ix.oid=i.indexrelid
       JOIN pg_catalog.pg_namespace n ON n.oid=ix.relnamespace
       WHERE n.nspname='public' AND ix.relname IN (
         'banco_horas_folgas_unidades_disponiveis_idx','banco_horas_folgas_unidades_origem_ordem_uidx',
         'banco_horas_folgas_reserva_ativa_unidade_uidx','banco_horas_folgas_reserva_solicitacao_uidx',
         'banco_horas_folgas_reservas_situacao_idx','banco_horas_folgas_unidades_historico_unidade_idx',
         'banco_horas_movimentacoes_folga_unidade_uidx') AND i.indisvalid AND i.indisready)<>7
     OR (SELECT count(*) FROM pg_catalog.pg_index i
       JOIN pg_catalog.pg_class ix ON ix.oid=i.indexrelid
       JOIN pg_catalog.pg_namespace n ON n.oid=ix.relnamespace
       WHERE n.nspname='public' AND ix.relname IN (
         'banco_horas_folgas_unidades_origem_ordem_uidx','banco_horas_folgas_reserva_ativa_unidade_uidx',
         'banco_horas_folgas_reserva_solicitacao_uidx','banco_horas_movimentacoes_folga_unidade_uidx')
         AND i.indisvalid AND i.indisready AND i.indisunique)<>4
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
       WHERE conrelid=v_reservas_hist
         AND conname='banco_horas_folgas_reservas_historico_evento_check'
         AND convalidated)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
       WHERE attrelid=v_reservas_hist AND attname='motivo' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
       WHERE attrelid=v_reservas_hist AND attname='ator_id' AND attnotnull AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas_historico
       WHERE evento='reconciliacao_inequivoca') THEN
    RAISE EXCEPTION 'BH_FOLGA_RECONCILIATION_ABORT|m3_state_mismatch';
  END IF;
END;
$preflight$;

-- A migração é um ator técnico, não uma pessoa. O evento tipado permite
-- registrar a substituição da unidade da reserva sem falsificar ator humano.
ALTER TABLE public.banco_horas_folgas_reservas_historico
  DROP CONSTRAINT banco_horas_folgas_reservas_historico_evento_check;
ALTER TABLE public.banco_horas_folgas_reservas_historico
  ALTER COLUMN ator_id DROP NOT NULL,
  ADD COLUMN motivo text;
ALTER TABLE public.banco_horas_folgas_reservas_historico
  ADD CONSTRAINT banco_horas_folgas_reservas_historico_evento_check
    CHECK (evento IN ('oficial_indicou','oficial_deixou_escalante','escalante_identificou','reconciliacao_inequivoca')),
  ADD CONSTRAINT banco_horas_folgas_reservas_historico_ator_check
    CHECK (
      (evento='reconciliacao_inequivoca' AND ator_id IS NULL AND length(pg_catalog.btrim(coalesce(motivo,'')))>0)
      OR (evento IN ('oficial_indicou','oficial_deixou_escalante','escalante_identificou') AND ator_id IS NOT NULL)
    );

DO $reconcile$
DECLARE
  v_policial_id uuid;
  v_mov_id uuid;
  v_quantidade integer;
  v_mov_count integer;
  v_uso_count integer;
  v_outro_count integer;
  v_saldo integer;
  v_fonte_count integer;
  v_fonte_ruim integer;
  v_anon_count integer;
  v_anon_ruim integer;
  v_total_units integer;
  v_reserva_count integer;
  v_reserva_ruim integer;
  v_reservations_written integer := 0;
  v_units_written integer := 0;
  v_mapeamento record;
  v_reserva_id uuid;
  v_rows integer;
BEGIN
  -- All writers use this same transaction-scoped per-policial lock.
  FOR v_policial_id IN
    SELECT DISTINCT m.policial_id
    FROM public.banco_horas_movimentacoes m
    WHERE m.tipo='concessao_folga'
    ORDER BY m.policial_id
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_policial_id::text));

    SELECT count(*) FILTER (WHERE m.tipo='concessao_folga'),
           count(*) FILTER (WHERE m.tipo='utilizacao_folga'),
           count(*) FILTER (WHERE m.tipo<>'concessao_folga' AND m.quantidade_folgas<>0),
           (array_agg(m.id ORDER BY m.id) FILTER (WHERE m.tipo='concessao_folga'))[1],
           max(m.quantidade_folgas) FILTER (WHERE m.tipo='concessao_folga'),
           coalesce(sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas
                             WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END),0)::integer
      INTO v_mov_count,v_uso_count,v_outro_count,v_mov_id,v_quantidade,v_saldo
    FROM public.banco_horas_movimentacoes m
    WHERE m.policial_id=v_policial_id;

    -- One source grant, no recorded consumption or other folga-valued movement,
    -- and the exact current ledger balance must all agree.
    IF v_mov_count<>1 OR v_uso_count<>0 OR v_outro_count<>0
       OR v_quantidade IS NULL OR v_quantidade<=0 OR v_saldo<>v_quantidade
       OR EXISTS (SELECT 1 FROM public.banco_horas_solicitacoes s
         WHERE s.policial_id=v_policial_id AND s.tipo='dispensa'
           AND s.origem_dispensa='folga' AND s.status='deferida') THEN
      CONTINUE;
    END IF;

    SELECT count(*),
           count(*) FILTER (WHERE u.policial_id<>v_policial_id
             OR u.concessao_movimentacao_id IS DISTINCT FROM v_mov_id
             OR u.origem_movimentacao_uuid IS DISTINCT FROM v_mov_id
             OR u.legado IS DISTINCT FROM true
             OR u.situacao<>'legado_nao_reconciliado'
             OR u.unidade_numero<1 OR u.unidade_numero>m.quantidade_folgas
             OR u.origem_descricao IS DISTINCT FROM m.descricao
             OR u.data_concessao IS DISTINCT FROM m.created_at
             OR u.concedida_por IS DISTINCT FROM m.registrado_por)
      INTO v_fonte_count,v_fonte_ruim
    FROM public.banco_horas_folgas_unidades u
    JOIN public.banco_horas_movimentacoes m ON m.id=v_mov_id
    WHERE u.origem_movimentacao_uuid=v_mov_id OR u.concessao_movimentacao_id=v_mov_id;

    SELECT count(*),
           count(*) FILTER (WHERE u.situacao NOT IN ('disponivel','reservada')
             OR u.data_concessao IS NOT NULL OR u.concedida_por IS NOT NULL
             OR u.unidade_numero<1 OR u.unidade_numero>v_quantidade)
      INTO v_anon_count,v_anon_ruim
    FROM public.banco_horas_folgas_unidades u
    WHERE u.policial_id=v_policial_id AND u.legado
      AND u.concessao_movimentacao_id IS NULL AND u.origem_movimentacao_uuid IS NULL
      AND u.origem_descricao='Saldo anterior — origem não identificada';
    SELECT count(*) INTO v_total_units
    FROM public.banco_horas_folgas_unidades u WHERE u.policial_id=v_policial_id;

    IF v_fonte_count<>v_quantidade OR v_fonte_ruim<>0
       OR v_anon_count<>v_quantidade OR v_anon_ruim<>0
       OR v_total_units<>(v_fonte_count+v_anon_count)
      OR EXISTS (
        SELECT 1
        FROM public.banco_horas_folgas_unidades u
        WHERE u.policial_id=v_policial_id AND u.legado
          AND u.concessao_movimentacao_id IS NULL AND u.origem_movimentacao_uuid IS NULL
          AND u.origem_descricao='Saldo anterior — origem não identificada'
        GROUP BY u.unidade_numero HAVING count(*)<>1
      )
       OR EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades u
          WHERE (u.origem_movimentacao_uuid=v_mov_id OR u.concessao_movimentacao_id=v_mov_id)
            AND EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas r WHERE r.folga_unidade_id=u.id)) THEN
      CONTINUE;
    END IF;

    -- Each existing reservation must remain a pending folga reservation on an
    -- anonymous unit. Non-active historical references or mismatches disqualify
    -- the whole police account; no request is detached or rewritten by guess.
    SELECT count(*) FILTER (WHERE u.situacao='reservada'),
           count(*) FILTER (WHERE u.situacao='reservada' AND
             (r.id IS NULL OR r.situacao<>'reservada' OR s.id IS NULL
              OR s.tipo<>'dispensa' OR s.origem_dispensa<>'folga' OR s.status<>'pendente'
              OR s.policial_id<>v_policial_id OR r.solicitada_por<>v_policial_id))
      INTO v_reserva_count,v_reserva_ruim
    FROM public.banco_horas_folgas_unidades u
    LEFT JOIN public.banco_horas_folgas_reservas r
      ON r.folga_unidade_id=u.id AND r.situacao='reservada'
    LEFT JOIN public.banco_horas_solicitacoes s ON s.id=r.solicitacao_id
    WHERE u.policial_id=v_policial_id AND u.legado
      AND u.concessao_movimentacao_id IS NULL AND u.origem_movimentacao_uuid IS NULL
      AND u.origem_descricao='Saldo anterior — origem não identificada';
    IF v_reserva_ruim<>0
       OR v_anon_ruim<>0
       OR (SELECT count(*) FROM public.banco_horas_solicitacoes s
           WHERE s.policial_id=v_policial_id AND s.tipo='dispensa'
             AND s.origem_dispensa='folga' AND s.status='pendente')<>v_reserva_count
       OR EXISTS (SELECT 1
          FROM public.banco_horas_folgas_unidades u
          JOIN public.banco_horas_folgas_reservas r ON r.folga_unidade_id=u.id
          WHERE u.policial_id=v_policial_id AND u.legado
            AND u.concessao_movimentacao_id IS NULL AND u.origem_movimentacao_uuid IS NULL
            AND u.origem_descricao='Saldo anterior — origem não identificada'
            AND u.data_concessao IS NULL AND u.concedida_por IS NULL
            AND r.situacao<>'reservada')
       OR (SELECT count(*) FROM public.banco_horas_folgas_reservas r
           JOIN public.banco_horas_folgas_unidades u ON u.id=r.folga_unidade_id
           WHERE u.policial_id=v_policial_id AND u.legado
             AND u.concessao_movimentacao_id IS NULL AND u.origem_movimentacao_uuid IS NULL
             AND u.origem_descricao='Saldo anterior — origem não identificada'
             AND u.data_concessao IS NULL AND u.concedida_por IS NULL
             AND r.situacao='reservada')<>v_reserva_count THEN
      CONTINUE;
    END IF;

    FOR v_mapeamento IN
      WITH anonimas AS (
        SELECT u.id,u.situacao,
               row_number() OVER (ORDER BY u.unidade_numero,u.id) AS ordem
        FROM public.banco_horas_folgas_unidades u
        WHERE u.policial_id=v_policial_id AND u.legado
          AND u.concessao_movimentacao_id IS NULL AND u.origem_movimentacao_uuid IS NULL
          AND u.origem_descricao='Saldo anterior — origem não identificada'
      ), identificadas AS (
        SELECT u.id,
               row_number() OVER (ORDER BY u.unidade_numero,u.id) AS ordem
        FROM public.banco_horas_folgas_unidades u
        WHERE u.policial_id=v_policial_id AND u.concessao_movimentacao_id=v_mov_id
          AND u.origem_movimentacao_uuid=v_mov_id AND u.situacao='legado_nao_reconciliado'
      )
      SELECT a.id AS anonima_id,a.situacao AS situacao_anterior,i.id AS identificada_id
      FROM anonimas a JOIN identificadas i USING (ordem)
      ORDER BY a.ordem
    LOOP
      IF v_mapeamento.situacao_anterior='reservada' THEN
        UPDATE public.banco_horas_folgas_reservas
        SET folga_unidade_id=v_mapeamento.identificada_id
        WHERE folga_unidade_id=v_mapeamento.anonima_id AND situacao='reservada'
        RETURNING id INTO v_reserva_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'BH_FOLGA_RECONCILIATION_ABORT|reservation_changed'; END IF;
        INSERT INTO public.banco_horas_folgas_reservas_historico
          (reserva_id,solicitacao_id,unidade_anterior_id,unidade_nova_id,evento,ator_id,motivo)
        SELECT r.id,r.solicitacao_id,v_mapeamento.anonima_id,v_mapeamento.identificada_id,
               'reconciliacao_inequivoca',NULL,
               'Origem individual comprovada por concessão única sem utilização contabilizada'
        FROM public.banco_horas_folgas_reservas r WHERE r.id=v_reserva_id;
        v_reservations_written := v_reservations_written + 1;
      END IF;

      UPDATE public.banco_horas_folgas_unidades
      SET situacao=v_mapeamento.situacao_anterior,
          situacao_em=pg_catalog.clock_timestamp(),
          situacao_por=NULL,
          motivo_situacao='Origem histórica reconciliada por concessão única e saldo integralmente comprovado'
      WHERE id=v_mapeamento.identificada_id AND situacao='legado_nao_reconciliado';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows<>1 THEN RAISE EXCEPTION 'BH_FOLGA_RECONCILIATION_ABORT|source_unit_changed'; END IF;

      UPDATE public.banco_horas_folgas_unidades
      SET situacao='revogada',
          situacao_em=pg_catalog.clock_timestamp(),
          situacao_por=NULL,
          motivo_situacao='Unidade anônima substituída por unidade histórica de origem comprovada; sem novo crédito'
      WHERE id=v_mapeamento.anonima_id AND situacao=v_mapeamento.situacao_anterior;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows<>1 THEN RAISE EXCEPTION 'BH_FOLGA_RECONCILIATION_ABORT|anonymous_unit_changed'; END IF;
      v_units_written := v_units_written + 1;
    END LOOP;
  END LOOP;

  RAISE NOTICE 'BH_FOLGA_RECONCILIATION|status=PASS|units_reconciled=%|reservations_preserved=%',
    v_units_written,v_reservations_written;
END;
$reconcile$;

COMMIT;
