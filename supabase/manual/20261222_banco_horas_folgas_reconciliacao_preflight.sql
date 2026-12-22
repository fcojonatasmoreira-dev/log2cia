\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;

DO $preflight$
DECLARE
  v_req oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
  v_mov oid := pg_catalog.to_regclass('public.banco_horas_movimentacoes');
  v_units oid := pg_catalog.to_regclass('public.banco_horas_folgas_unidades');
  v_res oid := pg_catalog.to_regclass('public.banco_horas_folgas_reservas');
  v_unit_hist oid := pg_catalog.to_regclass('public.banco_horas_folgas_unidades_historico');
  v_res_hist oid := pg_catalog.to_regclass('public.banco_horas_folgas_reservas_historico');
  v_v2 oid := pg_catalog.to_regprocedure('public.registrar_utilizacao_folga_banco_horas_v2(uuid,date,numeric,text,text,text,uuid)');
  v_v3 oid := pg_catalog.to_regprocedure('public.analisar_solicitacao_banco_horas_v3(uuid,text,text,uuid)');
  v_m4_objects integer;
BEGIN
  IF current_database()<>'postgres' OR pg_catalog.current_setting('server_version_num')::integer<170000
     OR v_req IS NULL OR v_mov IS NULL OR v_units IS NULL OR v_res IS NULL
     OR v_unit_hist IS NULL OR v_res_hist IS NULL OR v_v2 IS NULL OR v_v3 IS NULL THEN
    RAISE EXCEPTION 'BH_M4_PREFLIGHT_ABORT|identity_or_required_object';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute WHERE attrelid=v_req
       AND attname IN ('aplicacao_escala_status','aplicacao_escala_por','aplicacao_escala_em') AND NOT attisdropped)<>3
     OR (SELECT count(*) FROM pg_catalog.pg_constraint WHERE conrelid=v_req
       AND conname IN ('banco_horas_solicitacoes_aplicacao_escala_por_fkey','banco_horas_solicitacoes_aplicacao_escala_estado_check'))<>2
     OR pg_catalog.to_regprocedure('public.banco_horas_dispensa_aplicacao_escala_estado_v1()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_req
       AND tgname='banco_horas_dispensa_aplicacao_escala_estado_v1' AND NOT tgisinternal)
     OR pg_catalog.to_regprocedure('public.bh_exigir_reserva_dispensa_folga_transicao_v1()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_req
       AND tgname='bh_exigir_reserva_dispensa_folga_transicao_v1' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'BH_M4_PREFLIGHT_ABORT|m1_or_transition_guard_missing';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_class WHERE oid IN (v_units,v_res,v_unit_hist) AND relkind='r')<>3
     OR (SELECT count(*) FROM pg_catalog.pg_attribute WHERE NOT attisdropped
       AND ((attrelid=v_mov AND attname='folga_unidade_id') OR (attrelid=v_req AND attname IN ('cancelada_por','cancelada_em'))))<>3
     OR (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname IN ('bloquear_alteracao_historico_folga_v1','registrar_historico_unidade_folga_v1',
         'proteger_integridade_folga_movimentacao_v1','sincronizar_unidades_folga_banco_horas_v1',
         'solicitar_dispensa_folga_banco_horas_v1','cancelar_solicitacao_banco_horas_v1'))<>6
     OR (SELECT count(*) FROM pg_catalog.pg_trigger WHERE NOT tgisinternal AND
       ((tgrelid=v_unit_hist AND tgname='banco_horas_folgas_unidades_historico_append_only')
        OR (tgrelid=v_units AND tgname='banco_horas_folgas_unidades_historico_v1')
        OR (tgrelid=v_mov AND tgname IN ('banco_horas_proteger_integridade_folga_movimentacao_v1','sincronizar_unidades_folga_banco_horas_v1'))))<>4
     OR (SELECT count(*) FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ix ON ix.oid=i.indexrelid
       JOIN pg_catalog.pg_namespace n ON n.oid=ix.relnamespace WHERE n.nspname='public' AND ix.relname IN
       ('banco_horas_folgas_unidades_disponiveis_idx','banco_horas_folgas_unidades_origem_ordem_uidx',
        'banco_horas_folgas_reserva_ativa_unidade_uidx','banco_horas_folgas_reserva_solicitacao_uidx',
        'banco_horas_folgas_reservas_situacao_idx','banco_horas_folgas_unidades_historico_unidade_idx',
        'banco_horas_movimentacoes_folga_unidade_uidx') AND i.indisvalid AND i.indisready)<>7
     OR (SELECT count(*) FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ix ON ix.oid=i.indexrelid
       JOIN pg_catalog.pg_namespace n ON n.oid=ix.relnamespace WHERE n.nspname='public' AND ix.relname IN
       ('banco_horas_folgas_unidades_origem_ordem_uidx','banco_horas_folgas_reserva_ativa_unidade_uidx',
        'banco_horas_folgas_reserva_solicitacao_uidx','banco_horas_movimentacoes_folga_unidade_uidx')
       AND i.indisvalid AND i.indisready AND i.indisunique)<>4 THEN
    RAISE EXCEPTION 'BH_M4_PREFLIGHT_ABORT|m2_objects_missing';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute WHERE attrelid=v_res
       AND attname IN ('indicada_por','indicada_em','identificada_por','identificada_em') AND NOT attisdropped)<>4
     OR (SELECT count(*) FROM pg_catalog.pg_constraint WHERE conrelid=v_res
       AND conname IN ('banco_horas_folgas_reserva_indicacao_check','banco_horas_folgas_reserva_identificacao_check'))<>2
     OR pg_catalog.to_regclass('public.banco_horas_folga_atribuicao_capacidade') IS NULL
     OR (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname IN ('bloquear_alteracao_historico_reserva_folga_v1',
         'indicar_folga_dispensa_banco_horas_v1','aplicar_dispensa_folga_escala_banco_horas_v1'))<>3
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=v_res_hist
       AND tgname='banco_horas_folgas_reservas_historico_append_only' AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relname='banco_horas_folgas_reservas_historico_solicitacao_idx' AND c.relkind='i')
     OR pg_catalog.md5(pg_catalog.pg_get_functiondef(v_v2))<>'76638f61ba13764eba8939b29d790e34'
     OR pg_catalog.md5(pg_catalog.pg_get_functiondef(v_v3))<>'edc2b7bcc96abdb052eb20564fe61fa4'
     OR pg_catalog.has_function_privilege('anon',v_v2,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',v_v2,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',v_v2,'EXECUTE') THEN
    RAISE EXCEPTION 'BH_M4_PREFLIGHT_ABORT|m3_or_v2_security_state_mismatch';
  END IF;
  SELECT count(*) INTO v_m4_objects
  FROM pg_catalog.pg_attribute
  WHERE attrelid=v_res_hist AND attname='motivo' AND NOT attisdropped;
  v_m4_objects := v_m4_objects
    + (SELECT count(*) FROM pg_catalog.pg_constraint WHERE conrelid=v_res_hist
        AND conname='banco_horas_folgas_reservas_historico_ator_check')
    + (SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid=v_res_hist AND attname='ator_id' AND NOT attisdropped AND NOT attnotnull) THEN 1 ELSE 0 END);
  IF v_m4_objects<>0
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=v_res_hist
       AND attname='ator_id' AND attnotnull AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.conrelid=v_res_hist
       AND c.conname='banco_horas_folgas_reservas_historico_evento_check'
       AND pg_catalog.strpos(pg_catalog.pg_get_constraintdef(c.oid),'reconciliacao_inequivoca')=0) THEN
    RAISE EXCEPTION 'BH_M4_PREFLIGHT_ABORT|m4_not_absent';
  END IF;
