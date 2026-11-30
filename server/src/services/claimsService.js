const { v4: uuid } = require('uuid');
const { db } = require('../db/knex');
const C = require('../config/constants');
const claimsRepo = require('../repositories/claimsRepository');
const questionsRepo = require('../repositories/questionsRepository');
const itemsRepo = require('../repositories/itemsRepository');
const auditRepo = require('../repositories/auditRepository');
const { transitionItem } = require('./itemStatus');
const { transitionClaim, emitAll } = require('./claimStatus');
const { evaluateAnswers, questionBits, stage1Outcome } = require('./verification');
const { decrypt, encrypt, normalizeAnswer, hmacAnswer } = require('../utils/crypto');
const { claimantClaim, finderClaim, finderClaimSummary, claimFormQuestion } = require('../serializers/claimViews');
const { AppError, badRequest, forbidden, notFound, conflict } = require('../utils/errors');

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const parseChoices = (v) => (v ? (typeof v === 'string' ? JSON.parse(v) : v) : []);

// ---------------------------------------------------------------- eligibility (anti-fraud, guide 7.5)

// A claim rejected only because someone else's claim was approved is not the claimant's fault.
const countsAsAttempt = (p) => p.final_decision_reason !== 'item_claimed_by_other';

/** Pure: can this user submit another claim right now? */
function eligibility({
  prior, dailyCount, now, newAccount = false, itemNewAccountHour = 0, itemFailed24h = 0, userFailedWeek = 0, userSuspicious = 0,
}) {
  if (prior.some((p) => C.ACTIVE_CLAIM_STATUSES.includes(p.status))) {
    return { ok: false, status: 409, code: 'CLAIM_ALREADY_ACTIVE', message: 'You already have an open claim on this item.' };
  }
  // Only a fraud-style rejection is permanent. Any other rejection just uses up one of the attempts.
  if (prior.some((p) => p.status === 'rejected' && p.final_decision_reason === 'suspicious_behavior')) {
    return { ok: false, status: 403, code: 'CLAIM_REJECTED', message: 'The finder declined your claim on this item.' };
  }
  if (userSuspicious >= C.CLAIM_SUSPICIOUS_BLOCK) {
    return { ok: false, status: 403, code: 'ACCOUNT_RESTRICTED', message: 'Claims from your account are paused. Contact support if you think this is a mistake.' };
  }
  if (userFailedWeek >= C.CLAIM_MAX_FAILED_PER_WEEK) {
    return { ok: false, status: 429, code: 'TOO_MANY_FAILED', message: 'Too many unsuccessful claims this week. Please try again later.' };
  }
  if (newAccount) {
    if (itemFailed24h >= C.CLAIM_FAIL_FLAG_THRESHOLD) {
      return { ok: false, status: 429, code: 'ITEM_PROTECTED', message: 'This item is temporarily protected after repeated failed attempts. Please try again later.' };
    }
    if (itemNewAccountHour >= C.CLAIM_ITEM_MAX_PER_HOUR_NEW) {
      return { ok: false, status: 429, code: 'ITEM_BUSY', message: 'This item is receiving a lot of attempts right now. Please try again in an hour.' };
    }
  }
  const attempts = prior.filter(countsAsAttempt);
  if (attempts.length >= C.CLAIM_MAX_ATTEMPTS_PER_ITEM) {
    return { ok: false, status: 429, code: 'MAX_ATTEMPTS', message: `You have used all ${C.CLAIM_MAX_ATTEMPTS_PER_ITEM} attempts for this item.` };
  }
  const last = attempts[0]; // newest first
  if (last) {
    const retryAt = new Date(new Date(last.created_at).getTime() + C.CLAIM_COOLDOWN_HOURS * HOUR);
    if (retryAt > now) {
      return { ok: false, status: 429, code: 'COOLDOWN', message: `Please wait ${C.CLAIM_COOLDOWN_HOURS} hours between attempts.`, retry_at: retryAt };
    }
  }
  if (dailyCount >= C.CLAIM_MAX_PER_DAY) {
    return { ok: false, status: 429, code: 'DAILY_LIMIT', message: 'You have reached the daily limit for claims. Try again tomorrow.' };
  }
  return { ok: true };
}

