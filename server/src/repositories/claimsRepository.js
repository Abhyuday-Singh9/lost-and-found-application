const { db } = require('../db/knex');

// All SQL for claims, answers, conversations. Explicit column lists only.
const CLAIM_COLUMNS = [
  'c.id', 'c.item_id', 'c.claimant_id', 'c.status', 'c.auto_score', 'c.final_decision_reason',
  'c.attempt_no', 'c.lost_item_id', 'c.created_at', 'c.updated_at',
];

// claim + item + both aliases (real identities are never selected)
function detailQuery(conn = db) {
  return conn('claims as c')
    .join('items as i', 'i.id', 'c.item_id')
    .join('users as claimant', 'claimant.id', 'c.claimant_id')
    .join('users as finder', 'finder.id', 'i.user_id')
    .select(CLAIM_COLUMNS)
    .select(
      'i.user_id as finder_id',
      'i.title as item_title',
      'i.type as item_type',
      'i.status as item_status',
      'i.category_id as item_category_id',
      'claimant.alias as claimant_alias',
      'finder.alias as finder_alias',
    );
}

const findDetail = (id, conn = db) => detailQuery(conn).where('c.id', id).first();
const listForClaimant = (userId) => detailQuery().where('c.claimant_id', userId).orderBy('c.created_at', 'desc').limit(200);
const listForItem = (itemId) => detailQuery().where('c.item_id', itemId).orderBy('c.created_at', 'desc').limit(200);

// Lock the item row first, ALWAYS, before touching claims of that item (single lock order = no deadlocks).
const lockItem = (trx, itemId) =>
  trx('items').where({ id: itemId }).forUpdate().first('id', 'user_id', 'type', 'status', 'category_id');

const findCore = (id, conn = db) => conn('claims').where({ id }).first('id', 'item_id', 'claimant_id', 'status');

const priorForUser = (conn, itemId, claimantId) =>
  conn('claims')
    .where({ item_id: itemId, claimant_id: claimantId })
    .orderBy('attempt_no', 'desc')
    .select('id', 'status', 'attempt_no', 'created_at', 'final_decision_reason');

const countSince = async (conn, claimantId, since) =>
  Number((await conn('claims').where({ claimant_id: claimantId }).where('created_at', '>=', since).count({ n: '*' }).first()).n);

const countRecentOnItem = async (conn, itemId, since) =>
  Number((await conn('claims').where({ item_id: itemId }).where('created_at', '>=', since).count({ n: '*' }).first()).n);
const countFailedSince = async (conn, itemId, since) =>
  Number((await conn('claims').where({ item_id: itemId, status: 'auto_failed' }).where('created_at', '>=', since).count({ n: '*' }).first()).n);

const accountCreatedAt = (conn, userId) => conn('users').where({ id: userId }).first('created_at');

const countRecentOnItemByNewAccounts = async (conn, itemId, since, newSince) =>
  Number((await conn('claims as c')
    .join('users as u', 'u.id', 'c.claimant_id')
    .where('c.item_id', itemId)
    .where('c.created_at', '>=', since)
    .where('u.created_at', '>=', newSince)
    .count({ n: '*' })
    .first()).n);

const FAILED_REASONS = ['answers_incorrect', 'cannot_describe_item', 'suspicious_behavior'];
const countFailedByUserSince = async (conn, userId, since) =>
  Number((await conn('claims')
    .where({ claimant_id: userId })
    .where('created_at', '>=', since)
    .where(function failed() {
      this.where('status', 'auto_failed').orWhere(function rejected() {
        this.where('status', 'rejected').whereIn('final_decision_reason', FAILED_REASONS);
      });
    })
    .count({ n: '*' })
    .first()).n);

const countSuspiciousByUserSince = async (conn, userId, since) =>
  Number((await conn('claims')
    .where({ claimant_id: userId, status: 'rejected', final_decision_reason: 'suspicious_behavior' })
    .where('created_at', '>=', since)
    .count({ n: '*' })
    .first()).n);

const insertClaim = (trx, row) => trx('claims').insert(row);
const setScore = (trx, id, score) => trx('claims').where({ id }).update({ auto_score: score });

const countByStatuses = async (trx, itemId, statuses, exceptId = null) => {
  const qb = trx('claims').where({ item_id: itemId }).whereIn('status', statuses);
  if (exceptId) qb.whereNot({ id: exceptId });
  return Number((await qb.count({ n: '*' }).first()).n);
};
const idsByStatuses = (trx, itemId, statuses, exceptId = null) => {
  const qb = trx('claims').where({ item_id: itemId }).whereIn('status', statuses);
  if (exceptId) qb.whereNot({ id: exceptId });
  return qb.pluck('id');
};

// ---- answers ----
const insertAnswers = (trx, rows) => (rows.length ? trx('claim_answers').insert(rows) : Promise.resolve());

