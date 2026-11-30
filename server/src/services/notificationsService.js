const C = require('../config/constants');
const { env } = require('../config/env');
const repo = require('../repositories/notificationsRepository');
const prefsRepo = require('../repositories/notificationPrefsRepository');
const usersRepo = require('../repositories/usersRepository');
const mail = require('./mailService');
const hub = require('../realtime/hub');
const logger = require('../utils/logger');
const { notificationView } = require('../serializers/chatViews');
const { SlidingWindow } = require('../utils/slidingWindow');
const { inQuietHours } = require('../utils/quietHours');
const { notFound } = require('../utils/errors');

const DEFAULT_PREFS = { in_app: true, email: true, quiet_start: null, quiet_end: null, timezone: null };
const pendingEmails = new Set(); // background email sends (see `deferEmail`); idle() lets tests/shutdown wait for them
const emailThrottle = new SlidingWindow({ limit: 1, windowMs: C.NOTIFY_EMAIL_THROTTLE_MINUTES * 60 * 1000 });

async function getPreferences(userId) {
  const row = await prefsRepo.get(userId);
  return row
    ? { in_app: Boolean(row.in_app), email: Boolean(row.email), quiet_start: row.quiet_start, quiet_end: row.quiet_end, timezone: row.timezone }
    : { ...DEFAULT_PREFS };
}

async function setPreferences(userId, input) {
  await prefsRepo.upsert(userId, input);
  return getPreferences(userId);
}

// Offline fallback. Content is generic on purpose (title + a link); never message text, names or answers.
async function emailFallback(userId, { type, title, data }) {
  const key = `${userId}|${type}|${(data && data.claim_id) || ''}`;
  if (!emailThrottle.hit(key).ok) return;
  const user = await usersRepo.findById(userId);
  if (!user || user.status !== 'active' || !user.email_verified_at) return;
  try {
    await mail.send({
      to: user.email,
      subject: `Lost & Found: ${title}`,
      text: `${title}\n\nOpen the app to see the details:\n${env.WEB_ORIGIN}/notifications\n\nYou can switch email notifications off under Notifications > Settings.\n`,
    });
  } catch (err) {
    logger.warn({ err: err.message, type }, 'notification email failed'); // never break the caller
  }
}

/**
 * Creates the in-app notification (DB + realtime push) and, when the user has no live connection,
 * an email. `dedupe` skips everything if the user already has an unread notification of this type for the same claim
 * (or, when the data carries no claim, the same item).
 * `deferEmail` sends the email in the background instead of awaiting it, so a slow SMTP server can never delay the
 * caller (used by chat sends, whose acknowledgement the client waits for).
 */
async function notify(userId, { type, title, body, data }, { dedupe = false, deferEmail = false, now = new Date() } = {}) {
  const prefs = await getPreferences(userId);
  if (dedupe && data) {
    // One unread notification of this type per claim (chat) or, without a claim, per item (match suggestions).
    const [field, value] = data.claim_id ? ['claim_id', data.claim_id] : data.item_id ? ['item_id', data.item_id] : [null, null];
    if (field && (await repo.findUnreadByData(userId, type, field, value))) return null;
  }

  let created = null;
  if (prefs.in_app) {
    const id = await repo.insert({ user_id: userId, type, title, body, data });
    created = notificationView(await repo.findOwned(userId, id));
    hub.emitToUser(userId, 'notification:new', { notification: created, unread_count: await repo.unreadCount(userId) });
  }
  if (prefs.email && !hub.isOnline(userId) && !inQuietHours(now, prefs)) {
    if (deferEmail) {
      const p = emailFallback(userId, { type, title, data })
        .catch((err) => logger.warn({ err: err.message, type }, 'notification email failed'))
        .finally(() => pendingEmails.delete(p));
      pendingEmails.add(p);
    } else {
      await emailFallback(userId, { type, title, data });
    }
  }
  return created;
}

async function list(user, { afterId, beforeId, limit, unreadOnly }) {
  const rows = await repo.listForUser(user.id, { afterId, beforeId, limit, unreadOnly });
  return { notifications: rows.map(notificationView), unread_count: await repo.unreadCount(user.id) };
}

async function markRead(user, id) {
  const row = await repo.findOwned(user.id, id);
  if (!row) throw notFound('Notification not found.'); // same answer for "missing" and "not yours"
  await repo.markRead(user.id, id);
  const unread = await repo.unreadCount(user.id);
  hub.emitToUser(user.id, 'notification:read', { unread_count: unread });
  return { notification: notificationView(await repo.findOwned(user.id, id)), unread_count: unread };
}

async function markAllRead(user) {
  await repo.markAllRead(user.id);
  hub.emitToUser(user.id, 'notification:read', { unread_count: 0 });
  return { unread_count: 0 };
}

/** Resolves when every background email has finished (tests and graceful shutdown). */
async function idle() {
  while (pendingEmails.size) await Promise.allSettled([...pendingEmails]);
}

module.exports = { idle, notify, list, markRead, markAllRead, getPreferences, setPreferences, _emailThrottle: emailThrottle };
