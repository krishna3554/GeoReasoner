async function nextOperationalCode(client, entity) {
  const definitions = { incident: ["incident_code_seq", "INC"], resource: ["resource_code_seq", "RES"] };
  const definition = definitions[entity];
  if (!definition) throw new Error("Unsupported operational code type");
  const result = await client.query("SELECT nextval($1::regclass) AS value", [definition[0]]);
  return `${definition[1]}-${String(result.rows[0].value).padStart(3, "0")}`;
}
module.exports = { nextOperationalCode };
