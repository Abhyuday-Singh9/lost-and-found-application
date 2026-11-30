// Stage 3 of the claim flow (guide 7.4): the finder arranges the handover, the claimant receives a one-time code
// (and QR), the finder enters it at the physical meeting. Correct -> claim `completed`, item `returned`.
//
// Security notes (also covered by tests):
//  - The plain code is never stored; see utils/handoverCode.js. Only the claimant can read it (GET .../code).
//  - Wrong entries are counted in the same transaction that decides them, and that transaction COMMITS before the
//    error is returned (otherwise the counter would roll back together with the 400). After the 5th wrong entry
//    the handover is locked and even the right code is refused.
//  - Locked / expired are decided before the code is looked at, so a refused attempt never confirms a guess.
//  - All state changes go through transitionClaim / transitionItem, with the item row locked first (same lock order
//    as claimsService).
const { db } = require('../db/knex');
const C = require('../config/constants');
const { env } = require('../config/env');
const claimsRepo = require('../repositories/claimsRepository');
const handoversRepo = require('../repositories/handoversRepository');
const { transitionItem } = require('./itemStatus');
const { transitionClaim, emitAll } = require('./claimStatus');
const { mutateClaim, reopenItemIfNeeded, audit } = require('./claimsService');
const core = require('./handoverCore');
const trust = require('./trustService');
const codes = require('../utils/handoverCode');
const { qrSvg } = require('../utils/qr');
const { sanitizeBody, maskContactInfo, PLACEHOLDER } = require('../utils/contactInfo');
const { handoverView } = require('../serializers/handoverViews');
const { AppError, badRequest, conflict, forbidden, notFound } = require('../utils/errors');

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

// ---------------------------------------------------------------- helpers

async function resolveParty(claimId, user) {
  const row = await claimsRepo.findDetail(claimId);
  let role = null;
  if (row) {
    if (user.id === row.finder_id) role = 'finder';
    else if (user.id === row.claimant_id) role = 'claimant';
  }
  // Strangers (and admins, for now) get the same answer as for a missing claim; failed first-stage attempts do not exist for the finder.
  if (!role || (role === 'finder' && row.status === 'auto_failed')) throw notFound('Claim not found.');
  return { row, role };
}

// The place is free text typed by a user: strip markup and mask phone numbers / emails / links (guide 3.3).
function cleanLocation(text) {
  const clean = sanitizeBody(text);
  const { text: masked, found } = maskContactInfo(clean, { mask: true });
  // "0987654321" alone would become "[phone hidden]": that is not a place.
  const words = Object.values(PLACEHOLDER).reduce((t, ph) => t.split(ph).join(''), masked).replace(/[\s,.;:()-]+/g, '');
  if (words.length < 3) throw badRequest('Describe the place in words. Phone numbers, emails and links are not allowed here.', 'HANDOVER_DETAILS_REQUIRED');
  return { text: masked, found };
}

// Events for things that are not claim transitions (locked, re-issued, confirmed): same shape as transitionClaim's,
// so the subscribers turn them into notifications / `claim:updated`.
const noteEvent = (events, type, claim, claimId, itemId, extra = {}) =>
  events.push({ type, claimId, itemId, claimantId: claim.claimant_id, from: claim.status, to: claim.status, reason: null, ...extra });

const lockClaim = (trx, claimId) => trx('claims').where({ id: claimId }).forUpdate().first('status', 'claimant_id');

function newCode(claimId, previousNonce = null) {
  const previous = previousNonce ? codes.deriveCode(claimId, previousNonce) : null;
  for (let i = 0; i < 10; i++) {
    const nonce = codes.newNonce();
    const plain = codes.deriveCode(claimId, nonce);
    if (plain !== previous) return { nonce, plain, hash: codes.hashCode(claimId, plain) };
  }
  throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Could not issue a code.'); // 10 collisions in a row: not going to happen
}

// ---------------------------------------------------------------- reading

async function getHandover(claimId, user) {
  const { row, role } = await resolveParty(claimId, user);
  const ho = await handoversRepo.findByClaim(claimId);
  return {
    role,
    claim_status: row.status,
    can_schedule: role === 'finder' && row.status === 'approved' && !ho,
    handover: handoverView(ho, { claimStatus: row.status, role }),
  };
}

