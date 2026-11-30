const { db } = require('../db/knex');
const { bboxForRadius } = require('../services/geo');

// Explicit column lists: SELECT * never reaches a serializer. `location` (raw POINT blob) and
// `embedding` are never selected.
const PUBLIC_COLUMNS = [
  'i.id', 'i.type', 'i.user_id', 'i.category_id', 'i.title', 'i.public_description', 'i.color',
  'i.brand', 'i.event_at', 'i.public_lat', 'i.public_lng', 'i.public_radius_m', 'i.address_hint',
  'i.is_sensitive', 'i.status', 'i.holding_type', 'i.expires_at', 'i.created_at',
];
const OWNER_EXTRA = ['i.private_notes_enc', 'i.exact_lat', 'i.exact_lng'];

// Haversine on the FUZZED public coordinates (never the exact ones), so ordering/filtering
// cannot be used to triangulate the real spot.
const HAV_SQL =
  '6371 * 2 * ASIN(LEAST(1, SQRT(POW(SIN(RADIANS(i.public_lat - ?) / 2), 2) + ' +
  'COS(RADIANS(?)) * COS(RADIANS(i.public_lat)) * POW(SIN(RADIANS(i.public_lng - ?) / 2), 2))))';
const havBindings = (lat, lng) => [lat, lat, lng];

const escapeLike = (s) => s.replace(/[\\%_]/g, (m) => `\\${m}`);
const useFulltext = (q) => q.length >= 3;
const MATCH_SQL = 'MATCH(i.title, i.public_description, i.brand) AGAINST (? IN NATURAL LANGUAGE MODE)';

async function insertItem(trx, row) {
  const { lat, lng, ...rest } = row;
  await trx('items').insert({
    ...rest,
    // Explicit axis order: input is WKT "POINT(lng lat)". Parameterised; lat/lng are validated numbers.
    location: trx.raw("ST_PointFromText(?, 4326, 'axis-order=long-lat')", [`POINT(${lng} ${lat})`]),
  });
}

/** Locks the row for an edit. Returns the columns the edit rules need. */
const lockForEdit = (trx, id) =>
  trx('items').where({ id }).forUpdate().first('id', 'user_id', 'type', 'status', 'is_sensitive', 'title', 'public_description', 'event_at');
/** `fields` holds plain columns; `point` (optional) = { lat, lng } also rewrites the exact POINT. */
async function updateItem(trx, id, fields, point = null) {
  const patch = { ...fields };
  if (point) {
    patch.location = trx.raw("ST_PointFromText(?, 4326, 'axis-order=long-lat')", [`POINT(${point.lng} ${point.lat})`]);
  }
  await trx('items').where({ id }).update(patch);
}

function joined(qb) {
  return qb
    .join('categories as c', 'c.id', 'i.category_id')
    .join('users as u', 'u.id', 'i.user_id')
    .select('c.name as category_name', 'c.icon as category_icon', 'u.alias as poster_alias');
}

const findPublicRow = (id) => joined(db('items as i')).where('i.id', id).first(PUBLIC_COLUMNS);
const findOwnerRow = (id) => joined(db('items as i')).where('i.id', id).first([...PUBLIC_COLUMNS, ...OWNER_EXTRA]);
// Public rows for several ids at once (match lists). Only the given public statuses, and never an item past its expiry.
const findPublicRowsByIds = (ids, { statuses, now }) =>
  ids.length
    ? joined(db('items as i')).whereIn('i.id', ids).whereIn('i.status', statuses).where('i.expires_at', '>', now).select(PUBLIC_COLUMNS)
    : Promise.resolve([]);
const findOwnerId = (id) => db('items').where({ id }).first('id', 'user_id', 'status', 'is_sensitive', 'type');

function applyFilters(qb, f) {
  qb.whereIn('i.status', f.statuses);
  if (f.type) qb.where('i.type', f.type);
  if (f.category) qb.where('i.category_id', f.category);
  if (f.color) qb.where('i.color', f.color); // *_unicode_ci => case-insensitive equality
  if (f.brand) qb.where('i.brand', f.brand);
  if (f.date_from) qb.where('i.event_at', '>=', f.date_from);
  if (f.date_to) qb.where('i.event_at', '<=', f.date_to);
  if (f.q) {
    if (useFulltext(f.q)) {
      qb.whereRaw(MATCH_SQL, [f.q]);
    } else {
      const p = `%${escapeLike(f.q)}%`;
      qb.whereRaw('(i.title LIKE ? OR i.public_description LIKE ? OR i.brand LIKE ?)', [p, p, p]);
    }
  }
  if (f.lat !== undefined && f.radius_km !== undefined) {
    const b = bboxForRadius(f.lat, f.lng, f.radius_km);
    qb.whereBetween('i.public_lat', [b.minLat, b.maxLat]); // can use idx_items_geo
    if (!b.crossesAntimeridian) qb.whereBetween('i.public_lng', [b.minLng, b.maxLng]);
    qb.whereRaw(`${HAV_SQL} <= ?`, [...havBindings(f.lat, f.lng), f.radius_km]);
  }
  return qb;
}

function buildSearchQuery(f) {
  const qb = joined(applyFilters(db('items as i'), f)).select(PUBLIC_COLUMNS);
  const hasGeo = f.lat !== undefined;
  if (hasGeo) qb.select(db.raw(`ROUND(${HAV_SQL}, 2) AS distance_km`, havBindings(f.lat, f.lng)));
  const relevance = f.q && useFulltext(f.q);
  if (relevance) qb.select(db.raw(`${MATCH_SQL} AS relevance`, [f.q]));

  if (f.sort === 'nearest' && hasGeo) qb.orderByRaw('distance_km ASC, i.created_at DESC');
  else if (f.sort === 'relevance' && relevance) qb.orderByRaw('relevance DESC, i.created_at DESC');
  else qb.orderBy([{ column: 'i.created_at', order: 'desc' }, { column: 'i.id', order: 'asc' }]);

  return qb.limit(f.limit).offset((f.page - 1) * f.limit);
}

async function search(f) {
  const total = Number((await applyFilters(db('items as i'), f).count({ n: 'i.id' }).first()).n);
  const rows = await buildSearchQuery(f);
  return { rows, total };
}

// Used by tests / docs: proves which indexes the optimiser can use.
async function explainSearch(f) {
  const { sql, bindings } = buildSearchQuery(f).toSQL();
  const [rows] = await db.raw(`EXPLAIN ${sql}`, bindings);
  return rows;
}

async function mapPoints({ bbox, type, category, statuses, limit }) {
  const qb = db('items as i')
    .whereIn('i.status', statuses)
    .whereBetween('i.public_lat', [bbox.minLat, bbox.maxLat])
    .whereBetween('i.public_lng', [bbox.minLng, bbox.maxLng]);
  if (type) qb.where('i.type', type);
  if (category) qb.where('i.category_id', category);
  return qb
    .orderBy('i.created_at', 'desc')
    .limit(limit + 1) // +1 lets the caller flag truncation
    .select('i.id', 'i.type', 'i.title', 'i.category_id', 'i.public_lat', 'i.public_lng', 'i.public_radius_m', 'i.event_at');
}

const listMine = (userId) =>
  joined(db('items as i')).where('i.user_id', userId).orderBy('i.created_at', 'desc').limit(200).select(PUBLIC_COLUMNS);

module.exports = {
  insertItem,
  lockForEdit,
  updateItem,
  findPublicRow,
  findPublicRowsByIds,
  findOwnerRow,
  findOwnerId,
  search,
  buildSearchQuery,
  explainSearch,
  mapPoints,
  listMine,
};
