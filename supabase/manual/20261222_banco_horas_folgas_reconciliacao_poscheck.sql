\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;

DO $schema_postcheck$
DECLARE
  v_res_hist oid := pg_catalog.to_regclass('public.banco_horas_folgas_reservas_historico');
BEGIN
  IF v_res_hist IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_res_hist
       AND attname='motivo' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_res_hist
       AND attname='ator_id' AND NOT attisdropped AND NOT attnotnull)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid=v_res_hist
       AND conname='banco_horas_folgas_reservas_historico_ator_check' AND convalidated)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.conrelid=v_res_hist
       AND c.conname='banco_horas_folgas_reservas_historico_evento_check' AND convalidated
       AND pg_catalog.strpos(pg_catalog.pg_get_constraintdef(c.oid),'reconciliacao_inequivoca')>0)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid=v_res_hist AND relrowsecurity)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_res_hist
       AND tgname='banco_horas_folgas_reservas_historico_append_only' AND NOT tgisinternal AND tgenabled='O') THEN
    RAISE EXCEPTION 'BH_M4_POSTCHECK_ABORT|migration_objects_or_rls_mismatch';
  END IF;
END;
$schema_postcheck$;

SELECT
  (count(*)::text=:'bh_before_movement_rows'
   AND pg_catalog.md5(coalesce(string_agg(pg_catalog.to_jsonb(m)::text,E'\n' ORDER BY m.id),''))=:'bh_before_movement_hash') AS movements_preserved,
  (count(*) FILTER (WHERE m.tipo='concessao_folga')::text=:'bh_before_grant_rows'
   AND coalesce(sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas
                         WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END),0)::text=:'bh_before_ledger_units') AS ledger_preserved
FROM public.banco_horas_movimentacoes m
\gset bh_post_

SELECT
  (count(*)::text=:'bh_before_reservation_rows'
   AND pg_catalog.md5(coalesce(string_agg((pg_catalog.to_jsonb(r)-'folga_unidade_id')::text,E'\n' ORDER BY r.id),''))=:'bh_before_reservation_hash') AS reservations_preserved
FROM public.banco_horas_folgas_reservas r
\gset bh_post_

SELECT count(*)::text=(:'bh_before_reservation_history_rows'::bigint+count(*) FILTER (WHERE h.evento='reconciliacao_inequivoca'))::text
  AS reservation_history_accounted,
  count(*) FILTER (WHERE h.evento='reconciliacao_inequivoca')::text AS reconciliation_reservations,
  count(*) FILTER (WHERE h.evento='reconciliacao_inequivoca' AND
    (h.ator_id IS NOT NULL OR length(pg_catalog.btrim(coalesce(h.motivo,'')))=0
     OR h.unidade_anterior_id IS NULL OR h.unidade_nova_id IS NULL OR h.unidade_anterior_id=h.unidade_nova_id))::text AS malformed_events
FROM public.banco_horas_folgas_reservas_historico h
\gset bh_post_

SELECT (count(*)::text=:'bh_before_reservation_history_rows'
   AND pg_catalog.md5(coalesce(string_agg(pg_catalog.to_jsonb(h)::text,E'\n' ORDER BY h.id),''))=:'bh_before_reservation_history_hash') AS prior_reservation_history_preserved
FROM public.banco_horas_folgas_reservas_historico h
WHERE h.evento IS DISTINCT FROM 'reconciliacao_inequivoca'
\gset bh_post_

SELECT count(*)::text=(:'bh_before_unit_history_rows'::bigint+2*count(*) FILTER (
    WHERE u.motivo='Unidade anônima substituída por unidade histórica de origem comprovada; sem novo crédito'))::text
  AS unit_history_accounted,
  count(*) FILTER (WHERE u.motivo='Unidade anônima substituída por unidade histórica de origem comprovada; sem novo crédito')::text AS reconciled_units
FROM public.banco_horas_folgas_unidades_historico u
\gset bh_post_