async function itemSignals(conn, itemId, userId, now) {
  const [prior, dailyCount, hourly, itemNewAccountHour, itemFailed24h] = await Promise.all([
    claimsRepo.priorForUser(conn, itemId, userId),
    claimsRepo.countSince(conn, userId, new Date(now.getTime() - DAY)),
    claimsRepo.countRecentOnItem(conn, itemId, new Date(now.getTime() - HOUR)),
    claimsRepo.countRecentOnItemByNewAccounts(
      conn,
      itemId,
      new Date(now.getTime() - HOUR),
      new Date(now.getTime() - C.CLAIM_NEW_ACCOUNT_DAYS * DAY),
    ),
    claimsRepo.countFailedSince(conn, itemId, new Date(now.getTime() - DAY)),
  ]);
  return { prior, dailyCount, hourly, itemNewAccountHour, itemFailed24h };
}

async function userSignals(conn, userId, now) {
  const [account, userFailedWeek, userSuspicious] = await Promise.all([
    claimsRepo.accountCreatedAt(conn, userId),
    claimsRepo.countFailedByUserSince(conn, userId, new Date(now.getTime() - C.CLAIM_FAILED_WINDOW_DAYS * DAY)),
    claimsRepo.countSuspiciousByUserSince(conn, userId, new Date(now.getTime() - C.CLAIM_SUSPICIOUS_WINDOW_DAYS * DAY)),
  ]);
  const newAccount = Boolean(account) && now.getTime() - new Date(account.created_at).getTime() < C.CLAIM_NEW_ACCOUNT_DAYS * DAY;
  return { newAccount, userFailedWeek, userSuspicious };
}

const eligibilityFrom = (item, usr, now) => eligibility({
  prior: item.prior,
  dailyCount: item.dailyCount,
  now,
  ...usr,
  itemNewAccountHour: item.itemNewAccountHour,
  itemFailed24h: item.itemFailed24h,
});

async function assertEligible(conn, itemId, user, now) {
  const [signals, account] = await Promise.all([
    itemSignals(conn, itemId, user.id, now),
    userSignals(conn, user.id, now),
  ]);
  if (signals.hourly >= C.CLAIM_ITEM_MAX_PER_HOUR) {
    throw new AppError(429, 'ITEM_BUSY', 'This item is receiving a lot of attempts right now. Please try again in an hour.');
  }
  const result = eligibilityFrom(signals, account, now);
  if (!result.ok) {
    throw new AppError(result.status, result.code, result.message, result.retry_at ? { retry_at: result.retry_at } : undefined);
  }
  return signals;
}

// Throws unless `item` (row from lockItem/findOwnerId) may receive a claim from `user`.
function assertClaimable(item, user) {
  if (!item || ['draft', 'removed'].includes(item.status)) throw notFound('Item not found.');
  if (item.user_id === user.id) throw forbidden('You cannot claim your own item.', 'OWN_ITEM');
  if (item.type !== 'found') throw badRequest('Only found items can be claimed.', 'NOT_CLAIMABLE');
  if (!C.PUBLIC_STATUSES.includes(item.status)) throw conflict('This item is no longer open for claims.', 'ITEM_NOT_OPEN');
}

// ---------------------------------------------------------------- Stage 1: form + submit

async function getClaimForm(itemId, user) {
  const item = await itemsRepo.findOwnerId(itemId);
  assertClaimable(item, user);
  const row = await itemsRepo.findPublicRow(itemId);
  const now = new Date();
  const [questions, signals, account] = await Promise.all([
    questionsRepo.listForItem(itemId),
    itemSignals(db, itemId, user.id, now),
    userSignals(db, user.id, now),
  ]);
  if (!questions.length) throw conflict('This item has no verification questions yet.', 'NO_QUESTIONS');
  const elig = eligibilityFrom(signals, account, now);
  return {
    item: { id: row.id, title: row.title, category: { id: row.category_id, name: row.category_name }, poster_alias: row.poster_alias },
    questions: questions.map(claimFormQuestion), // never expected answers
    attempts: {
      used: signals.prior.filter(countsAsAttempt).length,
      max: C.CLAIM_MAX_ATTEMPTS_PER_ITEM,
      cooldown_hours: C.CLAIM_COOLDOWN_HOURS,
      can_submit: elig.ok,
      blocked_code: elig.ok ? null : elig.code,
      blocked_message: elig.ok ? null : elig.message,
      retry_at: elig.retry_at || null,
    },
  };
}