/** Claimant only. Re-derives the code (nothing plain is stored) and refuses to show one that would not verify. */
async function getCode(claimId, user) {
  const { row, role } = await resolveParty(claimId, user);
  if (role !== 'claimant') throw forbidden('Only the claimant can see the code.', 'WRONG_ROLE');
  const ho = row.status === 'handover_pending' ? await handoversRepo.findByClaim(claimId) : null;
  if (!ho) throw conflict('There is no active handover code for this claim.', 'HANDOVER_NOT_ACTIVE');

  const status = core.handoverStatus({ handover: ho, claimStatus: row.status, now: new Date() });
  if (status === 'locked') throw new AppError(423, 'HANDOVER_LOCKED', 'This code was locked after too many wrong entries. Ask the finder to issue a new one.');
  if (status === 'expired') throw new AppError(410, 'CODE_EXPIRED', 'This code has expired. Ask the finder to issue a new one.');

  const plain = codes.deriveCode(claimId, ho.code_nonce);
  if (!codes.safeEqualHex(codes.hashCode(claimId, plain), ho.code_hash)) {
    throw conflict('The code is unavailable. Ask the finder to issue a new one.', 'CODE_UNAVAILABLE');
  }
  // The QR opens the claim page; the code rides in the URL fragment, which browsers never send to a server.
  const link = `${String(env.WEB_ORIGIN).replace(/\/+$/, '')}/claims/${claimId}#code=${plain}`;
  return { code: plain, expires_at: ho.code_expires_at, qr_svg: qrSvg(link) };
}

// ---------------------------------------------------------------- finder: arrange / re-issue

async function setupHandover(claimId, user, input, ctx = {}) {
  const now = new Date();
  await mutateClaim(claimId, user, 'finder', async ({ trx, item, events }) => {
    const claim = await lockClaim(trx, claimId);
    if (claim.status === 'handover_pending') throw conflict('A handover is already arranged. Issue a new code to change it.', 'HANDOVER_EXISTS');
    if (claim.status !== 'approved') throw conflict('You can arrange the handover once the claim is approved.', 'HANDOVER_NOT_ALLOWED');
    if (item.status !== 'verified') throw conflict('This item is not ready for handover.', 'HANDOVER_NOT_ALLOWED');

    const { issuedAt, expiresAt } = core.codeWindow(now);
    const place = cleanLocation(input.meet_location_text);
    const details = core.validateDetails(input, { now, expiresAt, locationText: place.text });
    const issued = newCode(claimId);

    await handoversRepo.insert(trx, {
      claim_id: claimId,
      code_hash: issued.hash,
      code_nonce: issued.nonce,
      code_expires_at: expiresAt,
      issued_at: issuedAt,
      attempts: 0,
      reissue_count: 0,
      ...details,
    });
    await transitionClaim(trx, claimId, 'handover_pending', { collect: events, type: 'handover.scheduled' });
    await transitionItem(trx, item.id, 'handover_pending', user, 'Handover arranged');
    await claimsRepo.touch(trx, claimId);
    await audit(trx, user, ctx, 'handover.scheduled', claimId, { method: details.method, contact_masked: place.found });
  });
  return getHandover(claimId, user);
}

/** New code + fresh 5 attempts (and, optionally, new time/place). Capped, because every re-issue resets the lock. */
async function reissueHandover(claimId, user, patch, ctx = {}) {
  const now = new Date();
  await mutateClaim(claimId, user, 'finder', async ({ trx, item, events }) => {
    const claim = await lockClaim(trx, claimId);
    const ho = claim.status === 'handover_pending' ? await handoversRepo.lockByClaim(trx, claimId) : null;
    if (!ho || ho.completed_at) throw conflict('There is no active handover to re-issue.', 'HANDOVER_NOT_ACTIVE');
    if ((Number(ho.reissue_count) || 0) >= C.HANDOVER_MAX_REISSUES) {
      throw new AppError(429, 'REISSUE_LIMIT', 'The code was re-issued the maximum number of times. Please contact a moderator.');
    }

    const { issuedAt, expiresAt } = core.codeWindow(now);
    const place = patch.meet_location_text !== undefined ? cleanLocation(patch.meet_location_text) : null;
    const details = core.validateDetails(core.mergeDetails(ho, patch), { now, expiresAt, locationText: place ? place.text : undefined });
    const issued = newCode(claimId, ho.code_nonce);

    await handoversRepo.update(trx, claimId, {
      ...details,
      code_hash: issued.hash,
      code_nonce: issued.nonce,
      code_expires_at: expiresAt,
      issued_at: issuedAt,
      attempts: 0,
      reissue_count: (Number(ho.reissue_count) || 0) + 1,
    });
    await claimsRepo.touch(trx, claimId);
    await audit(trx, user, ctx, 'handover.reissued', claimId, { reissue_count: (Number(ho.reissue_count) || 0) + 1 });
    noteEvent(events, 'handover.reissued', claim, claimId, item.id);
  });
  return getHandover(claimId, user);
}

