-- Link operational views to the exact assistant run that produced their artifacts.
ALTER TABLE route_plans ADD COLUMN IF NOT EXISTS response_run_id UUID REFERENCES response_runs(id) ON DELETE SET NULL;
ALTER TABLE situation_reports ADD COLUMN IF NOT EXISTS response_run_id UUID REFERENCES response_runs(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS route_plans_response_run_idx ON route_plans(response_run_id);
CREATE UNIQUE INDEX IF NOT EXISTS situation_reports_response_run_idx ON situation_reports(response_run_id) WHERE response_run_id IS NOT NULL;
