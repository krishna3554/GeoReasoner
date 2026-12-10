const pool = require("./database");
const { runMigrations } = require("./migrations");
const { bootstrapCore } = require("./bootstrapCore");

let initialized = false;
let initializationPromise = null;

async function initializeMlTables() {
  if (initialized) return;
  await bootstrapCore(pool);
  await pool.query("ALTER TABLE resources ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION, ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION");


  await pool.query(`
    CREATE TABLE IF NOT EXISTS damage_analyses (
      id SERIAL PRIMARY KEY,
      analysis_code VARCHAR(32) UNIQUE NOT NULL,
      title TEXT NOT NULL,
      location TEXT NOT NULL,
      hazard_type VARCHAR(32) NOT NULL DEFAULT 'unknown',
      bbox JSONB NOT NULL,
      pre_image_url TEXT,
      post_image_url TEXT,
      geojson JSONB NOT NULL,
      summary JSONB NOT NULL,
      rescue_plan JSONB,
      dominant_damage_class VARCHAR(32) NOT NULL,
      confidence NUMERIC(5, 4) NOT NULL,
      certainty VARCHAR(16) NOT NULL,
      buildings_count INTEGER NOT NULL DEFAULT 0,
      affected_people INTEGER NOT NULL DEFAULT 0,
      incident_id TEXT NULL,
      created_by TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS route_plans (
      id SERIAL PRIMARY KEY,
      route_code VARCHAR(32) UNIQUE NOT NULL,
      name TEXT NOT NULL,
      source TEXT NOT NULL,
      destination TEXT NOT NULL,
      start_lat DOUBLE PRECISION NOT NULL,
      start_lon DOUBLE PRECISION NOT NULL,
      end_lat DOUBLE PRECISION NOT NULL,
      end_lon DOUBLE PRECISION NOT NULL,
      distance_km DOUBLE PRECISION,
      eta_minutes INTEGER,
      status VARCHAR(32) NOT NULL DEFAULT 'Active',
      priority VARCHAR(32) NOT NULL DEFAULT 'High',
      road_status VARCHAR(32) NOT NULL DEFAULT 'Clear',
      certainty VARCHAR(16) NOT NULL DEFAULT 'unknown',
      confidence NUMERIC(5, 4) NOT NULL DEFAULT 0,
      algorithm VARCHAR(32) NOT NULL DEFAULT 'astar',
      coordinates JSONB NOT NULL DEFAULT '[]'::jsonb,
      geojson JSONB,
      description TEXT,
      recommendation TEXT,
      incident_id TEXT NULL,
      created_by TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS allocation_runs (
      id SERIAL PRIMARY KEY,
      solver_used VARCHAR(64) NOT NULL,
      assignments JSONB NOT NULL,
      unassigned_incidents JSONB NOT NULL DEFAULT '[]'::jsonb,
      total_distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
      certainty VARCHAR(16) NOT NULL DEFAULT 'unknown',
      confidence NUMERIC(5, 4) NOT NULL DEFAULT 0,
      applied BOOLEAN NOT NULL DEFAULT FALSE,
      created_by TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS situation_reports (
      id SERIAL PRIMARY KEY,
      incident_id TEXT NOT NULL,
      structured_input JSONB NOT NULL,
      situation_summary TEXT NOT NULL,
      recommended_actions JSONB NOT NULL,
      confidence_caveats TEXT NOT NULL,
      created_by TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS protocol_checks (
      id SERIAL PRIMARY KEY,
      check_code VARCHAR(32) UNIQUE NOT NULL,
      hazard_type VARCHAR(32) NOT NULL,
      damage_class VARCHAR(32) NOT NULL,
      proposed_action TEXT NOT NULL,
      retrieved_protocols JSONB NOT NULL DEFAULT '[]'::jsonb,
      compliance_status VARCHAR(48) NOT NULL,
      compliance_notes TEXT NOT NULL,
      created_by TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Safely add certainty/confidence columns to resource_assignments if table exists
  try {
    await pool.query(`
      ALTER TABLE resource_assignments
      ADD COLUMN IF NOT EXISTS certainty VARCHAR(16),
      ADD COLUMN IF NOT EXISTS confidence NUMERIC(5, 4);
    `);
  } catch (err) {
    // Ignore if resource_assignments doesn't exist yet in partial setups
  }

  await pool.query("ALTER TABLE damage_analyses ALTER COLUMN affected_people DROP NOT NULL, ALTER COLUMN affected_people DROP DEFAULT");
  await pool.query("ALTER TABLE incidents ALTER COLUMN affected_people DROP NOT NULL, ALTER COLUMN affected_people DROP DEFAULT");
  await runMigrations(pool);
  initialized = true;
}

function ensureMlTables() {
  if (initialized) return Promise.resolve();
  if (!initializationPromise) {
    initializationPromise = initializeMlTables().catch((error) => {
      initializationPromise = null;
      throw error;
    });
  }
  return initializationPromise;
}

module.exports = { ensureMlTables };