// Several accounts sending identical answers for one item = guessing ring or shared leak. Flag, don't block.
// Works on keyed hashes only, and runs for failed attempts too (a ring probing a choice question fails a lot).
async function flagDuplicateAnswers(trx, { itemId, claimId, user, hashes, ip }) {
  const dupes = await claimsRepo.duplicateClaimIds(trx, itemId, claimId, user.id, [...hashes]);
  if (dupes.length) {
    await auditRepo.add(trx, {
      actor_id: user.id,
      action: 'claim.duplicate_answers',
      entity: 'claim',
      entity_id: claimId,
      ip,
      meta: { item_id: itemId, matching_claim_ids: dupes },
    });
  }
}

// Many failed attempts on one item in 24 h (from any accounts) = someone is guessing the answers.
async function flagBruteForce(trx, { itemId, claimId, user, ip, now, events }) {
  const failed = await claimsRepo.countFailedSince(trx, itemId, new Date(now.getTime() - DAY));
  if (failed < C.CLAIM_FAIL_FLAG_THRESHOLD || failed % C.CLAIM_FAIL_FLAG_THRESHOLD !== 0) return;
  await auditRepo.add(trx, {
    actor_id: user.id,
    action: 'claim.bruteforce_suspected',
    entity: 'item',
    entity_id: itemId,
    ip,
    meta: { failed_last_24h: failed },
  });
  events.push({ type: 'item.bruteforce_suspected', claimId, itemId, claimantId: user.id, from: null, to: null });
}

