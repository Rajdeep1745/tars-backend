function success(response, data, meta) {
  return response.json(meta ? { data, meta } : { data });
}

function failure(response, status, code, message, fields) {
  return response
    .status(status)
    .json({ error: { code, message, ...(fields ? { fields } : {}) } });
}

module.exports = { success, failure };
