// Scheduled housekeeping for reports (guide 12.3): expiry reminders, upload/notification cleanup, auto-moderation flags.
// Every function is idempotent and returns small counters (never user data), like the other jobs.
const fs = require('node:fs/promises');
const path = require('node:path');
const { db } = require('../db/knex');
const C = require('../config/constants');
const repo = require('../repositories/maintenanceRepository');
const auditRepo = require('../repositories/auditRepository');
const notifications = require('./notificationsService');
const { dirs } = require('./imageService');
const { maskContactInfo } = require('../utils/contactInfo');
const logger = require('../utils/logger');

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/** One generic reminder per open report that has <= EXPIRY_REMINDER_DAYS left. Returns how many owners were told. */
async function sendExpiryReminders(now = new Date()) {
  const rows = await repo.dueForExpiryReminder(now, new Date(now.getTime() + C.EXPIRY_REMINDER_DAYS * DAY), C.ITEM_EXPIRE_BATCH);
  let sent = 0;
  for (const r of rows) {
    if (!(await repo.markReminded(r.id, now))) continue; // someone else got there first, or the item is no longer open
    sent += 1;
    try {
      await notifications.notify(r.user_id, {
        type: 'item.expiring',
        title: 'A report of yours expires soon',
        body: `One of your reports will be taken down in about ${C.EXPIRY_REMINDER_DAYS} days. Open it if it is still relevant, or post it again afterwards.`,
        data: { item_id: r.id },
      });
    } catch (err) {
      logger.warn({ err: err.message }, 'expiry reminder failed'); // the reminder is recorded; never block the others
    }
  }
  return sent;
}

/** Deletes upload files that no image row points to (older than a day, so uploads in flight are safe). */
async function deleteOrphanFiles(now = new Date()) {
  const { pub, priv } = await repo.referencedFiles();
  const cutoff = now.getTime() - C.CLEANUP_ORPHAN_MIN_AGE_HOURS * HOUR;
  let deleted = 0;
  for (const [dir, known] of [[dirs.public, pub], [dirs.private, priv]]) {
    let names;
    try {
      names = await fs.readdir(dir);
    } catch (err) {
      if (err.code === 'ENOENT') continue; // nothing uploaded yet
      throw err;
    }
    for (const name of names) {
      if (known.has(name)) continue;
      const full = path.join(dir, name); // names come from readdir: no traversal possible
      try {
        const st = await fs.stat(full);
        if (!st.isFile() || st.mtimeMs > cutoff) continue;
        await fs.unlink(full);
        deleted += 1;
      } catch (err) {
        if (err.code !== 'ENOENT') logger.warn({ err: err.message }, 'orphan cleanup: one file failed');
      }
    }
  }
  return deleted;
}

/** Weekly cleanup: orphan files + old notifications. */
async function cleanupStorage(now = new Date()) {
  const files = await deleteOrphanFiles(now);
  const notificationsDeleted = await repo.deleteNotifications({
    readBefore: new Date(now.getTime() - C.CLEANUP_READ_NOTIFICATIONS_DAYS * DAY),
    allBefore: new Date(now.getTime() - C.CLEANUP_ALL_NOTIFICATIONS_DAYS * DAY),
  });
  return { files, notifications: notificationsDeleted };
}

const keywordRegex = (words) => new RegExp(`\\b(?:${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');

/** Pure: which reasons apply to one report's PUBLIC text. */
function textReasons(row, words = C.MODERATION_BANNED_KEYWORDS) {
  const reasons = [];
  const text = [row.title, row.public_description, row.brand].filter(Boolean).join('\n');
  if (words.length && keywordRegex(words).test(text)) reasons.push('banned_keyword');
  if (maskContactInfo(text, { mask: false }).found.length) reasons.push('contact_details_in_public_text'); // guide 3.3: contact info is never exchanged
  return reasons;
}

/**
 * Flags suspicious new reports. A flag is an `item.flagged` audit row (reasons only, never the text); each report is
 * flagged once. Nothing is removed automatically: a moderator decides (Phase 9 adds the UI).
 */
async function autoModerate(now = new Date()) {
  const rows = await repo.recentItems(new Date(now.getTime() - C.MODERATION_WINDOW_HOURS * HOUR), C.MODERATION_BATCH);
  if (!rows.length) return { scanned: 0, flagged: 0 };
  const ids = rows.map((r) => r.id);
  const [already, dups] = await Promise.all([repo.alreadyFlagged(ids).then((a) => new Set(a)), repo.duplicateImagePairs(ids)]);
  const imageReasons = new Map();
  for (const d of dups) {
    const set = imageReasons.get(d.item_id) || new Set();
    set.add(Number(d.same_user) ? 'duplicate_image_same_user' : 'duplicate_image_other_user');
    imageReasons.set(d.item_id, set);
  }
  let flagged = 0;
  for (const row of rows) {
    if (already.has(row.id)) continue;
    const reasons = [...textReasons(row), ...(imageReasons.get(row.id) || [])];
    if (!reasons.length) continue;
    await db.transaction((trx) => auditRepo.add(trx, { action: 'item.flagged', entity: 'item', entity_id: row.id, meta: { reasons } }));
    flagged += 1;
  }
  return { scanned: rows.length, flagged };
}

module.exports = { sendExpiryReminders, cleanupStorage, deleteOrphanFiles, autoModerate, textReasons };
