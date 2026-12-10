const CAPABILITIES = [["fire_response", "Fire response"], ["water_rescue", "Water rescue"], ["medical_transport", "Medical transport"], ["medical_care", "Medical care"], ["search_rescue", "Search and rescue"], ["shelter", "Shelter"], ["supplies", "Relief supplies"], ["engineering", "Engineering"]];

export default function ResourceCapabilityFields({ capabilities = [], onCapabilitiesChange, inventoryUnit, onUnitChange, verified, onVerifiedChange }) {
  return <fieldset className="resource-capability-fields"><legend>Capabilities and inventory verification</legend>
    <div className="resource-capability-options">{CAPABILITIES.map(([value, label]) => <label key={value}><input type="checkbox" checked={capabilities.includes(value)} onChange={(event) => onCapabilitiesChange(event.target.checked ? [...capabilities, value] : capabilities.filter((item) => item !== value))} />{label}</label>)}</div>
    <label className="resource-inventory-unit">Inventory unit<input value={inventoryUnit || ""} onChange={(event) => onUnitChange(event.target.value)} placeholder="e.g. team, vehicle, bed, kit" maxLength={40} /></label>
    <label className="resource-verification-check"><input type="checkbox" checked={Boolean(verified)} onChange={(event) => onVerifiedChange(event.target.checked)} />I confirmed current availability and the recorded quantity.</label>
    <p>Mapped facilities alone do not verify operational capacity. The assistant applies allocations only from verified inventory with matching capabilities and a reachable route.</p>
  </fieldset>;
}
