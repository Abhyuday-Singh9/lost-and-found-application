const add = (trx, { actor_id = null, action, entity, entity_id = null, ip = null, meta = null }) =>
  trx('audit_logs').insert({
    actor_id,
    action,
    entity,
    entity_id: entity_id ? String(entity_id) : null,
    ip,
    meta_json: meta ? JSON.stringify(meta) : null,
  });

module.exports = { add };
