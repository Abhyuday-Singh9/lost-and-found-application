const C = require('../config/constants');
const { env } = require('../config/env');
const { db } = require('../db/knex');
const claimsRepo = require('../repositories/claimsRepository');
const messagesRepo = require('../repositories/messagesRepository');
const hub = require('../realtime/hub');
const notifications = require('./notificationsService');
const { chatMessage } = require('../serializers/chatViews');
const { sanitizeBody, maskContactInfo } = require('../utils/contactInfo');
const { SlidingWindow } = require('../utils/slidingWindow');
const { AppError, badRequest, forbidden, notFound, conflict } = require('../utils/errors');

const HOUR = 3600 * 1000;
const sendWindow = new SlidingWindow({ limit: C.CHAT_MESSAGES_PER_MINUTE, windowMs: 60 * 1000 });
const SENDABLE_CLAIM_STATUSES = ['chat_open', 'approved', 'handover_pending'];

/** Resolves the caller's role on a claim. Strangers (and admins, for now) get the same 404 as a missing claim. */
async function resolveParty(claimId, user) {
  const row = await claimsRepo.findDetail(claimId);
  const role = row ? (user.id === row.finder_id ? 'finder' : user.id === row.claimant_id ? 'claimant' : null) : null;
  if (!role) throw notFound('Claim not found.');
  return { row, role, ids: { finderId: row.finder_id, claimantId: row.claimant_id } };
}

async function conversationOr409(claimId) {
  const conv = await claimsRepo.findConversationByClaim(claimId);
  if (!conv) throw conflict('The finder has not opened a chat for this claim yet.', 'CHAT_NOT_OPEN');
  return conv;
}

// REST enforces this in middleware; the socket layer calls the service directly, so the service enforces it too.
function assertVerified(user) {
  if (!user.email_verified_at) throw forbidden('Please verify your email first.', 'EMAIL_NOT_VERIFIED');
}

/** Used by the socket layer before a socket may join `claim:{id}`. */
async function assertCanJoin(claimId, user) {
  const { role } = await resolveParty(claimId, user);
  const conv = await claimsRepo.findConversationByClaim(claimId);
  return { role, conversation_status: conv ? conv.status : null, last_message_id: conv ? await messagesRepo.latestId(conv.id) : 0 };
}

async function listMessages(claimId, user, { afterId, beforeId, limit }) {
  const { ids, role } = await resolveParty(claimId, user);
  const conv = await claimsRepo.findConversationByClaim(claimId);
  if (!conv) return { role, conversation_status: null, messages: [], has_more_before: false };
  const { rows, hasMoreBefore } = await messagesRepo.list(conv.id, { afterId, beforeId, limit });
  return { role, conversation_status: conv.status, messages: rows.map((r) => chatMessage(r, ids)), has_more_before: hasMoreBefore };
}

async function sendMessage(claimId, user, { body }) {
  assertVerified(user);
  if (env.RATE_LIMIT_ENABLED) {
    const hit = sendWindow.hit(user.id);
    if (!hit.ok) throw new AppError(429, 'RATE_LIMITED', 'You are sending messages too quickly. Please slow down.', { retry_after_ms: hit.retryAfterMs });
  }
  const { row, ids, role } = await resolveParty(claimId, user);
  const conv = await conversationOr409(claimId);
  if (conv.status !== 'open' || !SENDABLE_CLAIM_STATUSES.includes(row.status)) throw conflict('This chat is closed.', 'CHAT_CLOSED');
  if (row.status === 'chat_open' && new Date(conv.created_at).getTime() + C.CLAIM_CHAT_HOURS * HOUR < Date.now()) {
    throw conflict('The time for follow-up questions has run out.', 'CHAT_EXPIRED');
  }

  const clean = sanitizeBody(body);
  if (!clean) throw badRequest('Message cannot be empty.', 'EMPTY_MESSAGE');
  if (clean.length > C.CHAT_MAX_BODY_CHARS) throw badRequest('Message is too long.', 'MESSAGE_TOO_LONG');
  const { text, found } = maskContactInfo(clean, { mask: C.CHAT_MASK_CONTACT_INFO });

  const id = await messagesRepo.insert(db, { conversation_id: conv.id, sender_id: user.id, body: text, type: 'text' });
  const message = chatMessage(await messagesRepo.findById(id), ids);

  hub.emitToClaim(claimId, 'message:new', { claim_id: claimId, message });

  const otherId = role === 'finder' ? ids.claimantId : ids.finderId;
  if (!hub.isViewingClaim(otherId, claimId)) {
    try {
      await notifications.notify(
        otherId,
        { type: 'chat.message', title: 'New message', body: 'You have a new message about a claim.', data: { claim_id: claimId, item_id: row.item_id } },
        { dedupe: true, deferEmail: true }, // never let email latency delay the sender's ack
      );
    } catch {
      /* the message is already saved and delivered; a notification failure must not fail the send */
    }
  }
  return { message, warnings: found, masked: C.CHAT_MASK_CONTACT_INFO && found.length > 0 };
}

async function markRead(claimId, user, upToId) {
  assertVerified(user);
  const { role } = await resolveParty(claimId, user);
  const conv = await claimsRepo.findConversationByClaim(claimId);
  if (!conv) return { marked: 0 };
  const marked = await messagesRepo.markRead(conv.id, user.id, upToId);
  if (marked > 0) hub.emitToClaim(claimId, 'message:read', { claim_id: claimId, reader_role: role, up_to_id: upToId || (await messagesRepo.latestId(conv.id)) });
  return { marked };
}

module.exports = { assertCanJoin, listMessages, sendMessage, markRead, _sendWindow: sendWindow };
