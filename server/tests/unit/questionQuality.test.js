const test = require('node:test');
const assert = require('node:assert/strict');
const { questionProblem, questionSetProblem, revealedIn } = require('../../src/services/questionQuality');

test('yes/no and too-short questions are rejected', () => {
  for (const q of ['Is it black?', 'Does it have a case?', 'Was there a sticker on it', 'Colour?', 'Can you tell me']) {
    assert.ok(questionProblem({ question: q }), q);
  }
});

test('open questions pass', () => {
  for (const q of ['What sticker is on the back?', 'Describe the lock screen wallpaper.', 'What colour is the phone case?', 'Last characters of the IMEI?']) {
    assert.equal(questionProblem({ question: q, expected_answer: 'ZQ4721QZ' }), null, q);
  }
});

test('trivial expected answers and self-answering questions are rejected', () => {
  assert.ok(questionProblem({ question: 'What is written inside?', expected_answer: 'yes' }));
  assert.ok(questionProblem({ question: 'What is written inside?', expected_answer: 'n/a' }));
  assert.ok(questionProblem({ question: 'The red dragon sticker is where?', expected_answer: 'red dragon' }));
  assert.equal(questionProblem({ question: 'What is written inside?', expected_answer: 'for Anna' }), null);
  assert.ok(questionProblem({ question: 'What colour is the item?', expected_answer: 'black' }));
  assert.ok(questionProblem({ question: 'What mark is on the item?', expected_answer: 'aaaa' }));
});

test('verification question sets require enough evidence to resist lucky guesses', () => {
  const choices = [
    { answer_type: 'choice', choices: ['a', 'b', 'c'] },
    { answer_type: 'choice', choices: ['a', 'b', 'c'] },
    { answer_type: 'choice', choices: ['a', 'b', 'c'] },
  ];
  assert.ok(questionSetProblem(choices));
  assert.equal(questionSetProblem([{ answer_type: 'exact' }, ...choices]), null);
  assert.equal(questionSetProblem([{ answer_type: 'free_text' }]), null);
});

test('answers revealed in public text are detected (whole phrases only)', () => {
  assert.ok(revealedIn('blue case', 'Black phone with a blue case found near the market'));
  assert.ok(!revealedIn('blue', 'A blueberry muffin'));
  assert.ok(!revealedIn('7', 'room 7 downstairs')); // too short to be meaningful
  assert.ok(!revealedIn('ZQ4721QZ', 'Black phone found near the market'));
});
