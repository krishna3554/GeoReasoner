// Empty-database foundation. Existing tables and operational records are left intact.
async function bootstrapCore(database) {
  await database.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('ADMIN','INCIDENT_COMMANDER','RESPONSE_TEAM','ANALYST','VIEWER')),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS incidents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), incident_code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL, type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'LOW' CHECK (severity IN ('HIGH','MEDIUM','LOW')),
      status TEXT NOT NULL DEFAULT 'Active', location TEXT NOT NULL,
      latitude DOUBLE PRECISION, longitude DOUBLE PRECISION, description TEXT,
      confidence NUMERIC, affected_people INTEGER CHECK (affected_people >= 0),
      assigned_unit TEXT NOT NULL DEFAULT 'Unassigned', image_url TEXT,
      ai_damage_level TEXT, ai_recommendation TEXT,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS resources (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), resource_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, category TEXT NOT NULL CHECK (category IN ('Rescue Teams','Vehicles','Supplies','Shelters')),
      type TEXT NOT NULL, location TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Available',
      quantity INTEGER NOT NULL CHECK (quantity >= 0), description TEXT,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS resource_assignments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      resource_id UUID NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      status TEXT NOT NULL DEFAULT 'Assigned' CHECK (status IN ('Assigned','Dispatched','Completed','Cancelled')),
      assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
      assigned_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, completed_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS incident_insights (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      insight TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS resource_assignments_resource_idx ON resource_assignments(resource_id, status);
    CREATE INDEX IF NOT EXISTS resource_assignments_incident_idx ON resource_assignments(incident_id, assigned_at DESC);
    CREATE INDEX IF NOT EXISTS incident_insights_incident_idx ON incident_insights(incident_id, created_at);
  `);
}

module.exports = { bootstrapCore };
