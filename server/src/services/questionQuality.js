// Pure rules that stop finders from posting verification questions anyone could guess (guide 7.1).
// No DB, no env: unit-tested directly.
const C = require('../config/constants');
const { normalizeAnswer } = require('../utils/crypto');
const { questionBits } = require('./verification');

const YES_NO_START = /^(is|are|was|were|does|do|did|has|have|had|can|could|will|would|should|shall|may)\b/i;
const TRIVIAL_ANSWERS = new Set([
  'yes', 'no', 'true', 'false', 'none', 'nothing', 'na', 'ok', 'okay', 'idk', 'unknown', 'dont know', 'not sure',
]);
const BASIC_COLORS = new Set([
  'black', 'white', 'red', 'blue', 'green', 'yellow', 'orange', 'pink', 'purple', 'brown', 'grey', 'gray', 'silver', 'gold',
]);
const MAX_QUESTION_CHARS = 300;

/** Returns a human-readable problem, or null when the question is acceptable. */
function questionProblem({ question, expected_answer: expected }) {
  const text = String(question || '').trim();
  if (text.split(/\s+/).length < 3) return 'Ask a full question (at least 3 words).';
  if (text.length > MAX_QUESTION_CHARS) return `Keep the question under ${MAX_QUESTION_CHARS} characters.`;
  if (YES_NO_START.test(text)) {
    return 'Ask an open question, not a yes/no one: anyone can guess those. (e.g. "What sticker is on the back?")';
  }
  if (expected) {
    const a = normalizeAnswer(expected);
    if (a.length < 2 || TRIVIAL_ANSWERS.has(a) || /^(.)\1+$/u.test(a)) return 'The expected answer is too easy to guess.';
    if (C.QUESTION_REJECT_BASIC_COLOR_ANSWERS && BASIC_COLORS.has(a)) {
      return 'A plain colour is too easy to guess. Ask about something only the owner would know (a sticker, scratch, contents...).';
    }
    if (` ${normalizeAnswer(text)} `.includes(` ${a} `)) return 'The question already contains its own answer.';
  }
  return null;
}

/** True when `answer` appears as a whole phrase in any of the public texts (title, description...). */
function revealedIn(answer, ...publicTexts) {
  const a = normalizeAnswer(answer);
  if (a.length < 3) return false; // single digits / 2-letter words would match everything
  return publicTexts.some((t) => ` ${normalizeAnswer(t)} `.includes(` ${a} `));
}

function questionSetProblem(questions) {
  let objective = 0;
  let bits = 0;
  for (const q of questions || []) {
    if (q.answer_type === 'free_text') continue;
    objective += 1;
    bits += questionBits(q, { exactBits: C.CLAIM_EXACT_BITS, optionCount: q.choices?.length || 0 });
  }
  if (!objective || bits >= C.CLAIM_MIN_EVIDENCE_BITS) return null;
  return 'Add at least one question with a typed answer, or more multiple-choice questions: right now a lucky guess could pass.';
}

module.exports = { questionProblem, questionSetProblem, revealedIn };