END;
$preflight$;

WITH movimento AS (
  SELECT m.policial_id,
    count(*) FILTER (WHERE m.tipo='concessao_folga')::integer AS concessoes,
    count(*) FILTER (WHERE m.tipo='utilizacao_folga')::integer AS utilizacoes,
    count(*) FILTER (WHERE m.tipo<>'concessao_folga' AND m.quantidade_folgas<>0)::integer AS outras_movimentacoes,
    (array_agg(m.id ORDER BY m.id) FILTER (WHERE m.tipo='concessao_folga'))[1] AS concessao_id,
    max(m.quantidade_folgas) FILTER (WHERE m.tipo='concessao_folga') AS quantidade,
    coalesce(sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas
                      WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END),0)::integer AS saldo
  FROM public.banco_horas_movimentacoes m GROUP BY m.policial_id
), fonte AS (
  SELECT x.policial_id,count(u.id)::integer AS unidades,
    count(u.id) FILTER (WHERE u.policial_id<>x.policial_id
      OR u.concessao_movimentacao_id IS DISTINCT FROM x.concessao_id
      OR u.origem_movimentacao_uuid IS DISTINCT FROM x.concessao_id
      OR u.legado IS DISTINCT FROM true OR u.situacao<>'legado_nao_reconciliado'
      OR u.unidade_numero<1 OR u.unidade_numero>m.quantidade_folgas
      OR u.origem_descricao IS DISTINCT FROM m.descricao
      OR u.data_concessao IS DISTINCT FROM m.created_at
      OR u.concedida_por IS DISTINCT FROM m.registrado_por)::integer AS inconsistentes
  FROM movimento x LEFT JOIN public.banco_horas_movimentacoes m ON m.id=x.concessao_id
  LEFT JOIN public.banco_horas_folgas_unidades u
    ON u.origem_movimentacao_uuid=x.concessao_id OR u.concessao_movimentacao_id=x.concessao_id
  GROUP BY x.policial_id,m.quantidade_folgas
), anonima AS (
  SELECT x.policial_id,
    count(u.id) FILTER (WHERE u.legado AND u.concessao_movimentacao_id IS NULL
      AND u.origem_movimentacao_uuid IS NULL AND u.origem_descricao='Saldo anterior — origem não identificada')::integer AS unidades,
    count(u.id) FILTER (WHERE u.legado AND u.concessao_movimentacao_id IS NULL
      AND u.origem_movimentacao_uuid IS NULL AND u.origem_descricao='Saldo anterior — origem não identificada'
      AND (u.situacao NOT IN ('disponivel','reservada') OR u.data_concessao IS NOT NULL
        OR u.concedida_por IS NOT NULL OR u.unidade_numero<1 OR u.unidade_numero>x.quantidade))::integer AS inconsistentes,
    count(u.id) FILTER (WHERE u.legado AND u.concessao_movimentacao_id IS NULL
      AND u.origem_movimentacao_uuid IS NULL AND u.origem_descricao='Saldo anterior — origem não identificada'
      AND u.situacao='reservada')::integer AS reservadas,
    count(*)::integer AS todas_as_unidades
  FROM movimento x LEFT JOIN public.banco_horas_folgas_unidades u ON u.policial_id=x.policial_id
  GROUP BY x.policial_id,x.quantidade
), reservas AS (
  SELECT x.policial_id,
    count(u.id) FILTER (WHERE u.situacao='reservada')::integer AS unidades_reservadas,
    count(r.id) FILTER (WHERE r.situacao='reservada')::integer AS reservas_ativas,
    count(u.id) FILTER (WHERE u.situacao='reservada' AND
      (r.id IS NULL OR s.id IS NULL OR r.situacao<>'reservada' OR s.tipo<>'dispensa'
       OR s.origem_dispensa<>'folga' OR s.status<>'pendente' OR s.policial_id<>x.policial_id
       OR r.solicitada_por<>x.policial_id))::integer AS inconsistentes
  FROM movimento x LEFT JOIN public.banco_horas_folgas_unidades u
    ON u.policial_id=x.policial_id AND u.legado AND u.concessao_movimentacao_id IS NULL
      AND u.origem_movimentacao_uuid IS NULL AND u.origem_descricao='Saldo anterior — origem não identificada'
  LEFT JOIN public.banco_horas_folgas_reservas r ON r.folga_unidade_id=u.id AND r.situacao='reservada'
  LEFT JOIN public.banco_horas_solicitacoes s ON s.id=r.solicitacao_id
  GROUP BY x.policial_id
), contas AS (
  SELECT x.policial_id,x.concessoes,x.utilizacoes,x.outras_movimentacoes,x.concessao_id,x.quantidade,x.saldo,
    f.unidades AS unidades_fonte,f.inconsistentes AS fonte_ruim,a.unidades AS unidades_anonimas,
    a.inconsistentes AS anonimas_ruins,a.todas_as_unidades,r.unidades_reservadas,r.reservas_ativas,r.inconsistentes AS reservas_ruins,
    (SELECT count(*)::integer FROM public.banco_horas_solicitacoes s WHERE s.policial_id=x.policial_id
      AND s.tipo='dispensa' AND s.origem_dispensa='folga' AND s.status='pendente') AS pendentes,
    (SELECT count(*)::integer FROM public.banco_horas_solicitacoes s WHERE s.policial_id=x.policial_id
      AND s.tipo='dispensa' AND s.origem_dispensa='folga' AND s.status='deferida') AS deferidas,
    (SELECT count(*)::integer FROM public.banco_horas_folgas_reservas r JOIN public.banco_horas_folgas_unidades u
      ON u.id=r.folga_unidade_id WHERE u.policial_id=x.policial_id AND u.origem_movimentacao_uuid=x.concessao_id) AS reservas_na_fonte,
    (SELECT count(*)::integer FROM public.banco_horas_folgas_reservas r JOIN public.banco_horas_folgas_unidades u
      ON u.id=r.folga_unidade_id WHERE u.policial_id=x.policial_id AND u.legado
        AND u.concessao_movimentacao_id IS NULL AND u.origem_movimentacao_uuid IS NULL
        AND u.origem_descricao='Saldo anterior — origem não identificada' AND r.situacao<>'reservada') AS anonimas_com_reserva_nao_ativa,
    NOT EXISTS (SELECT 1 FROM public.banco_horas_folgas_unidades u WHERE u.policial_id=x.policial_id AND u.legado
      AND u.concessao_movimentacao_id IS NULL AND u.origem_movimentacao_uuid IS NULL
      AND u.origem_descricao='Saldo anterior — origem não identificada'
      GROUP BY u.unidade_numero HAVING count(*)<>1) AS numeros_anonimos_unicos
  FROM movimento x JOIN fonte f USING(policial_id) JOIN anonima a USING(policial_id) JOIN reservas r USING(policial_id)
), elegiveis AS (
  SELECT c.*,
    (concessoes=1 AND utilizacoes=0 AND outras_movimentacoes=0 AND quantidade>0 AND saldo=quantidade
     AND deferidas=0 AND unidades_fonte=quantidade AND fonte_ruim=0
     AND unidades_anonimas=quantidade AND anonimas_ruins=0
     AND todas_as_unidades=unidades_fonte+unidades_anonimas
     AND reservas_na_fonte=0 AND reservas_ruins=0 AND pendentes=unidades_reservadas
     AND reservas_ativas=unidades_reservadas AND anonimas_com_reserva_nao_ativa=0
     AND numeros_anonimos_unicos) AS elegivel
  FROM contas c
)
SELECT count(*) FILTER (WHERE e.elegivel)::integer AS elegiveis
FROM elegiveis e
\gset bh_elig_
\echo BH_M4_PREFLIGHT|status=PASS|eligible_accounts=:bh_elig_elegiveis