const listAnswersForFinder = (claimId) =>
  db('claim_answers as a')
    .join('verification_questions as q', 'q.id', 'a.question_id')
    .where('a.claim_id', claimId)
    .orderBy('q.position')
    .select('a.question_id', 'a.answer_enc', 'a.auto_match', 'a.finder_mark', 'q.question', 'q.answer_type', 'q.choices_json', 'q.expected_answer_enc', 'q.position');

const questionIdsForClaim = (trx, claimId) => trx('claim_answers').where({ claim_id: claimId }).pluck('question_id');
const setMark = (trx, claimId, questionId, mark) =>
  trx('claim_answers').where({ claim_id: claimId, question_id: questionId }).update({ finder_mark: mark });

// Answers of OTHER people's claims on the same item (collusion check).
const otherAnswersOnItem = (trx, itemId, exceptClaimId) =>
  trx('claim_answers as a')
    .join('claims as c', 'c.id', 'a.claim_id')
    .where('c.item_id', itemId)
    .whereNot('c.id', exceptClaimId)
    .select('a.claim_id', 'a.question_id', 'a.answer_hash', 'c.claimant_id')
    .limit(1000);

function matchingAnswersQuery(conn, { itemId, exceptClaimId = null, claimantId, pairs }) {
  const query = conn('claim_answers as a')
    .join('claims as c', 'c.id', 'a.claim_id')
    .where('c.item_id', itemId)
    .whereNot('c.claimant_id', claimantId)
    .where(function anyPair() {
      for (const [questionId, hash] of pairs) {
        this.orWhere(function onePair() {
          this.where('a.question_id', questionId).where('a.answer_hash', hash);
        });
      }
    })
    .groupBy('a.claim_id')
    .havingRaw('COUNT(*) = ?', [pairs.length]);
  if (exceptClaimId) query.whereNot('c.id', exceptClaimId);
  return query;
}

const duplicateClaimIds = (conn, itemId, exceptClaimId, claimantId, pairs, limit = 50) => {
  if (!pairs.length) return Promise.resolve([]);
  return matchingAnswersQuery(conn, { itemId, exceptClaimId, claimantId, pairs })
    .limit(limit)
    .pluck('a.claim_id');
};

async function rejectedAnswersReplayed(conn, itemId, claimantId, pairs) {
  if (!pairs.length) return false;
  const ids = await matchingAnswersQuery(conn, { itemId, claimantId, pairs })
    .where('c.status', 'rejected')
    .whereIn('c.final_decision_reason', FAILED_REASONS)
    .limit(1)
    .pluck('a.claim_id');
  return ids.length > 0;
}

// ---- stale claims (jobs) ----
const staleUnderReview = (before) =>
  db('claims').where({ status: 'under_review' }).where('updated_at', '<', before).pluck('id');
const staleChats = (before) =>
  db('claims as c')
    .join('conversations as v', 'v.claim_id', 'c.id')
    .where('c.status', 'chat_open')
    .where('v.created_at', '<', before)
    .pluck('c.id');

const PURGEABLE_STATUSES = ['auto_failed', 'rejected', 'expired', 'cancelled'];
const claimIdsToPurge = (before, limit) =>
  db('claims')
    .whereIn('status', PURGEABLE_STATUSES)
    .whereNull('answers_purged_at')
    .where('updated_at', '<', before)
    .orderBy('updated_at', 'asc')
    .limit(limit)
    .pluck('id');

const purgeAnswers = (claimIds, now) => db.transaction(async (trx) => {
  const count = await trx('claim_answers').whereIn('claim_id', claimIds).del();
  await trx('claims').whereIn('id', claimIds).update({ answers_purged_at: now });
  return count;
});

// ---- conversations (messages themselves are Phase 6) ----
const insertConversation = (trx, row) => trx('conversations').insert(row);
const findConversationByClaim = (claimId, conn = db) => conn('conversations').where({ claim_id: claimId }).first('id', 'status', 'created_at');
const conversationsByClaims = async (claimIds) => {
  if (!claimIds.length) return new Map();
  const rows = await db('conversations').whereIn('claim_id', claimIds).select('claim_id', 'id');
  return new Map(rows.map((r) => [r.claim_id, r.id]));
};
const touch = (trx, id) => trx('claims').where({ id }).update({ updated_at: trx.fn.now() });
const closeConversation = (trx, claimId) => trx('conversations').where({ claim_id: claimId }).update({ status: 'closed' });
const insertSystemMessage = (trx, row) => trx('messages').insert({ ...row, type: 'system' });

module.exports = {
  findDetail, listForClaimant, listForItem, lockItem, findCore, priorForUser, countSince, countRecentOnItem, countFailedSince, insertClaim, setScore,
  accountCreatedAt, countRecentOnItemByNewAccounts, countFailedByUserSince, countSuspiciousByUserSince,
  countByStatuses, idsByStatuses, insertAnswers, listAnswersForFinder, questionIdsForClaim, setMark,
  otherAnswersOnItem, duplicateClaimIds, rejectedAnswersReplayed,
  staleUnderReview, staleChats, claimIdsToPurge, purgeAnswers, insertConversation, findConversationByClaim,
  closeConversation, insertSystemMessage, conversationsByClaims, touch,
};
