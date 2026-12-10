export const DAMAGE_CLASS_COLORS = {
  "no-damage": "#4F7A5E",
  "minor-damage": "#C99A2E",
  "major-damage": "#C4591F",
  destroyed: "#9B2E1F",
};

export const CERTAINTY_META = {
  confirmed: {
    label: "confirmed",
    badgeClass: "certainty-badge certainty-confirmed",
    cardClass: "certainty-card-confirmed",
    dashArray: undefined,
    fillOpacity: 0.72,
    lineOpacity: 0.95,
  },
  likely: {
    label: "likely",
    badgeClass: "certainty-badge certainty-likely",
    cardClass: "certainty-card-likely",
    dashArray: "8 6",
    fillOpacity: 0.55,
    lineOpacity: 0.55,
  },
  unknown: {
    label: "unknown",
    badgeClass: "certainty-badge certainty-unknown",
    cardClass: "certainty-card-unknown",
    dashArray: "2 5",
    fillOpacity: 0.25,
    lineOpacity: 0.65,
  },
};

export function resolveCertainty(certainty, confidence) {
  if (certainty && CERTAINTY_META[certainty]) {
    return certainty;
  }
  if (confidence !== undefined && confidence !== null) {
    const val = Number(confidence);
    const norm = val > 1 ? val / 100 : val;
    if (norm >= 0.75) return "confirmed";
    if (norm >= 0.45) return "likely";
  }
  return "unknown";
}

export function getCertaintyMeta(certainty, confidence) {
  const tier = resolveCertainty(certainty, confidence);
  return {
    tier,
    ...CERTAINTY_META[tier],
  };
}

export function getModelConfidenceMeta(certainty, confidence) {
  const meta = getCertaintyMeta(certainty, confidence);
  return { ...meta, label: { confirmed: "High model confidence", likely: "Medium model confidence", unknown: "Low / unknown model confidence" }[meta.tier] };
}

export function getGeoJsonFeatureStyle(feature) {
  const props = feature?.properties || {};
  const color = DAMAGE_CLASS_COLORS[props.damage_class] || "#6F6B63";
  const meta = getCertaintyMeta(props.certainty, props.confidence);

  return {
    color,
    fillColor: color,
    weight: meta.tier === "confirmed" ? 2 : 1.5,
    opacity: meta.tier === "likely" ? 0.55 : 0.9,
    fillOpacity: meta.fillOpacity,
    dashArray: meta.dashArray,
    className: `leaflet-certainty-${meta.tier}`,
  };
}