SELECT (count(*)::text=:'bh_before_unit_history_rows'
   AND pg_catalog.md5(coalesce(string_agg(pg_catalog.to_jsonb(h)::text,E'\n' ORDER BY h.id),''))=:'bh_before_unit_history_hash') AS prior_unit_history_preserved
FROM public.banco_horas_folgas_unidades_historico h
WHERE h.motivo IS DISTINCT FROM 'Origem histórica reconciliada por concessão única e saldo integralmente comprovado'
  AND h.motivo IS DISTINCT FROM 'Unidade anônima substituída por unidade histórica de origem comprovada; sem novo crédito'
\gset bh_post_

SELECT
  (NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas_historico h
    WHERE h.evento='reconciliacao_inequivoca' AND (h.ator_id IS NOT NULL OR length(pg_catalog.btrim(coalesce(h.motivo,'')))=0)))
  AND (NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas r
    LEFT JOIN public.banco_horas_folgas_unidades u ON u.id=r.folga_unidade_id
    WHERE r.situacao='reservada' AND (u.id IS NULL OR u.situacao<>'reservada' OR u.policial_id<>r.solicitada_por)))
  AND (SELECT count(*) FROM public.banco_horas_folgas_reservas_historico h WHERE h.evento='reconciliacao_inequivoca')
      = (SELECT count(*) FROM public.banco_horas_folgas_reservas_historico h
         WHERE h.evento='reconciliacao_inequivoca' AND h.unidade_anterior_id IS DISTINCT FROM h.unidade_nova_id)
  AND NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_reservas_historico h
    JOIN public.banco_horas_folgas_unidades old_u ON old_u.id=h.unidade_anterior_id
    JOIN public.banco_horas_folgas_unidades new_u ON new_u.id=h.unidade_nova_id
    LEFT JOIN public.banco_horas_folgas_reservas r ON r.id=h.reserva_id
    WHERE h.evento='reconciliacao_inequivoca'
      AND (old_u.origem_movimentacao_uuid IS NOT NULL OR old_u.situacao<>'revogada'
        OR new_u.origem_movimentacao_uuid IS NULL
        OR new_u.concessao_movimentacao_id IS DISTINCT FROM new_u.origem_movimentacao_uuid
        OR new_u.policial_id<>old_u.policial_id
        OR (r.id IS NOT NULL AND (r.solicitacao_id<>h.solicitacao_id OR r.folga_unidade_id<>new_u.id))))
  AS reservation_links_valid
\gset bh_post_

\if :bh_post_movements_preserved
\else
  \echo BH_M4_POSTCHECK|status=FAIL|component=movements
  \quit 3
\endif
\if :bh_post_ledger_preserved
\else
  \echo BH_M4_POSTCHECK|status=FAIL|component=ledger
  \quit 3
\endif
\if :bh_post_reservations_preserved
\else
  \echo BH_M4_POSTCHECK|status=FAIL|component=reservations
  \quit 3
\endif
\if :bh_post_reservation_history_accounted
\else
  \echo BH_M4_POSTCHECK|status=FAIL|component=reservation_history
  \quit 3
\endif
\if :bh_post_unit_history_accounted
\else
  \echo BH_M4_POSTCHECK|status=FAIL|component=unit_history
  \quit 3
\endif
\if :bh_post_prior_reservation_history_preserved
\else
  \echo BH_M4_POSTCHECK|status=FAIL|component=prior_reservation_history
  \quit 3
\endif
\if :bh_post_prior_unit_history_preserved
\else
  \echo BH_M4_POSTCHECK|status=FAIL|component=prior_unit_history
  \quit 3
\endif
\if :bh_post_reservation_links_valid
\else
  \echo BH_M4_POSTCHECK|status=FAIL|component=reservation_links
  \quit 3
\endif

\echo BH_M4_POSTCHECK|status=PASS|schema=installed|movements=preserved|ledger=preserved|reservations=preserved|prior_history=preserved|history=append_only|new_reservations=:bh_post_reconciliation_reservations|units_reconciled=:bh_post_reconciled_units
ROLLBACK;
