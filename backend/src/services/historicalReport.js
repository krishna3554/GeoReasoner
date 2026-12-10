// A deterministic evidence digest, explicitly not an LLM or an agency-issued report.
function buildHistoricalReport(payload) {
  const incident = payload.official_records;
  const facts = incident.report_facts || [];
  const assessments = payload.damage_summary?.assessments || [];
  const deployments = payload.documented_deployments || [];
  const lines = [
    `HISTORICAL CASE REVIEW — ${incident.title}`,
    `Event date: ${new Date(incident.occurred_at).toISOString().slice(0, 10)}. Not an active emergency or dispatch order.`,
    incident.description,
    ...facts.map(fact => `${fact.label}: ${fact.value} ${fact.unit}. Scope: ${fact.scope}. Source: ${fact.source_url}`),
    `Satellite assessments: ${assessments.length}. These are new model runs on historical imagery, not official incident-wide loss estimates.`,
    ...assessments.map(item => {
      const prediction = item.image_pair_prediction;
      const result = prediction ? `${prediction.damage_class || prediction.dominant_damage_class || 'See assessment'} (model confidence ${prediction.confidence ?? 'not supplied'})`
        : `${item.dominant_damage_class} (aggregate model confidence ${item.model_confidence ?? 'not supplied'}), ${item.features_assessed} model features; class counts ${JSON.stringify(item.counts_by_damage_class)}`;
      const reference = item.reference_annotations;
      const benchmark = reference ? ` Independent xBD human labels: ${reference.total_labeled_buildings} buildings; ${JSON.stringify(reference.counts_by_damage_class)}. ${reference.note} Source: ${reference.source_url}` : '';
      return `Analysis ${item.analysis_id}: ${item.geometry_source}; ${result}. ${item.warning || ''} ${item.historical_caveat || ''}${benchmark}`;
    }),
    `Documented historical deployments: ${deployments.length}. No current inventory was created or dispatched.`,
    ...deployments.map(item => `${item.deployed_on}: ${item.quantity} ${item.unit} — ${item.resource_name}, ${item.organization}; ${item.location}. ${item.mission} Source: ${item.source_url}`),
    ...(!deployments.length ? ['No deployment quantities were established from the selected source; this does not mean no resources responded.'] : []),
  ];
  return {
    situation_summary: lines.join('\n\n'),
    recommended_actions: [
      { priority: 1, action: 'Review the official reports and their geographic scope.', rationale: 'Regional losses and deployments cannot be assigned to a single image tile.' },
      { priority: 2, action: 'Validate satellite predictions against independent observations.', rationale: 'Model confidence is not field confirmation; current OSM footprints can differ from the historical building stock.' },
      { priority: 3, action: 'For any new emergency, obtain current incident and inventory verification.', rationale: 'Archived deployments are evidence of past activity, not present availability or a dispatch recommendation.' },
    ],
    confidence_caveats: 'Source-linked historical evidence digest, generated without an LLM. Not an agency-issued situation report. Resolved is an archival app classification, not an inferred official closure date. Unknown affected population remains unknown. No historical road clearance, routes, current resource stock, or tile-level casualties are inferred.',
  };
}
module.exports = { buildHistoricalReport };
