// ALLOWLIST serializer. Anything not named here can never reach a public response, even if a
// column is added to the table later. No user_id, no exact coordinates, no notes, no answers.
const publicPhotoUrl = (p) => `/api/uploads/public/${p.path_public}`;

function publicItem(row, ctx = {}) {
  const out = {
    id: row.id,
    type: row.type,
    title: row.title,
    public_description: row.public_description,
    category: { id: row.category_id, name: row.category_name, icon: row.category_icon },
    color: row.color ?? null,
    brand: row.brand ?? null,
    event_at: row.event_at,
    status: row.status,
    is_sensitive: Boolean(row.is_sensitive),
    address_hint: row.address_hint ?? null,
    holding_type: row.holding_type ?? null,
    location: {
      lat: Number(row.public_lat),
      lng: Number(row.public_lng),
      radius_m: Number(row.public_radius_m),
    },
    photos: (ctx.photos || []).map((p) => ({ id: p.id, url: publicPhotoUrl(p) })),
    question_count: ctx.questionCount || 0,
    poster_alias: row.poster_alias,
    created_at: row.created_at,
    expires_at: row.expires_at,
  };
  if (row.distance_km !== undefined && row.distance_km !== null) out.distance_km = Number(row.distance_km);
  return out;
}

module.exports = { publicItem, publicPhotoUrl };
