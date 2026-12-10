-- Durable conversations, evidence snapshots, jobs, and incident event history.
CREATE TABLE IF NOT EXISTS response_sessions (
        id UUID PRIMARY KEY, owner_id TEXT NOT NULL, incident_id TEXT, title TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS response_messages (
        id UUID PRIMARY KEY, session_id UUID NOT NULL REFERENCES response_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')), content TEXT NOT NULL,
        metadata JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS response_runs (
        id UUID PRIMARY KEY, session_id UUID NOT NULL REFERENCES response_sessions(id) ON DELETE CASCADE,
        owner_id TEXT NOT NULL, incident_id TEXT, request_key TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued', stage TEXT NOT NULL DEFAULT 'queued',
        input JSONB NOT NULL, steps JSONB NOT NULL DEFAULT '[]', plan JSONB, error TEXT,
        attempts INTEGER NOT NULL DEFAULT 0, lease_until TIMESTAMPTZ, applied_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(session_id, request_key)
      );
      CREATE TABLE IF NOT EXISTS incident_events (
        id BIGSERIAL PRIMARY KEY, incident_id TEXT NOT NULL, event_type TEXT NOT NULL,
        message TEXT NOT NULL, source TEXT NOT NULL, actor_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS response_sessions_owner_idx ON response_sessions(owner_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS response_runs_queue_idx ON response_runs(status, created_at);
      CREATE INDEX IF NOT EXISTS incident_events_incident_idx ON incident_events(incident_id, created_at DESC);
