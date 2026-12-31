BEGIN;

CREATE TABLE IF NOT EXISTS public.analytics_snapshots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  commerce_id bigint NOT NULL REFERENCES public.commerces(id) ON DELETE CASCADE,
  snapshot_date date NOT NULL DEFAULT current_date,
  score_global numeric(5,2) CHECK (score_global BETWEEN 0 AND 100),
  score_finance numeric(5,2) CHECK (score_finance BETWEEN 0 AND 25),
  score_ventes numeric(5,2) CHECK (score_ventes BETWEEN 0 AND 20),
  score_stocks numeric(5,2) CHECK (score_stocks BETWEEN 0 AND 20),
  score_marketing numeric(5,2) CHECK (score_marketing BETWEEN 0 AND 15),
  score_fournisseurs numeric(5,2) CHECK (score_fournisseurs BETWEEN 0 AND 10),
  score_charges numeric(5,2) CHECK (score_charges BETWEEN 0 AND 10),
  alerts jsonb NOT NULL DEFAULT '[]'::jsonb,
  kpis jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (commerce_id, snapshot_date),
  UNIQUE (commerce_id, id)
);

CREATE INDEX IF NOT EXISTS analytics_snapshots_commerce_date_idx
  ON public.analytics_snapshots (commerce_id, snapshot_date DESC);

ALTER TABLE public.analytics_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS analytics_snapshots_select ON public.analytics_snapshots;
DROP POLICY IF EXISTS analytics_snapshots_insert ON public.analytics_snapshots;
DROP POLICY IF EXISTS analytics_snapshots_update ON public.analytics_snapshots;
CREATE POLICY analytics_snapshots_select ON public.analytics_snapshots
  FOR SELECT TO monradar_api USING (public.est_membre_commerce(commerce_id));
CREATE POLICY analytics_snapshots_insert ON public.analytics_snapshots
  FOR INSERT TO monradar_api WITH CHECK (public.est_membre_commerce(commerce_id));
CREATE POLICY analytics_snapshots_update ON public.analytics_snapshots
  FOR UPDATE TO monradar_api USING (public.est_membre_commerce(commerce_id))
  WITH CHECK (public.est_membre_commerce(commerce_id));
GRANT SELECT, INSERT, UPDATE ON public.analytics_snapshots TO monradar_api;
GRANT USAGE, SELECT ON SEQUENCE public.analytics_snapshots_id_seq TO monradar_api;

COMMIT;
