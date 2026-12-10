const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildHistoricalReport } = require('../src/services/historicalReport');
test('Historical digest separates source facts, model cells and unavailable deployment evidence', () => {
  const report = buildHistoricalReport({ official_records: {
    title: 'Source fixture', occurred_at: '2017-10-09T04:45:00Z', description: 'Historical source fact.',
    report_facts: [{ label: 'Reported area', value: 10, unit: 'acres', scope: 'Entire event', source_url: 'https://www.fire.ca.gov/' }],
  }, damage_summary: { assessments: [{ analysis_id: 1, geometry_source: 'grid_fallback', dominant_damage_class: 'major-damage', model_confidence: 0.6, features_assessed: 3, counts_by_damage_class: { 'major-damage': 3 } }] }, documented_deployments: [] });
  assert.match(report.situation_summary, /10 acres. Scope: Entire event/);
  assert.match(report.situation_summary, /3 model features/);
  assert.match(report.situation_summary, /does not mean no resources responded/);
  assert.match(report.situation_summary, /No current inventory was created or dispatched/);
  assert.match(report.confidence_caveats, /not an inferred official closure date/);
});
