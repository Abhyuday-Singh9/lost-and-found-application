// ALLOWLIST serializers for claims. Two audiences with very different visibility:
//   claimant: own status only. NEVER scores, per-answer results, expected answers, or the finder's identity.
//   finder (and admin): the claimant's ALIAS + answers + auto results + expected answers. Never claimant_id/email.
const C = require('../config/constants');
const { decrypt } = require('../utils/crypto');

const parseChoices = (v) => (v ? (typeof v === 'string' ? JSON.parse(v) : v) : null);
const REASON_VISIBLE = new Set(['rejected', 'cancelled', 'expired']);
// The claimant keeps the conversation while arranging and after finishing the handover (history stays readable).
const CHAT_VISIBLE = new Set(['chat_open', 'approved', 'handover_pending', 'completed']);

function claimantClaim(row, { conversationId = null } = {}) {
  return {
    id: row.id,
    role: 'claimant',
    item: { id: row.item_id, title: row.item_title, status: row.item_status },
    finder_alias: row.finder_alias,
    status: row.status, // auto_failed is shown as "Not verified" by the UI; no reason, no score
    attempt_no: row.attempt_no,
    max_attempts: C.CLAIM_MAX_ATTEMPTS_PER_ITEM,
    decision_reason: REASON_VISIBLE.has(row.status) ? row.final_decision_reason : null,
    conversation_id: CHAT_VISIBLE.has(row.status) ? conversationId : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function finderClaim(row, answers, { conversationId = null, role = 'finder' } = {}) {
  return {
    id: row.id,
    role,
    item: { id: row.item_id, title: row.item_title, status: row.item_status },
    claimant_alias: row.claimant_alias,
    status: row.status,
    auto_score: row.auto_score === null ? null : Number(row.auto_score),
    attempt_no: row.attempt_no,
    decision_reason: row.final_decision_reason,
    conversation_id: conversationId,
    answers: answers.map((a) => ({
      question_id: a.question_id,
      position: a.position,
      question: a.question,
      answer_type: a.answer_type,
      choices: parseChoices(a.choices_json),
      answer: decrypt(a.answer_enc),
      auto_match: a.auto_match === null ? null : Boolean(a.auto_match),
      finder_mark: a.finder_mark,
      expected_answer: a.expected_answer_enc ? decrypt(a.expected_answer_enc) : null,
    })),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// Compact row for the finder's list of claims on one item.
function finderClaimSummary(row) {
  return {
    id: row.id,
    claimant_alias: row.claimant_alias,
    status: row.status,
    auto_score: row.auto_score === null ? null : Number(row.auto_score),
    attempt_no: row.attempt_no,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// The question form shown to a claimant: question text + choices ONLY.
function claimFormQuestion(q) {
  return {
    id: q.id,
    position: q.position,
    question: q.question,
    answer_type: q.answer_type,
    choices: parseChoices(q.choices_json),
  };
}

module.exports = { claimantClaim, finderClaim, finderClaimSummary, claimFormQuestion };
