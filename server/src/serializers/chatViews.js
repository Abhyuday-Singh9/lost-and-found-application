// Allowlist views for chat + notifications. Nobody is identified by id or email: only by alias and role.
function chatMessage(row, { finderId, claimantId }) {
  const system = row.type === 'system';
  return {
    id: Number(row.id),
    type: row.type,
    sender_role: system ? null : row.sender_id === finderId ? 'finder' : row.sender_id === claimantId ? 'claimant' : null,
    sender_alias: system ? null : row.sender_alias,
    body: row.body,
    created_at: row.created_at,
    read_at: row.read_at,
  };
}

const parseJson = (v) => (v && typeof v === 'string' ? JSON.parse(v) : v || null);

function notificationView(row) {
  return {
    id: Number(row.id),
    type: row.type,
    title: row.title,
    body: row.body,
    data: parseJson(row.data_json),
    read: Boolean(row.read_at),
    created_at: row.created_at,
  };
}

module.exports = { chatMessage, notificationView };