// ---------------------------------------------------------------- finder: verify the code

async function verifyHandover(claimId, user, rawCode, ctx = {}) {
  const entered = codes.normalizeCode(rawCode);
  if (!entered) throw badRequest('Enter the 6-digit code.', 'INVALID_CODE_FORMAT');
  const now = new Date();
  /** @type {any} assigned inside the transaction callback */
  let outcome = null;

  await mutateClaim(claimId, user, 'finder', async ({ trx, item, events }) => {
    const claim = await lockClaim(trx, claimId);
    if (claim.status === 'completed') { outcome = { kind: 'done' }; return; }
    const ho = claim.status === 'handover_pending' ? await handoversRepo.lockByClaim(trx, claimId) : null;
    if (!ho) throw conflict('There is no active handover for this claim.', 'HANDOVER_NOT_ACTIVE');

    outcome = core.decideVerification({ handover: ho, code: entered, now, hashFn: (c) => codes.hashCode(claimId, c) });

    if (outcome.kind === 'wrong') {
      // Persisted even though the request will end in an error (see the header comment).
      await handoversRepo.incrementAttempts(trx, claimId);
      await audit(trx, user, ctx, 'handover.wrong_code', claimId, { attempts: outcome.attempts });
      if (outcome.locked) {
        await audit(trx, user, ctx, 'handover.locked', claimId, { attempts: outcome.attempts });
        noteEvent(events, 'handover.locked', claim, claimId, item.id);
      }
    } else if (outcome.kind === 'ok') {
      await handoversRepo.update(trx, claimId, { completed_at: now });
      await transitionClaim(trx, claimId, 'completed', { reason: 'handover_completed', collect: events, type: 'handover.completed' });
      await transitionItem(trx, item.id, 'returned', user, 'Handover completed');
      await claimsRepo.closeConversation(trx, claimId);
      await trust.adjust(trx, item.user_id, C.TRUST_FINDER_COMPLETED, { reason: 'handover_completed', claimId });
      await trust.adjust(trx, claim.claimant_id, C.TRUST_CLAIMANT_COMPLETED, { reason: 'handover_completed', claimId });
      await audit(trx, user, ctx, 'handover.completed', claimId, { item_id: item.id });
    }
  });

  if (!outcome) throw conflict('There is no active handover for this claim.', 'HANDOVER_NOT_ACTIVE'); // cannot happen: every path above sets it or throws
  switch (outcome.kind) {
    case 'ok':
      return getHandover(claimId, user);
    case 'done':
      throw conflict('This handover is already completed.', 'HANDOVER_ALREADY_COMPLETED');
    case 'locked':
      throw new AppError(423, 'HANDOVER_LOCKED', 'Too many wrong codes. Issue a new code to continue.');
    case 'expired':
      throw new AppError(410, 'CODE_EXPIRED', 'This code has expired. Issue a new code to continue.');
    default: // wrong
      throw new AppError(400, 'WRONG_CODE', outcome.locked ? 'Wrong code. The handover is now locked: issue a new code to continue.' : 'Wrong code.', {
        attempts_left: outcome.attempts_left,
        locked: outcome.locked,
      });
  }
}

// ---------------------------------------------------------------- both parties: confirm (+ claimant's rating)

