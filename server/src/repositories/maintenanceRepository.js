const { db } = require('../db/knex');

// ---- expiry reminders
/** Open reports expiring within the window that have not been reminded yet. */
const dueForExpiryReminder = (now, until, limit) =>
  db('items').where('status', 'active').where('expires_at', '>', now).where('expires_at', '<=', until).whereNull('expiry_reminded_at')
    .orderBy('expires_at').limit(limit).select('id', 'user_id');
/** Marks the reminder as sent. Returns 1 only for the run that wins the race (several instances, or a retry). */
const markReminded = (id, now) => db('items').where({ id }).whereNull('expiry_reminded_at').where('status', 'active').update({ expiry_reminded_at: now });

// ---- storage cleanup
const referencedFiles = async () => {
  const rows = await db('item_images').select('path_public', 'path_private');
  const pub = new Set();
  const priv = new Set();
  for (const r of rows) {
    if (r.path_public) pub.add(r.path_public);
    if (r.path_private) priv.add(r.path_private);
  }
  return { pub, priv };
};
const deleteNotifications = async ({ readBefore, allBefore }) => {
  const a = await db('notifications').whereNotNull('read_at').where('created_at', '<', readBefore).del();
  const b = await db('notifications').where('created_at', '<', allBefore).del();
  return a + b;
};

// ---- auto-moderation
const recentItems = (since, limit) =>
  db('items').whereIn('status', ['active', 'claim_pending']).where('created_at', '>=', since).orderBy('created_at', 'desc').limit(limit)
    .select('id', 'user_id', 'title', 'public_description', 'brand');
/** Images of the given items that share a perceptual hash with an image on ANOTHER item. */
const duplicateImagePairs = (itemIds) =>
  itemIds.length
    ? db('item_images as a')
        .join('item_images as b', function join() {
          this.on('a.phash', 'b.phash').andOn('a.item_id', '<>', 'b.item_id');
        })
        .join('items as ia', 'ia.id', 'a.item_id')
        .join('items as ib', 'ib.id', 'b.item_id')
        .whereIn('a.item_id', itemIds)
        .whereNotNull('a.phash')
        .whereNotIn('ib.status', ['removed', 'draft'])
        .select('a.item_id as item_id', db.raw('(ia.user_id = ib.user_id) AS same_user'))
    : Promise.resolve([]);
const alreadyFlagged = (itemIds) =>
  itemIds.length ? db('audit_logs').where({ action: 'item.flagged', entity: 'item' }).whereIn('entity_id', itemIds).pluck('entity_id') : Promise.resolve([]);

module.exports = { dueForExpiryReminder, markReminded, referencedFiles, deleteNotifications, recentItems, duplicateImagePairs, alreadyFlagged };
