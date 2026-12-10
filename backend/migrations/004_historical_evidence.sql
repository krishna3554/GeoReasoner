-- Historical evidence is not live dispatch inventory. Existing records stay intact.
ALTER TABLE incidents
  ADD COLUMN IF NOT EXISTS source_id TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS occurred_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_historical BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS source_reports JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS report_facts JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS location_basis TEXT;

CREATE TABLE IF NOT EXISTS documented_deployments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id TEXT NOT NULL UNIQUE,
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  organization TEXT NOT NULL,
  resource_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL,
  personnel INTEGER CHECK (personnel >= 0),
  deployed_on DATE NOT NULL,
  location TEXT NOT NULL,
  mission TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_title TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS documented_deployments_incident_date_idx
  ON documented_deployments (incident_id, deployed_on DESC);
