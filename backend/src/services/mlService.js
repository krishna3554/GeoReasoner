const { callMlJson, callMlMultipart } = require("../config/mlClient");

async function callMl(path, payload) {
  return callMlJson(path, payload);
}

module.exports = { callMl, callMlMultipart };