async function submitClaim(itemId, user, input, ctx = {}) {
  const now = new Date();
  const claimId = uuid();
  const events = [];
  let finderId = null;

  await db.transaction(async (trx) => {
    const item = await claimsRepo.lockItem(trx, itemId); // serialises attempts/cooldown checks per item
    assertClaimable(item, user);
    finderId = item.user_id;

    const { prior } = await assertEligible(trx, itemId, user, now);

    if (input.lost_item_id) {
      const lost = await trx('items').where({ id: input.lost_item_id }).first('id', 'user_id', 'type');
      if (!lost || lost.user_id !== user.id || lost.type !== 'lost') throw badRequest('Choose one of your own lost reports.', 'INVALID_LOST_ITEM');
    }

    const questions = await questionsRepo.listForItem(itemId, trx);
    if (!questions.length) throw conflict('This item has no verification questions yet.', 'NO_QUESTIONS');
    const given = new Map(input.answers.map((a) => [a.question_id, a.answer]));
    const known = new Set(questions.map((q) => q.id));
    if (given.size !== input.answers.length || given.size !== known.size || [...given.keys()].some((id) => !known.has(id))) {
      throw badRequest('Answer every verification question exactly once.', 'ANSWERS_MISMATCH');
    }
    for (const q of questions) {
      if (q.answer_type === 'choice') {
        const allowed = parseChoices(q.choices_json).map(normalizeAnswer);
        if (!allowed.includes(normalizeAnswer(given.get(q.id)))) throw badRequest('Pick one of the offered choices.', 'INVALID_CHOICE');
      }
    }

    // Expected answers are decrypted here, server-side, and never leave this function.
    const result = evaluateAnswers(
      questions.map((q) => ({
        id: q.id,
        answer_type: q.answer_type,
        weight: q.weight,
        expected: q.expected_answer_enc ? decrypt(q.expected_answer_enc) : null,
        bits: questionBits(q, { exactBits: C.CLAIM_EXACT_BITS, optionCount: parseChoices(q.choices_json).length }),
      })),
      given,
    );
    let outcome = stage1Outcome(result, {
      passPercent: C.CLAIM_AUTO_PASS_PERCENT,
      failEvenWithFreeText: C.CLAIM_AUTO_FAIL_EVEN_WITH_FREE_TEXT,
      minBits: C.CLAIM_MIN_EVIDENCE_BITS,
    });

    const hashes = new Map(questions.map((q) => [q.id, hmacAnswer(q.id, given.get(q.id))]));
    if (
      outcome === 'under_review'
      && C.CLAIM_REPLAY_REJECTED_ANSWERS
      && await claimsRepo.rejectedAnswersReplayed(trx, itemId, user.id, [...hashes])
    ) outcome = 'auto_failed';

    await claimsRepo.insertClaim(trx, {
      id: claimId,
      item_id: itemId,
      claimant_id: user.id,
      status: 'submitted',
      attempt_no: (prior[0]?.attempt_no || 0) + 1, // newest first; never reuse a number
      lost_item_id: input.lost_item_id || null,
    });
    // Claimant answers are encrypted at rest; the keyed hash only powers duplicate detection.
    await claimsRepo.insertAnswers(
      trx,
      result.perAnswer.map((p) => ({
        claim_id: claimId,
        question_id: p.question_id,
        answer_enc: encrypt(given.get(p.question_id)),
        answer_hash: hashes.get(p.question_id),
        auto_match: p.auto_match,
      })),
    );
    await claimsRepo.setScore(trx, claimId, result.score);
    await transitionClaim(trx, claimId, outcome, { collect: events, type: outcome === 'under_review' ? 'claim.submitted' : 'claim.auto_failed' });

    if (outcome === 'under_review') {
      if (item.status === 'active') await transitionItem(trx, itemId, 'claim_pending', user, 'A claim is awaiting review');
    } else {
      await flagBruteForce(trx, { itemId, claimId, user, ip: ctx.ip || null, now, events });
    }
    await flagDuplicateAnswers(trx, { itemId, claimId, user, hashes, ip: ctx.ip || null });
  });

  events.forEach((e) => { e.finderId = finderId; });
  emitAll(events);
  return claimantClaim(await claimsRepo.findDetail(claimId));
}

// ---------------------------------------------------------------- reading

async function listMine(user) {
  const rows = await claimsRepo.listForClaimant(user.id);
  const convs = await claimsRepo.conversationsByClaims(rows.map((r) => r.id));
  return rows.map((r) => claimantClaim(r, { conversationId: convs.get(r.id) || null }));
}

async function listForItem(itemId, user) {
  const item = await itemsRepo.findOwnerId(itemId);
  if (!item) throw notFound('Item not found.');
  if (item.user_id !== user.id && user.role !== 'admin') throw forbidden('Only the finder can see claims on this item.');
  const rows = await claimsRepo.listForItem(itemId);
  // Failed first-stage attempts are never shown to the finder (less noise, less exposure).
  return rows.filter((r) => r.status !== 'auto_failed' && r.status !== 'submitted').map(finderClaimSummary);
}

function roleOf(row, user) {
  if (user.id === row.finder_id) return 'finder';
  if (user.id === row.claimant_id) return 'claimant';
  if (user.role === 'admin') return 'admin';
  return null;
}

async function getClaim(claimId, user) {
  const row = await claimsRepo.findDetail(claimId);
  const role = row && roleOf(row, user);
  if (!row || !role) throw notFound('Claim not found.'); // same answer for "missing" and "not yours"
  const conv = await claimsRepo.findConversationByClaim(claimId);
  if (role === 'claimant') return claimantClaim(row, { conversationId: conv ? conv.id : null });
  if (row.status === 'auto_failed') throw notFound('Claim not found.');
  const answers = await claimsRepo.listAnswersForFinder(claimId);
  return finderClaim(row, answers, { conversationId: conv ? conv.id : null, role });
}

// ---------------------------------------------------------------- Stage 2: finder / claimant actions