SELECT count(*)::text AS movement_rows,
  pg_catalog.md5(coalesce(string_agg(pg_catalog.to_jsonb(m)::text,E'\n' ORDER BY m.id),'')) AS movement_hash,
  count(*) FILTER (WHERE m.tipo='concessao_folga')::text AS grant_rows,
  coalesce(sum(CASE WHEN m.tipo='concessao_folga' THEN m.quantidade_folgas
                    WHEN m.tipo='utilizacao_folga' THEN -m.quantidade_folgas ELSE 0 END),0)::text AS ledger_units
FROM public.banco_horas_movimentacoes m
\gset bh_before_
SELECT count(*)::text AS reservation_rows,
  pg_catalog.md5(coalesce(string_agg((pg_catalog.to_jsonb(r)-'folga_unidade_id')::text,E'\n' ORDER BY r.id),'')) AS reservation_hash
FROM public.banco_horas_folgas_reservas r
\gset bh_before_
SELECT count(*)::text AS reservation_history_rows,
  pg_catalog.md5(coalesce(string_agg(pg_catalog.to_jsonb(h)::text,E'\n' ORDER BY h.id),'')) AS reservation_history_hash
FROM public.banco_horas_folgas_reservas_historico h
\gset bh_before_
SELECT count(*)::text AS unit_history_rows,
  pg_catalog.md5(coalesce(string_agg(pg_catalog.to_jsonb(h)::text,E'\n' ORDER BY h.id),'')) AS unit_history_hash
FROM public.banco_horas_folgas_unidades_historico h
\gset bh_before_
\echo BH_M4_BASELINE|movements=:bh_before_movement_rows|grants=:bh_before_grant_rows|ledger_units=:bh_before_ledger_units|reservations=:bh_before_reservation_rows
ROLLBACK;
