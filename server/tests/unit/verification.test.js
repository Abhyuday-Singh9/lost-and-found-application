const test = require('node:test');
const assert = require('node:assert/strict');
const {
  exactMatches, choiceMatches, evaluateAnswers, questionBits, stage1Outcome, tolerance, levenshtein, levenshteinWithin,
} = require('../../src/services/verification');

const OPTS = { passPercent: 50, failEvenWithFreeText: false };

test('exact answers ignore case, punctuation and spacing', () => {
  assert.ok(exactMatches('Red Sticker', '  red   sticker! '));
  assert.ok(!exactMatches('Red Sticker', 'blue sticker'));
  assert.ok(!exactMatches('abc', ''));
});

test('typo tolerance: letters get 1-2 typos, numbers and short strings get none', () => {
  assert.ok(exactMatches('ZQ4721QZ', 'zq4721qq'));      // 8 chars, 1 typo
  assert.ok(!exactMatches('ZQ4721QZ', 'zq4721xx'));     // 2 typos on 8 chars
  assert.ok(!exactMatches('4721', '4722'));              // numeric: never fuzzy
  assert.ok(!exactMatches('12345678', '12345679'));      // numeric: never fuzzy
  assert.ok(!exactMatches('cat', 'cut'));                // short: never fuzzy
  assert.equal(tolerance('abcdefghijkl'), 2);
  assert.equal(tolerance('abcdefghijk'), 1);
  assert.equal(tolerance('black'), 0);
  assert.equal(levenshtein('kitten', 'sitting'), 3);
  assert.equal(levenshtein('😀', '😁'), 1);
  assert.equal(levenshteinWithin('abcdefghijk', 'xbcdefghijk', 1), 1);
});

test('choice answers need an exact (normalised) match', () => {
  assert.ok(choiceMatches('Blue', ' blue '));
  assert.ok(!choiceMatches('blue', 'blu'));
});

test('evaluateAnswers: weighted score over objective questions, free text excluded', () => {
  const qs = [
    { id: 'a', answer_type: 'choice', weight: 1, expected: 'blue' },
    { id: 'b', answer_type: 'exact', weight: 3, expected: 'ZQ4721QZ' },
    { id: 'c', answer_type: 'free_text', weight: 1, expected: 'whatever' },
  ];
  const r = evaluateAnswers(qs, new Map([['a', 'red'], ['b', 'zq4721qz'], ['c', 'anything']]));
  assert.equal(r.score, 75); // 3 of 4 weight
  assert.equal(r.hasFreeText, true);
  assert.deepEqual(r.perAnswer.map((p) => p.auto_match), [false, true, null]);
});

test('evaluateAnswers: all free text => score null', () => {
  const r = evaluateAnswers([{ id: 'a', answer_type: 'free_text', weight: 1 }], new Map([['a', 'x']]));
  assert.equal(r.score, null);
  assert.equal(stage1Outcome(r, OPTS), 'under_review');
});

test('evidence bits keep lucky choice guesses away from the finder', () => {
  const questions = [
    { id: 'a', answer_type: 'choice', weight: 1, expected: 'blue', bits: questionBits({ answer_type: 'choice' }, { optionCount: 3 }) },
    { id: 'b', answer_type: 'choice', weight: 1, expected: 'red', bits: questionBits({ answer_type: 'choice' }, { optionCount: 3 }) },
  ];
  const correct = evaluateAnswers(questions, new Map([['a', 'blue'], ['b', 'red']]));
  assert.equal(correct.score, 100);
  assert.ok(correct.evidence.earned < 6);
  assert.equal(stage1Outcome(correct, { ...OPTS, minBits: 6 }), 'under_review'); // cap at the evidence this set can provide

  const strongerQuestions = [
    { id: 'typed', answer_type: 'exact', weight: 1, expected: 'ZQ4721QZ', bits: 8 },
    { id: 'choice', answer_type: 'choice', weight: 1, expected: 'blue', bits: 2 },
  ];
  const stronger = evaluateAnswers(strongerQuestions, new Map([['typed', 'wrong'], ['choice', 'blue']]));
  assert.equal(stronger.score, 50);
  assert.equal(stronger.evidence.earned, 2);
  assert.equal(stage1Outcome(stronger, { ...OPTS, minBits: 6 }), 'auto_failed');
  assert.equal(stage1Outcome(evaluateAnswers(strongerQuestions, new Map([['typed', 'ZQ4721QZ'], ['choice', 'blue']])), { ...OPTS, minBits: 6 }), 'under_review');
});

test('stage1Outcome follows guide 7.2', () => {
  assert.equal(stage1Outcome({ score: 50, hasFreeText: false }, OPTS), 'under_review');
  assert.equal(stage1Outcome({ score: 49.99, hasFreeText: false }, OPTS), 'auto_failed');
  assert.equal(stage1Outcome({ score: 0, hasFreeText: true }, OPTS), 'under_review');
  assert.equal(stage1Outcome({ score: 0, hasFreeText: true }, { ...OPTS, failEvenWithFreeText: true }), 'auto_failed');
});

test('numbers inside longer answers are exact (wrong model / amount must not pass)', () => {
  for (const [e, g] of [
    ['iPhone 13 Pro Max', 'iPhone 14 Pro Max'],
    ['Samsung S21 Ultra', 'Samsung S22 Ultra'],
    ['3 keys with red keychain', '4 keys with red keychain'],
    ['Rs 2500 cash and 2 cards', 'Rs 2600 cash and 2 cards'],
    ['Nike Air Max 90', 'Nike Air Max 95'],
  ]) assert.ok(!exactMatches(e, g), `${e} must not match ${g}`);
  assert.ok(exactMatches('iPhone 13 Pro Max', 'iphone 13 pro maks')); // letter typo still fine
  assert.ok(exactMatches('iPhone 13 Pro Max', 'iPhone 13ProMax'.replace('13P', '13 P'))); // spacing typo fine
});

test('short words and first-letter changes are not forgiven', () => {
  assert.ok(!exactMatches('black', 'blank'));
  assert.ok(!exactMatches('blue mountains', 'blue fountains'));
  assert.ok(exactMatches('blue mountains', 'blue mountians')); // real typo, same first letters
});

test('answerFingerprint uses hashes and is order independent', () => {
  const { answerFingerprint } = require('../../src/services/verification');
  const a = answerFingerprint([{ question_id: 'q2', answer_hash: 'h2' }, { question_id: 'q1', answer_hash: 'h1' }]);
  const b = answerFingerprint([{ question_id: 'q1', answer_hash: 'h1' }, { question_id: 'q2', answer_hash: 'h2' }]);
  assert.equal(a, b);
  assert.notEqual(a, answerFingerprint([{ question_id: 'q1', answer_hash: 'h1' }, { question_id: 'q2', answer_hash: 'hX' }]));
});
