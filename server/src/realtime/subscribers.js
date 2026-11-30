// Turns committed claim events into: a system line in the chat, a refresh hint for open UIs, and notifications.
const { db } = require('../db/knex');
const { claimEvents } = require('../services/claimStatus');
const { forClaimEvent } = require('../services/notificationRules');
const notifications = require('../services/notificationsService');
const claimsRepo = require('../repositories/claimsRepository');
const messagesRepo = require('../repositories/messagesRepository');
const { chatMessage } = require('../serializers/chatViews');
const hub = require('./hub');
const logger = require('../utils/logger');

const pending = new Set();
let registered = false;
let listener = null;

async function onClaimEvent(e) {
  const { notifications: toSend, system } = forClaimEvent(e);

  if (system) {
    const conv = await claimsRepo.findConversationByClaim(e.claimId);
    if (conv) {
      const id = await messagesRepo.insert(db, { conversation_id: conv.id, sender_id: system.senderId, body: system.text, type: 'system' });
      const message = chatMessage(await messagesRepo.findById(id), { finderId: e.finderId, claimantId: e.claimantId });
      hub.emitToClaim(e.claimId, 'message:new', { claim_id: e.claimId, message });
    }
  }

  if (e.to) {
    // A failed first-stage attempt is invisible to the finder, so only the claimant's screen is nudged.
    const audience = e.type === 'claim.auto_failed' ? [e.claimantId] : [e.finderId, e.claimantId];
    for (const uid of audience.filter(Boolean)) hub.emitToUser(uid, 'claim:updated', { claim_id: e.claimId, status: e.to });
  }

  for (const n of toSend) await notifications.notify(n.userId, n);
}

function registerSubscribers() {
  if (registered) return;
  registered = true;
  listener = (e) => {
    const p = onClaimEvent(e)
      .catch((err) => logger.error({ err: err.message, type: e.type }, 'claim event handler failed')) // never PII
      .finally(() => pending.delete(p));
    pending.add(p);
  };
  claimEvents.on('event', listener);
}

function unregisterSubscribers() {
  if (listener) claimEvents.off('event', listener);
  listener = null;
  registered = false;
}

/** Resolves when every in-flight handler has finished (tests and graceful shutdown). */
async function idle() {
  while (pending.size) await Promise.allSettled([...pending]);
}

module.exports = { registerSubscribers, unregisterSubscribers, idle };
