const imagesRepo = require('../repositories/imagesRepository');
const questionsRepo = require('../repositories/questionsRepository');
const { publicItem } = require('../serializers/publicItem');

/** Public rows (explicit column list, see itemsRepository) -> allowlisted public items with photos and question counts. */
async function hydratePublic(rows) {
  const ids = rows.map((r) => r.id);
  const [photos, counts] = await Promise.all([imagesRepo.listPublicForItems(ids), questionsRepo.countForItems(ids)]);
  const byItem = new Map();
  for (const p of photos) (byItem.get(p.item_id) || byItem.set(p.item_id, []).get(p.item_id)).push(p);
  return rows.map((r) => publicItem(r, { photos: byItem.get(r.id) || [], questionCount: counts.get(r.id) || 0 }));
}

module.exports = { hydratePublic };