async function confirmHandover(claimId, user, { rating } = {}, ctx = {}) {
  const now = new Date();
  await mutateClaim(claimId, user, 'party', async ({ trx, item, events, role }) => {
    const claim = await lockClaim(trx, claimId);
    if (claim.status !== 'completed') throw conflict('You can confirm once the handover is completed.', 'HANDOVER_NOT_COMPLETED');
    const ho = await handoversRepo.lockByClaim(trx, claimId);
    if (rating !== undefined && role !== 'claimant') throw forbidden('Only the claimant can rate the finder.', 'RATING_NOT_ALLOWED');

    const patch = role === 'claimant' ? { claimant_confirmed: 1 } : { finder_confirmed: 1 };
    const alreadyConfirmed = Boolean(role === 'claimant' ? ho.claimant_confirmed : ho.finder_confirmed);
    if (rating !== undefined) {
      if (ho.claimant_rating !== null && ho.claimant_rating !== undefined) throw conflict('You already rated this handover.', 'ALREADY_RATED');
      patch.claimant_rating = rating;
      patch.rated_at = now;
      await trust.adjust(trx, item.user_id, trust.ratingDelta(rating), { reason: 'rating', claimId });
      await audit(trx, user, ctx, 'handover.rated', claimId, { rating });
    }
    if (alreadyConfirmed && rating === undefined) return; // idempotent: nothing changed

    await handoversRepo.update(trx, claimId, patch);
    const claimantDone = role === 'claimant' || Boolean(ho.claimant_confirmed);
    const finderDone = role === 'finder' || Boolean(ho.finder_confirmed);
    if (claimantDone && finderDone && item.status === 'returned') {
      await transitionItem(trx, item.id, 'closed', user, 'Both parties confirmed the handover');
    }
    if (!alreadyConfirmed) await audit(trx, user, ctx, 'handover.confirmed', claimId, { role });
    noteEvent(events, 'handover.confirmed', claim, claimId, item.id);
  });
  return getHandover(claimId, user);
}

// ---------------------------------------------------------------- jobs (scheduled in Phase 8)

async function expireClaimForHandover(claimId, reason, now) {
  const core0 = await claimsRepo.findCore(claimId);
  if (!core0) return false;
  const events = [];
  let finderId = null;
  try {
    await db.transaction(async (trx) => {
      const item = await claimsRepo.lockItem(trx, core0.item_id);
      finderId = item.user_id;
      await transitionClaim(trx, claimId, 'expired', { reason, collect: events, type: 'claim.expired' });
      await claimsRepo.closeConversation(trx, claimId);
      await reopenItemIfNeeded(trx, item.id, null, 'Handover expired');
      await audit(trx, null, {}, 'handover.expired', claimId, { item_id: item.id, reason, at: now.toISOString() });
    });
  } catch (err) {
    if (err instanceof AppError && err.code === 'ILLEGAL_TRANSITION') return false; // someone just completed/cancelled it: fine
    throw err;
  }
  events.forEach((e) => { e.finderId = finderId; });
  emitAll(events);
  return true;
}

/**
 * Claims whose handover code expired more than HANDOVER_GRACE_HOURS ago (nobody came, nobody re-issued) and approved
 * claims where the finder never arranged anything for HANDOVER_SETUP_DAYS -> `expired`, item reopens. Returns count.
 */
async function expireStaleHandovers(now = new Date()) {
  const targets = [
    ...(await handoversRepo.claimIdsWithExpiredHandover(new Date(now.getTime() - C.HANDOVER_GRACE_HOURS * HOUR))).map((id) => [id, 'handover_expired']),
    ...(await handoversRepo.approvedWithoutHandover(new Date(now.getTime() - C.HANDOVER_SETUP_DAYS * DAY))).map((id) => [id, 'handover_not_scheduled']),
  ];
  let expired = 0;
  for (const [id, reason] of targets) if (await expireClaimForHandover(id, reason, now)) expired += 1;
  return expired;
}

/** Items returned more than HANDOVER_AUTO_CLOSE_DAYS ago without both confirmations are closed. Returns count. */
async function closeStaleReturnedItems(now = new Date()) {
  const ids = await handoversRepo.returnedItemIdsBefore(new Date(now.getTime() - C.HANDOVER_AUTO_CLOSE_DAYS * DAY));
  let closed = 0;
  for (const id of ids) {
    try {
      await db.transaction((trx) => transitionItem(trx, id, 'closed', null, 'Closed automatically after the handover'));
      closed += 1;
    } catch (err) {
      if (!(err instanceof AppError && err.code === 'ILLEGAL_TRANSITION')) throw err;
    }
  }
  return closed;
}

module.exports = {
  getHandover, getCode, setupHandover, reissueHandover, verifyHandover, confirmHandover,
  expireStaleHandovers, closeStaleReturnedItems,
};