/** Item row is locked FIRST, then the claim row (single lock order). Events fire after commit. */
async function mutateClaim(claimId, user, requiredRole, fn) {
  const core = await claimsRepo.findCore(claimId);
  if (!core) throw notFound('Claim not found.');
  const events = [];
  let finderId = null;
  await db.transaction(async (trx) => {
    const item = await claimsRepo.lockItem(trx, core.item_id);
    finderId = item.user_id;
    const role = user.id === item.user_id ? 'finder' : user.id === core.claimant_id ? 'claimant' : null;
    if (!role) throw notFound('Claim not found.');
    // requiredRole: 'finder' | 'claimant' | 'party' (either of the two)
    if (requiredRole !== 'party' && role !== requiredRole) {
      throw forbidden(requiredRole === 'finder' ? 'Only the finder can do that.' : 'Only the claimant can do that.', 'WRONG_ROLE');
    }
    await fn({ trx, item, events, role });
  });
  events.forEach((e) => { e.finderId = finderId; });
  emitAll(events);
}

const audit = (trx, user, ctx, action, claimId, meta) =>
  auditRepo.add(trx, { actor_id: user ? user.id : null, action, entity: 'claim', entity_id: claimId, ip: ctx?.ip || null, meta });

// After a claim leaves the active set, put the item back on the public board if nothing else is holding it.
// Which claims "hold" the item depends on the item's status (the item moves with the claim: claim_pending ->
// verified -> handover_pending).
const HOLDING_CLAIMS = {
  claim_pending: ['under_review', 'chat_open'],
  verified: ['approved'],
  handover_pending: ['handover_pending'],
};
async function reopenItemIfNeeded(trx, itemId, actor, note) {
  const item = await trx('items').where({ id: itemId }).first('status');
  const holding = HOLDING_CLAIMS[item.status];
  if (holding && (await claimsRepo.countByStatuses(trx, itemId, holding)) === 0) {
    await transitionItem(trx, itemId, 'active', actor, note);
  }
}

async function reviewClaim(claimId, user, marks, ctx = {}) {
  await mutateClaim(claimId, user, 'finder', async ({ trx }) => {
    const claim = await trx('claims').where({ id: claimId }).forUpdate().first('status');
    if (!C.REVIEWABLE_CLAIM_STATUSES.includes(claim.status)) throw conflict('This claim can no longer be reviewed.', 'CLAIM_NOT_REVIEWABLE');
    const valid = new Set(await claimsRepo.questionIdsForClaim(trx, claimId));
    if (marks.some((m) => !valid.has(m.question_id))) throw badRequest('Unknown question for this claim.', 'UNKNOWN_QUESTION');
    for (const m of marks) await claimsRepo.setMark(trx, claimId, m.question_id, m.mark);
    await claimsRepo.touch(trx, claimId);
    await audit(trx, user, ctx, 'claim.reviewed', claimId, { marks: marks.length });
  });
  return getClaim(claimId, user);
}

async function openChat(claimId, user, ctx = {}) {
  await mutateClaim(claimId, user, 'finder', async ({ trx, events }) => {
    await transitionClaim(trx, claimId, 'chat_open', { collect: events, type: 'claim.chat_opened' });
    const conversationId = uuid();
    await claimsRepo.insertConversation(trx, { id: conversationId, claim_id: claimId, status: 'open' });
    await claimsRepo.insertSystemMessage(trx, {
      conversation_id: conversationId,
      sender_id: user.id,
      body: 'The finder opened this chat to ask a few follow-up questions about the item.',
    });
    await audit(trx, user, ctx, 'claim.chat_opened', claimId, {});
  });
  return getClaim(claimId, user);
}

