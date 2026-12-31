BEGIN;

DO $$
DECLARE runtime_role text;
BEGIN
  FOREACH runtime_role IN ARRAY ARRAY['monradar_api', 'app_user'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = runtime_role) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.analytics_snapshots TO %I', runtime_role);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.analytics_snapshots_id_seq TO %I', runtime_role);
    END IF;
  END LOOP;
END $$;

COMMIT;
