// Pure answer-scoring logic for Stage 1 (guide 7.1 / 7.2). No DB, no env, easy to unit test.
const { normalizeAnswer } = require('../utils/crypto');
const MAX_COMPARE_CHARS = 600;

function levenshtein(a, b) {
  if (a === b) return 0;
  const x = Array.from(a);
  const y = Array.from(b);
  if (!x.length) return y.length;
  if (!y.length) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length];
}

function levenshteinWithin(a, b, max) {
  if (a === b) return 0;
  if (max <= 0) return 1;
  const x = Array.from(a);
  const y = Array.from(b);
  if (Math.abs(x.length - y.length) > max) return max + 1;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return Math.min(prev[y.length], max + 1);
}

// How many typos we forgive in an `exact` answer. Short answers get ZERO tolerance ("black" must
// not match "blank"); longer ones get 1-2 edits, and only ever in the letters (see exactMatches).
function tolerance(expectedNorm) {
  const compact = expectedNorm.replace(/\s/g, '');
  const length = Array.from(compact).length;
  if (length < 8 || /^\p{N}+$/u.test(compact)) return 0;
  return length < 12 ? 1 : 2;
}

const digitRuns = (s) => s.match(/\p{N}+/gu) || [];

function exactMatches(expected, given) {
  const e = normalizeAnswer(expected);
  const g = normalizeAnswer(given);
  if (!e || !g) return false;
  if (e === g) return true;
  if (e.length > MAX_COMPARE_CHARS || g.length > MAX_COMPARE_CHARS) return false;

  // Numbers are facts, not typos: "iPhone 13" must never match "iPhone 14", "Rs 2500" never "Rs 2600".
  const de = digitRuns(e);
  const dg = digitRuns(g);
  if (de.length !== dg.length || de.some((d, i) => d !== dg[i])) return false;

  // A typo rarely changes the first letter of a word; a wrong guess ("mountains" vs "fountains") often does.
  const we = e.split(' ');
  const wg = g.split(' ');
  if (we.length === wg.length && we.some((w, i) => w.codePointAt(0) !== wg[i].codePointAt(0))) return false;

  const max = tolerance(e);
  return max > 0 && levenshteinWithin(e, g, max) <= max;
}

function questionBits(q, { exactBits = 8, optionCount = 0 } = {}) {
  if (q.answer_type === 'free_text') return 0;
  if (q.answer_type === 'choice') return Math.log2(Math.max(2, optionCount));
  return exactBits;
}

function choiceMatches(expected, given) {
  const e = normalizeAnswer(expected);
  return Boolean(e) && e === normalizeAnswer(given);
}

/**
 * questions: [{ id, answer_type, weight, expected }]   (expected = DECRYPTED, server-side only)
 * answers:   Map<question_id, string>
 * Returns { perAnswer: [{ question_id, auto_match }], score, hasFreeText }
 *   - free_text answers get auto_match = null and are not part of the score
 *   - score = weighted % of objective questions answered correctly, or null if there are none
 */
function evaluateAnswers(questions, answers) {
  let total = 0;
  let got = 0;
  let hasFreeText = false;
  let earnedBits = 0;
  let totalBits = 0;
  const perAnswer = questions.map((q) => {
    const given = answers.get(q.id) ?? '';
    if (q.answer_type === 'free_text') {
      hasFreeText = true;
      return { question_id: q.id, auto_match: null };
    }
    const weight = Number(q.weight) || 1;
    const ok = q.answer_type === 'choice' ? choiceMatches(q.expected, given) : exactMatches(q.expected, given);
    total += weight;
    const bits = (Number(q.bits) || 0) * weight;
    totalBits += bits;
    if (ok) {
      got += weight;
      earnedBits += bits;
    }
    return { question_id: q.id, auto_match: ok };
  });
  const score = total === 0 ? null : Math.round((got / total) * 10000) / 100;
  const round2 = (n) => Math.round(n * 100) / 100;
  return { perAnswer, score, hasFreeText, evidence: { earned: round2(earnedBits), total: round2(totalBits) } };
}

function hasEnoughEvidence(evidence, minBits) {
  if (!evidence || !(minBits > 0)) return true;
  return evidence.earned + 1e-9 >= Math.min(minBits, evidence.total);
}

// Stage-1 outcome. `submitted` is transient: it always moves on in the same transaction.
function stage1Outcome({ score, hasFreeText, evidence }, { passPercent, failEvenWithFreeText, minBits = 0 }) {
  if (score === null) return 'under_review'; // nothing objective to grade: the finder decides
  if (score >= passPercent && hasEnoughEvidence(evidence, minBits)) return 'under_review';
  if (hasFreeText && !failEvenWithFreeText) return 'under_review';
  return 'auto_failed';
}

// Fingerprint used to spot several accounts submitting identical answers to one item.
// rows: [{ question_id, answer_hash }] where answer_hash = hmacAnswer(question_id, answer).
function answerFingerprint(rows) {
  return [...rows]
    .sort((a, b) => (a.question_id < b.question_id ? -1 : 1))
    .map((r) => `${r.question_id}=${r.answer_hash}`)
    .join('|');
}

module.exports = {
  evaluateAnswers, questionBits, hasEnoughEvidence, stage1Outcome, exactMatches, choiceMatches,
  levenshtein, levenshteinWithin, tolerance, answerFingerprint,
};