async function approveClaim(claimId, user, ctx = {}) {
  await mutateClaim(claimId, user, 'finder', async ({ trx, item, events }) => {
    if (item.status !== 'claim_pending') throw conflict('This item is not waiting for a decision.', 'ITEM_NOT_PENDING');
    // Only chat_open -> approved is legal: cross-questioning is mandatory (guide 7.3).
    await transitionClaim(trx, claimId, 'approved', { reason: 'approved', collect: events, type: 'claim.approved' });
    await transitionItem(trx, item.id, 'verified', user, 'Ownership verified by the finder');
    for (const otherId of await claimsRepo.idsByStatuses(trx, item.id, ['under_review', 'chat_open'], claimId)) {
      await transitionClaim(trx, otherId, 'rejected', { reason: 'item_claimed_by_other', collect: events, type: 'claim.rejected' });
      await claimsRepo.closeConversation(trx, otherId);
    }
    await audit(trx, user, ctx, 'claim.approved', claimId, { item_id: item.id });
  });
  return getClaim(claimId, user);
}

async function rejectClaim(claimId, user, reason, ctx = {}) {
  await mutateClaim(claimId, user, 'finder', async ({ trx, item, events }) => {
    await transitionClaim(trx, claimId, 'rejected', { reason, collect: events, type: 'claim.rejected' });
    await claimsRepo.closeConversation(trx, claimId);
    await reopenItemIfNeeded(trx, item.id, user, 'No open claims left');
    await audit(trx, user, ctx, 'claim.rejected', claimId, { item_id: item.id, reason });
  });
  return getClaim(claimId, user);
}

async function cancelClaim(claimId, user, ctx = {}) {
  await mutateClaim(claimId, user, 'claimant', async ({ trx, item, events }) => {
    await transitionClaim(trx, claimId, 'cancelled', { reason: 'cancelled_by_claimant', collect: events, type: 'claim.cancelled' });
    await claimsRepo.closeConversation(trx, claimId);
    await reopenItemIfNeeded(trx, item.id, user, 'Claim withdrawn');
    await audit(trx, user, ctx, 'claim.cancelled', claimId, { item_id: item.id });
  });
  return getClaim(claimId, user);
}

// ---------------------------------------------------------------- jobs (scheduled in Phase 8)

/** under_review idle > CLAIM_STALE_DAYS, or chat_open longer than CLAIM_CHAT_HOURS -> expired. Returns count. */
async function expireStaleClaims(now = new Date()) {
  const ids = [
    ...(await claimsRepo.staleUnderReview(new Date(now.getTime() - C.CLAIM_STALE_DAYS * DAY))),
    ...(await claimsRepo.staleChats(new Date(now.getTime() - C.CLAIM_CHAT_HOURS * HOUR))),
  ];
  let expired = 0;
  for (const id of ids) {
    const core = await claimsRepo.findCore(id);
    if (!core) continue;
    const events = [];
    let finderId = null;
    try {
      await db.transaction(async (trx) => {
        const item = await claimsRepo.lockItem(trx, core.item_id);
        finderId = item.user_id;
        await transitionClaim(trx, id, 'expired', { reason: 'expired_no_activity', collect: events, type: 'claim.expired' });
        await claimsRepo.closeConversation(trx, id);
        await reopenItemIfNeeded(trx, item.id, null, 'Claim expired');
        await audit(trx, null, {}, 'claim.expired', id, { item_id: item.id });
      });
      events.forEach((e) => { e.finderId = finderId; });
      emitAll(events);
      expired += 1;
    } catch (err) {
      if (!(err instanceof AppError && err.code === 'ILLEGAL_TRANSITION')) throw err; // someone just decided it: fine
    }
  }
  return expired;
}

async function purgeOldAnswers(now = new Date()) {
  const before = new Date(now.getTime() - C.CLAIM_ANSWER_RETENTION_DAYS * DAY);
  let total = 0;
  for (let batch = 0; batch < 20; batch += 1) {
    const ids = await claimsRepo.claimIdsToPurge(before, C.CLAIM_PURGE_BATCH);
    if (!ids.length) break;
    total += await claimsRepo.purgeAnswers(ids, now);
    if (ids.length < C.CLAIM_PURGE_BATCH) break;
  }
  return total;
}

module.exports = {
  mutateClaim, reopenItemIfNeeded, audit,
  eligibility, getClaimForm, submitClaim, listMine, listForItem, getClaim, reviewClaim, openChat, approveClaim,
  rejectClaim, cancelClaim, expireStaleClaims, purgeOldAnswers,
};
