// Job: reports that ran past their `expires_at` (60 days found / 90 days lost, set at creation) become `expired`.
// Only OPEN reports (`active`) are expired. An item with a claim in flight (claim_pending / verified / handover_pending)
// is left alone: when that claim ends the item reopens as `active` and the next run expires it. This way a claimant
// in the middle of a verification or a handover is never pulled out from under.
const { db } = require('../db/knex');
const C = require('../config/constants');
const { transitionItem } = require('./itemStatus');
const notifications = require('./notificationsService');
const logger = require('../utils/logger');

/** Returns how many reports were expired. Idempotent and safe to run from several instances at once. */
async function expireStaleItems(now = new Date()) {
  const ids = await db('items').where('status', 'active').where('expires_at', '<', now).orderBy('expires_at').limit(C.ITEM_EXPIRE_BATCH).pluck('id');
  let expired = 0;
  for (const id of ids) {
    let ownerId = null;
    const done = await db.transaction(async (trx) => {
      // Re-check under the row lock: a claim may have just been submitted, or someone else expired it already.
      const row = await trx('items').where({ id }).forUpdate().first('status', 'expires_at', 'user_id');
      if (!row || row.status !== 'active' || new Date(row.expires_at) >= now) return false;
      ownerId = row.user_id;
      await transitionItem(trx, id, 'expired', null, 'Report expired');
      return true;
    });
    if (!done) continue;
    expired += 1;
    try {
      // Generic wording like every notification: nothing about the item itself.
      await notifications.notify(ownerId, {
        type: 'item.expired',
        title: 'Your report expired',
        body: 'A report you posted ran out of time and was taken down. You can post it again if it is still relevant.',
        data: { item_id: id },
      });
    } catch (err) {
      logger.warn({ err: err.message }, 'item expiry notification failed'); // the expiry itself already happened
    }
  }
  return expired;
}

module.exports = { expireStaleItems };
