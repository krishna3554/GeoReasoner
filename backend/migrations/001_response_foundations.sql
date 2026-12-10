ALTER TABLE resources
  ADD COLUMN IF NOT EXISTS capabilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS availability_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'registry',
  ADD COLUMN IF NOT EXISTS provider_id TEXT,
  ADD COLUMN IF NOT EXISTS source_url TEXT,
  ADD COLUMN IF NOT EXISTS fetched_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS inventory_unit TEXT NOT NULL DEFAULT 'unit';

ALTER TABLE resources DROP CONSTRAINT IF EXISTS resources_status_check;
ALTER TABLE resources ADD CONSTRAINT resources_status_check
  CHECK (status IN ('Available', 'Deployed', 'En Route', 'Limited', 'Active', 'Unverified', 'Unavailable'));

-- Previously imported OSM points identify facilities, not verified deployable stock.
UPDATE resources SET source = 'openstreetmap_overpass', availability_verified = FALSE,
  status = 'Unverified', quantity = 0
WHERE source = 'registry' AND description LIKE 'Live OpenStreetMap Overpass facility%';

ALTER TABLE incidents
  ADD COLUMN IF NOT EXISTS country TEXT CHECK (country IS NULL OR country IN ('IN', 'US')),
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'reported',
  ADD COLUMN IF NOT EXISTS exposed_population NUMERIC CHECK (exposed_population >= 0),
  ADD COLUMN IF NOT EXISTS population_estimate JSONB,
  ADD COLUMN IF NOT EXISTS affected_people_source TEXT NOT NULL DEFAULT 'reported';
-- Preserve legacy counts, whose origin cannot be reliably reconstructed.
UPDATE incidents SET affected_people_source = 'legacy_unverified' WHERE affected_people IS NOT NULL;
ALTER TABLE incidents DROP CONSTRAINT IF EXISTS incidents_type_check;
ALTER TABLE incidents ADD CONSTRAINT incidents_type_check CHECK
  (type IN ('Flood','Fire','Cyclone','Earthquake','Structural','Infrastructure','Shelter','Medical'));
ALTER TABLE protocol_checks ADD COLUMN IF NOT EXISTS jurisdiction TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS resources_provider_identity_idx
  ON resources (source, provider_id) WHERE provider_id IS NOT NULL;

CREATE SEQUENCE IF NOT EXISTS incident_code_seq;
SELECT setval('incident_code_seq', GREATEST(
  (SELECT last_value FROM incident_code_seq),
  COALESCE((SELECT MAX(SUBSTRING(incident_code FROM 5)::bigint) FROM incidents WHERE incident_code ~ '^INC-[0-9]+$'), 0)
), TRUE);
CREATE SEQUENCE IF NOT EXISTS resource_code_seq;
SELECT setval('resource_code_seq', GREATEST(
  (SELECT last_value FROM resource_code_seq),
  COALESCE((SELECT MAX(SUBSTRING(resource_code FROM 5)::bigint) FROM resources WHERE resource_code ~ '^RES-[0-9]+$'), 0)
), TRUE);
