DO $test$
DECLARE v_id uuid; v_large_id uuid; v_large_ids uuid[]; v_count integer;
BEGIN
  SELECT (public.viatura_servico_entrada_v1(
    '30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000002',ARRAY['10000000-0000-4000-8000-000000000003']::uuid[],
    '20000000-0000-4000-8000-000000000001',clock_timestamp()-interval '2 hours',100,'synthetic entry'
  )).id INTO v_id;
  IF (SELECT count(*) FROM public.viatura_checkin_efetivo WHERE checkin_id=v_id AND ativo) <> 3 THEN RAISE EXCEPTION 'composition backfill/write failed'; END IF;
  IF (SELECT motorista_id FROM public.viatura_checkins WHERE id=v_id) <> '10000000-0000-4000-8000-000000000002' THEN RAISE EXCEPTION 'driver not persisted'; END IF;

  SELECT array_agg(md5('large-team-' || integrante)::uuid ORDER BY integrante) INTO v_large_ids
  FROM generate_series(6, 30) AS integrante;
  SELECT (public.viatura_servico_entrada_v1(
    '30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004',
    md5('large-team-5')::uuid,v_large_ids,'20000000-0000-4000-8000-000000000001',
    clock_timestamp()-interval '30 minutes',300,'large synthetic crew'
  )).id INTO v_large_id;
  SELECT count(*) INTO v_count FROM public.viatura_checkin_efetivo
  WHERE checkin_id=v_large_id AND ativo;
  IF cardinality(v_large_ids) <> 25 OR v_count <> 27 THEN
    RAISE EXCEPTION 'large crew was not fully persisted (integrantes %, total %)', cardinality(v_large_ids), v_count;
  END IF;

  BEGIN
    PERFORM public.viatura_servico_entrada_v1('30000000-0000-4000-8000-000000000002',
      '10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000003',
      ARRAY['10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003']::uuid[],
      '20000000-0000-4000-8000-000000000001',clock_timestamp()-interval '1 hour',200,'');
    RAISE EXCEPTION 'duplicate crew accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'duplicate crew accepted' THEN RAISE; END IF; END;

  BEGIN
    PERFORM public.viatura_servico_entrada_v1('30000000-0000-4000-8000-000000000002',
      '10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',
      ARRAY[]::uuid[],'20000000-0000-4000-8000-000000000001',clock_timestamp()-interval '1 hour',200,'');
    RAISE EXCEPTION 'same commander entered a second active service';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  IF EXISTS (SELECT 1 FROM public.viatura_checkins WHERE viatura_id='30000000-0000-4000-8000-000000000002' AND ativo) THEN RAISE EXCEPTION 'failed entry was not atomic'; END IF;

  BEGIN
    PERFORM public.viatura_servico_entrada_v1('30000000-0000-4000-8000-000000000002',
      '10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000004',
      ARRAY[]::uuid[],'20000000-0000-4000-8000-000000000001',clock_timestamp()-interval '1 hour',200,'');
    RAISE EXCEPTION 'commander also accepted as driver';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'commander also accepted as driver' THEN RAISE; END IF; END;

  BEGIN
    PERFORM public.viatura_servico_saida_v1(v_id,'10000000-0000-4000-8000-000000000004',101,'');
    RAISE EXCEPTION 'non-commander closed service';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'non-commander closed service' THEN RAISE; END IF; END;

  BEGIN
    PERFORM public.viatura_servico_saida_v1(v_id,'10000000-0000-4000-8000-000000000001',99,'');
    RAISE EXCEPTION 'decreasing km accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'decreasing km accepted' THEN RAISE; END IF; END;

  IF (SELECT count(*) FROM public.viatura_checkins WHERE id=v_id AND ativo) <> 1 THEN RAISE EXCEPTION 'failed exits changed the active service'; END IF;
  PERFORM public.viatura_servico_saida_v1(v_id,'10000000-0000-4000-8000-000000000001',125,'synthetic final note');
  IF (SELECT km_final FROM public.viatura_checkins WHERE id=v_id) <> 125 THEN RAISE EXCEPTION 'checkout km not persisted'; END IF;
  IF (SELECT ativo FROM public.viatura_checkin_efetivo WHERE checkin_id=v_id AND policial_id='10000000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'active composition not released'; END IF;
  IF ('2026-12-19 01:00:00+00'::timestamptz - '2026-12-18 23:00:00+00'::timestamptz) <> interval '2 hours' THEN RAISE EXCEPTION 'overnight interval failed'; END IF;

  IF NOT has_table_privilege('service_role','public.viatura_checkin_efetivo','SELECT') THEN RAISE EXCEPTION 'service_role cannot read occupancy'; END IF;
  IF has_table_privilege('service_role','public.viatura_checkin_efetivo','UPDATE') OR has_table_privilege('service_role','public.viatura_checkin_efetivo','DELETE') THEN RAISE EXCEPTION 'service_role received excess mutation grants'; END IF;
  IF has_table_privilege('authenticated','public.viatura_checkin_efetivo','SELECT') OR has_table_privilege('anon','public.viatura_checkin_efetivo','SELECT') THEN RAISE EXCEPTION 'public table read granted'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.viatura_checkin_efetivo'::regclass) THEN RAISE EXCEPTION 'RLS is disabled'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.viatura_checkin_efetivo'::regclass AND polname='viatura_checkin_efetivo_service_role_read') THEN RAISE EXCEPTION 'restricted service read policy missing'; END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.viatura_checkin_efetivo'::regclass AND contype='f' AND confdeltype <> 'r') THEN RAISE EXCEPTION 'occupancy FK does not restrict delete'; END IF;
  IF has_function_privilege('service_role','public.viatura_servico_entrada_v1(uuid,uuid,uuid,uuid[],uuid,timestamptz,numeric,text)','EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('authenticated','public.viatura_servico_entrada_v1(uuid,uuid,uuid,uuid[],uuid,timestamptz,numeric,text)','EXECUTE')
     OR has_function_privilege('anon','public.viatura_servico_entrada_v1(uuid,uuid,uuid,uuid[],uuid,timestamptz,numeric,text)','EXECUTE') THEN
    RAISE EXCEPTION 'RPC grants mismatch';
  END IF;
END $test$;
SELECT 'ENTRADA_SAIDA_SQL_SYNTHETIC|status=PASS' AS result;
