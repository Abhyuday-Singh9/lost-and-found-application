const { db } = require('../db/knex');
const itemsRepo = require('../repositories/itemsRepository');
const claimsRepo = require('../repositories/claimsRepository');
const historyRepo = require('../repositories/historyRepository');
const { buildTimeline } = require('../serializers/timeline');
const { notFound } = require('../utils/errors');

// A claimant may follow the item's progress once their claim is a real one (not auto-failed/declined/withdrawn).
const FOLLOWING = ['under_review', 'chat_open', 'approved', 'handover_pending', 'completed'];

async function getTimeline(itemId, user) {
  const item = await itemsRepo.findOwnerId(itemId);
  if (!item) throw notFound('Item not found.');

  let viewer = null;
  let claimCreatedAt = null;
  if (item.user_id === user.id || user.role === 'admin') {
    viewer = 'owner';
  } else {
    const mine = (await claimsRepo.priorForUser(db, itemId, user.id)).find((c) => FOLLOWING.includes(c.status)); // newest first
    if (mine) { viewer = 'claimant'; claimCreatedAt = mine.created_at; }
  }
  if (!viewer) throw notFound('Item not found.'); // same answer as a missing item
  const rows = await historyRepo.listForItem(itemId);
  return { item_id: itemId, ...buildTimeline({ rows, item, viewer, claimCreatedAt }) };
}

module.exports = { getTimeline };
