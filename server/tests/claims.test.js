// Phase 5 acceptance: claim form, scoring, attempt limits, finder review, chat opening, approve/reject,
// item status + history, and "claimants never learn what was wrong / what the answers are".
const test = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, resetDb, makeUser, auth, createItem } = require('./helpers');
const claimsService = require('../src/services/claimsService');

test.before(resetDb);
test.after(() => db.destroy());

const OBJECTIVE_ONLY = [
  { question: 'Which side is the charging port on?', answer_type: 'choice', expected_answer: 'left side', choices: ['left side', 'right side', 'top edge'] },
  { question: 'Last characters of the IMEI?', answer_type: 'exact', expected_answer: 'ZQ4721QZ' },
  { question: 'What sticker is on the back?', answer_type: 'exact', expected_answer: 'red dragon sticker' },
];
const ALL_FREE_TEXT = [
  { question: 'Describe the lock screen wallpaper.', answer_type: 'free_text', expected_answer: 'blue mountains' },
  { question: 'What is stored in the notes app?', answer_type: 'free_text', expected_answer: 'shopping list' },
  { question: 'Any scratches on the screen?', answer_type: 'free_text' },
];

const get = (u, url) => request(app).get(url).set(auth(u));
const post = (u, url, body) => request(app).post(url).set(auth(u)).send(body);

async function postFound(finder, questions) {
  const res = await createItem(finder, questions ? { questions } : {});
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.item;
}

test('claim eligibility applies account-level and new-account item protections', () => {
  const base = { prior: [], dailyCount: 0, now: new Date() };
  assert.equal(claimsService.eligibility({ ...base, userFailedWeek: 8 }).code, 'TOO_MANY_FAILED');
  assert.equal(claimsService.eligibility({ ...base, userSuspicious: 2 }).code, 'ACCOUNT_RESTRICTED');
  assert.equal(claimsService.eligibility({ ...base, newAccount: true, itemNewAccountHour: 5 }).code, 'ITEM_BUSY');
  assert.equal(claimsService.eligibility({ ...base, newAccount: true, itemFailed24h: 5 }).code, 'ITEM_PROTECTED');
  assert.equal(claimsService.eligibility({ ...base, newAccount: false, itemFailed24h: 5 }).ok, true);
});

test('new accounts cannot crowd an item after five attempts in one hour', async () => {
  const finder = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);
  const answers = await answersFor(finder, item.id, { correct: true });

  for (let i = 0; i < 5; i += 1) {
    const claimant = await makeUser();
    assert.equal((await submit(claimant, item.id, answers)).status, 201);
  }

  const nextClaimant = await makeUser();
  const form = await get(nextClaimant, `/api/items/${item.id}/claim-form`);
  assert.equal(form.body.attempts.blocked_code, 'ITEM_BUSY');
  const blocked = await submit(nextClaimant, item.id, answers);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, 'ITEM_BUSY');
});

/** Correct answers (from the owner view) or deliberately wrong ones. */
async function answersFor(finder, itemId, { correct }) {
  const owner = (await get(finder, `/api/items/${itemId}`)).body.item;
  return owner.questions.map((q) => ({
    question_id: q.id,
    answer: correct
      ? q.expected_answer ?? 'some free text answer'
      : q.answer_type === 'choice'
        ? q.choices.find((c) => c !== q.expected_answer)
        : 'completely wrong',
  }));
}

const submit = (u, itemId, answers, extra = {}) => post(u, `/api/items/${itemId}/claims`, { answers, ...extra });
const itemStatus = async (finder, itemId) => (await get(finder, `/api/items/${itemId}`)).body.item;
const backdate = (claimId, hours) =>
  db('claims').where({ id: claimId }).update({ created_at: new Date(Date.now() - hours * 3600 * 1000) });

test('claim form shows questions only; own/lost/unauthenticated/unverified are refused', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);

  const form = await get(claimant, `/api/items/${item.id}/claim-form`);
  assert.equal(form.status, 200);
  assert.equal(form.body.questions.length, 3);
  assert.equal(form.body.attempts.can_submit, true);
  assert.equal(form.body.attempts.max, 3);
  const text = JSON.stringify(form.body);
  for (const secret of ['ZQ4721QZ', 'red dragon', 'expected_answer', finder.user.id, finder.email]) assert.ok(!text.includes(secret), `form leaked ${secret}`);
  // a choice question lists its options but never says which is right
  assert.deepEqual(form.body.questions[0].choices, ['left side', 'right side', 'top edge']);

  assert.equal((await get(finder, `/api/items/${item.id}/claim-form`)).status, 403); // own item
  assert.equal((await request(app).get(`/api/items/${item.id}/claim-form`)).status, 401);
  const unverified = await makeUser({ verify: false });
  assert.equal((await get(unverified, `/api/items/${item.id}/claim-form`)).status, 403);

  const lost = (await createItem(finder, { type: 'lost', questions: [] })).body.item;
  const r = await get(claimant, `/api/items/${lost.id}/claim-form`);
  assert.equal(r.status, 400);
  assert.equal(r.body.error.code, 'NOT_CLAIMABLE');
});

test('happy path: submit -> finder reviews -> open chat -> approve; item + history follow', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);

  const sub = await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }));
  assert.equal(sub.status, 201, JSON.stringify(sub.body));
  const claim = sub.body.claim;
  assert.equal(claim.status, 'under_review');
  assert.equal(claim.attempt_no, 1);
  for (const k of ['auto_score', 'answers', 'auto_match', 'finder_mark', 'expected_answer', 'claimant_alias']) assert.ok(!(k in claim), `claimant view has ${k}`);

  assert.equal((await itemStatus(finder, item.id)).status, 'claim_pending');

  // finder sees the claim by alias, with answers + auto results
  const list = await get(finder, `/api/items/${item.id}/claims`);
  assert.equal(list.body.claims.length, 1);
  assert.equal(list.body.claims[0].claimant_alias, claimant.user.alias);
  assert.ok(!JSON.stringify(list.body).includes(claimant.email));
  assert.ok(!JSON.stringify(list.body).includes(claimant.user.id));

  const view = (await get(finder, `/api/claims/${claim.id}`)).body.claim;
  assert.equal(view.role, 'finder');
  assert.equal(view.auto_score, 100);
  assert.equal(view.answers.length, 3);
  assert.ok(view.answers.every((a) => a.auto_match === true));
  assert.equal(view.answers[1].expected_answer, 'ZQ4721QZ');

  // approving straight from under_review is illegal: cross-questioning comes first
  const early = await post(finder, `/api/claims/${claim.id}/approve`);
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, 'ILLEGAL_TRANSITION');

  const marks = await post(finder, `/api/claims/${claim.id}/review`, {
    marks: view.answers.map((a) => ({ question_id: a.question_id, mark: 'correct' })),
  });
  assert.equal(marks.status, 200);
  assert.ok(marks.body.claim.answers.every((a) => a.finder_mark === 'correct'));

  const chat = await post(finder, `/api/claims/${claim.id}/open-chat`);
  assert.equal(chat.status, 200);
  assert.equal(chat.body.claim.status, 'chat_open');
  assert.ok(chat.body.claim.conversation_id);
  const seenByClaimant = (await get(claimant, `/api/claims/${claim.id}`)).body.claim;
  assert.equal(seenByClaimant.status, 'chat_open');
  assert.equal(seenByClaimant.conversation_id, chat.body.claim.conversation_id);
  const sys = await db('messages').where({ conversation_id: chat.body.claim.conversation_id });
  assert.equal(sys.length, 1);
  assert.equal(sys[0].type, 'system');

  // only the finder may approve
  assert.equal((await post(claimant, `/api/claims/${claim.id}/approve`)).status, 403);
  const stranger = await makeUser();
  assert.equal((await post(stranger, `/api/claims/${claim.id}/approve`)).status, 404);

  const ok = await post(finder, `/api/claims/${claim.id}/approve`);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.claim.status, 'approved');
  const after = await itemStatus(finder, item.id);
  assert.equal(after.status, 'verified');
  const trail = after.history.map((h) => `${h.from_status}>${h.to_status}`);
  assert.deepEqual(trail, ['draft>active', 'active>claim_pending', 'claim_pending>verified']);

  // a verified item no longer accepts claims
  const late = await makeUser();
  const lateForm = await get(late, `/api/items/${item.id}/claim-form`);
  assert.equal(lateForm.status, 409);
  assert.equal(lateForm.body.error.code, 'ITEM_NOT_OPEN');
  const lateSubmit = await submit(late, item.id, await answersFor(finder, item.id, { correct: true }));
  assert.equal(lateSubmit.status, 409);
  assert.equal(lateSubmit.body.error.code, 'ITEM_NOT_OPEN');
});

test('auto-fail: low objective score never reaches the finder, reveals no score, item stays active', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);

  const sub = await submit(claimant, item.id, await answersFor(finder, item.id, { correct: false }));
  assert.equal(sub.status, 201);
  assert.equal(sub.body.claim.status, 'auto_failed');
  const text = JSON.stringify(sub.body);
  for (const k of ['auto_score', 'auto_match', 'expected', 'ZQ4721QZ', 'red dragon', 'wrong']) assert.ok(!text.includes(k), `response leaked ${k}`);

  assert.equal((await itemStatus(finder, item.id)).status, 'active');
  assert.equal((await get(finder, `/api/items/${item.id}/claims`)).body.claims.length, 0);
  // the finder cannot open a failed attempt directly either
  assert.equal((await get(finder, `/api/claims/${sub.body.claim.id}`)).status, 404);
  // but the claimant can still see their own status
  assert.equal((await get(claimant, `/api/claims/${sub.body.claim.id}`)).body.claim.status, 'auto_failed');
});

test('attempt limits: cooldown between attempts, 3 attempts per item, then blocked', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);
  const wrong = await answersFor(finder, item.id, { correct: false });

  const a1 = await submit(claimant, item.id, wrong);
  assert.equal(a1.body.claim.attempt_no, 1);

  const tooSoon = await submit(claimant, item.id, wrong);
  assert.equal(tooSoon.status, 429);
  assert.equal(tooSoon.body.error.code, 'COOLDOWN');
  const form = (await get(claimant, `/api/items/${item.id}/claim-form`)).body.attempts;
  assert.equal(form.can_submit, false);
  assert.equal(form.blocked_code, 'COOLDOWN');
  assert.ok(form.retry_at);

  await backdate(a1.body.claim.id, 25);
  const a2 = await submit(claimant, item.id, wrong);
  assert.equal(a2.status, 201);
  assert.equal(a2.body.claim.attempt_no, 2);

  await backdate(a2.body.claim.id, 25);
  const a3 = await submit(claimant, item.id, wrong);
  assert.equal(a3.status, 201);
  assert.equal(a3.body.claim.attempt_no, 3);

  await backdate(a3.body.claim.id, 25);
  const a4 = await submit(claimant, item.id, wrong);
  assert.equal(a4.status, 429);
  assert.equal(a4.body.error.code, 'MAX_ATTEMPTS');
  assert.equal((await get(claimant, `/api/items/${item.id}/claim-form`)).body.attempts.blocked_code, 'MAX_ATTEMPTS');
});

test('only one open claim per user per item, even under concurrent submits', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);
  const right = await answersFor(finder, item.id, { correct: true });

  const results = await Promise.all([submit(claimant, item.id, right), submit(claimant, item.id, right), submit(claimant, item.id, right)]);
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409, 409].sort(), JSON.stringify(results.map((r) => r.body)));
  assert.equal((await db('claims').where({ item_id: item.id }).count({ n: '*' }).first()).n, 1);
  assert.equal((await submit(claimant, item.id, right)).body.error.code, 'CLAIM_ALREADY_ACTIVE');
});

test('answer validation: all questions, no unknown ids, choices must be offered, strict keys', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);
  const right = await answersFor(finder, item.id, { correct: true });

  const missing = await submit(claimant, item.id, right.slice(1));
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error.code, 'ANSWERS_MISMATCH');

  const unknown = await submit(claimant, item.id, [...right.slice(1), { question_id: '11111111-1111-4111-8111-111111111111', answer: 'x' }]);
  assert.equal(unknown.body.error.code, 'ANSWERS_MISMATCH');

  const dup = await submit(claimant, item.id, [right[0], right[0], right[1]]);
  assert.equal(dup.body.error.code, 'ANSWERS_MISMATCH');

  const badChoice = await submit(claimant, item.id, [{ ...right[0], answer: 'purple' }, right[1], right[2]]);
  assert.equal(badChoice.body.error.code, 'INVALID_CHOICE');

  const blank = await submit(claimant, item.id, [{ ...right[1], answer: '   ' }, right[0], right[2]]);
  assert.equal(blank.status, 400);

  const extraKey = await post(claimant, `/api/items/${item.id}/claims`, { answers: right, status: 'approved' });
  assert.equal(extraKey.status, 400);

  assert.equal((await db('claims').where({ item_id: item.id }).count({ n: '*' }).first()).n, 0);
});

test('all-free-text items always go to the finder with no auto score', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const sub = await submit(claimant, item.id, await answersFor(finder, item.id, { correct: false }));
  assert.equal(sub.body.claim.status, 'under_review');
  const view = (await get(finder, `/api/claims/${sub.body.claim.id}`)).body.claim;
  assert.equal(view.auto_score, null);
  assert.ok(view.answers.every((a) => a.auto_match === null));
});

test('reject: reason must be a preset; item reopens; ordinary rejection allows a later retry', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const claim = (await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }))).body.claim;
  assert.equal((await itemStatus(finder, item.id)).status, 'claim_pending');

  assert.equal((await post(finder, `/api/claims/${claim.id}/reject`, { reason: 'because I said so' })).status, 400);
  assert.equal((await post(finder, `/api/claims/${claim.id}/reject`, {})).status, 400);
  assert.equal((await post(claimant, `/api/claims/${claim.id}/reject`, { reason: 'other' })).status, 403);

  const rej = await post(finder, `/api/claims/${claim.id}/reject`, { reason: 'cannot_describe_item' });
  assert.equal(rej.status, 200);
  assert.equal(rej.body.claim.status, 'rejected');
  assert.equal((await itemStatus(finder, item.id)).status, 'active');

  const seen = (await get(claimant, `/api/claims/${claim.id}`)).body.claim;
  assert.equal(seen.status, 'rejected');
  assert.equal(seen.decision_reason, 'cannot_describe_item');

  // an ordinary rejection is not a ban: it uses up one attempt and the normal cooldown applies
  const tooSoon = await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }));
  assert.equal(tooSoon.status, 429);
  assert.equal(tooSoon.body.error.code, 'COOLDOWN');
  await backdate(claim.id, 48);
  const retry = await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }));
  assert.equal(retry.status, 201);
  assert.equal(retry.body.claim.attempt_no, 2);

  // a rejected claim cannot be approved or re-opened
  assert.equal((await post(finder, `/api/claims/${claim.id}/approve`)).status, 409);
  assert.equal((await post(finder, `/api/claims/${claim.id}/open-chat`)).status, 409);
});

test('two claimants: approving one rejects the other, item verified once', async () => {
  const finder = await makeUser();
  const a = await makeUser();
  const b = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const answers = await answersFor(finder, item.id, { correct: true });
  const ca = (await submit(a, item.id, answers)).body.claim;
  const cb = (await submit(b, item.id, answers)).body.claim;
  assert.equal((await get(finder, `/api/items/${item.id}/claims`)).body.claims.length, 2);

  await post(finder, `/api/claims/${cb.id}/open-chat`);
  await post(finder, `/api/claims/${ca.id}/open-chat`);
  assert.equal((await post(finder, `/api/claims/${ca.id}/approve`)).body.claim.status, 'approved');

  const bView = (await get(b, `/api/claims/${cb.id}`)).body.claim;
  assert.equal(bView.status, 'rejected');
  assert.equal(bView.decision_reason, 'item_claimed_by_other');
  assert.equal((await db('conversations').where({ claim_id: cb.id }).first()).status, 'closed');
  assert.equal((await itemStatus(finder, item.id)).status, 'verified');

  // the second claim can no longer be approved
  const again = await post(finder, `/api/claims/${cb.id}/approve`);
  assert.equal(again.status, 409);
});

test('cancel: claimant withdraws, item reopens; others cannot cancel', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const claim = (await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }))).body.claim;

  assert.equal((await post(finder, `/api/claims/${claim.id}/cancel`)).status, 403);
  assert.equal((await post(await makeUser(), `/api/claims/${claim.id}/cancel`)).status, 404);

  const res = await post(claimant, `/api/claims/${claim.id}/cancel`);
  assert.equal(res.body.claim.status, 'cancelled');
  assert.equal((await itemStatus(finder, item.id)).status, 'active');
  assert.equal((await post(claimant, `/api/claims/${claim.id}/cancel`)).status, 409); // already final
});

test('cancelling an approved claim puts the item back on the board', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const claim = (await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }))).body.claim;
  await post(finder, `/api/claims/${claim.id}/open-chat`);
  await post(finder, `/api/claims/${claim.id}/approve`);
  assert.equal((await itemStatus(finder, item.id)).status, 'verified');
  await post(claimant, `/api/claims/${claim.id}/cancel`);
  assert.equal((await itemStatus(finder, item.id)).status, 'active');
});

test('review marks: finder only, only on this claim\'s questions, only while open', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const claim = (await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }))).body.claim;
  const qid = (await get(finder, `/api/claims/${claim.id}`)).body.claim.answers[0].question_id;

  assert.equal((await post(claimant, `/api/claims/${claim.id}/review`, { marks: [{ question_id: qid, mark: 'correct' }] })).status, 403);
  const bad = await post(finder, `/api/claims/${claim.id}/review`, { marks: [{ question_id: '22222222-2222-4222-8222-222222222222', mark: 'wrong' }] });
  assert.equal(bad.body.error.code, 'UNKNOWN_QUESTION');
  assert.equal((await post(finder, `/api/claims/${claim.id}/review`, { marks: [{ question_id: qid, mark: 'maybe' }] })).status, 400);

  await post(finder, `/api/claims/${claim.id}/reject`, { reason: 'other' });
  const closed = await post(finder, `/api/claims/${claim.id}/review`, { marks: [{ question_id: qid, mark: 'wrong' }] });
  assert.equal(closed.body.error.code, 'CLAIM_NOT_REVIEWABLE');
});

test('IDOR: strangers cannot read claims, lists, or see finder-only data', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const stranger = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const claim = (await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }))).body.claim;

  assert.equal((await get(stranger, `/api/claims/${claim.id}`)).status, 404);
  assert.equal((await get(stranger, `/api/claims/00000000-0000-4000-8000-000000000000`)).status, 404); // same answer as "not yours"
  assert.equal((await get(stranger, `/api/items/${item.id}/claims`)).status, 403);
  assert.equal((await get(claimant, `/api/items/${item.id}/claims`)).status, 403);
  assert.equal((await request(app).get(`/api/claims/${claim.id}`)).status, 401);
  assert.equal((await get(stranger, '/api/claims/mine')).body.claims.length, 0);
  assert.equal((await get(claimant, '/api/claims/mine')).body.claims.length, 1);
});

test('claimant-facing responses never contain finder-only fields or planted secrets', async () => {
  const finder = await makeUser({ full_name: 'Finder Realname' });
  const claimant = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);
  const claim = (await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }))).body.claim;
  await post(finder, `/api/claims/${claim.id}/open-chat`);

  const FORBIDDEN = ['auto_score', 'auto_match', 'finder_mark', 'expected_answer', 'expected_answer_enc', 'answers', 'user_id', 'claimant_id', 'finder_id', 'email', 'full_name', 'password_hash', 'private_notes'];
  const SECRETS = ['ZQ4721QZ', 'red dragon', 'PRIVATE-NOTE-XYZ', 'Finder Realname', finder.email, finder.user.id, claimant.user.id];
  const urls = [`/api/claims/${claim.id}`, '/api/claims/mine', `/api/items/${item.id}/claim-form`];
  for (const url of urls) {
    const res = await get(claimant, url);
    assert.equal(res.status, 200, url);
    const walk = (v) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { assert.ok(!FORBIDDEN.includes(k), `${url} leaked key ${k}`); walk(x); }
    };
    walk(res.body);
    const text = JSON.stringify(res.body);
    for (const s of SECRETS) assert.ok(!text.includes(s), `${url} leaked ${s}`);
  }
  // the finder's view shows the claimant by alias only
  const fv = JSON.stringify((await get(finder, `/api/claims/${claim.id}`)).body);
  for (const s of [claimant.email, claimant.user.id]) assert.ok(!fv.includes(s), `finder view leaked ${s}`);
});

test('identical answers from different accounts are flagged in the audit log', async () => {
  const finder = await makeUser();
  const a = await makeUser();
  const b = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const answers = await answersFor(finder, item.id, { correct: true });
  await submit(a, item.id, answers);
  const second = (await submit(b, item.id, answers)).body.claim;
  const log = await db('audit_logs').where({ action: 'claim.duplicate_answers', entity_id: second.id });
  assert.equal(log.length, 1);
  assert.equal(log[0].actor_id, b.user.id);
});

test('answer sets rejected by the finder are auto-failed when another account replays them', async () => {
  const finder = await makeUser();
  const firstClaimant = await makeUser();
  const secondClaimant = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);
  const answers = await answersFor(finder, item.id, { correct: true });
  const first = (await submit(firstClaimant, item.id, answers)).body.claim;
  assert.equal((await post(finder, `/api/claims/${first.id}/reject`, { reason: 'answers_incorrect' })).status, 200);

  const replay = await submit(secondClaimant, item.id, answers);
  assert.equal(replay.status, 201);
  assert.equal(replay.body.claim.status, 'auto_failed');
  const visibleClaims = (await get(finder, `/api/items/${item.id}/claims`)).body.claims;
  assert.deepEqual(visibleClaims.map((claim) => claim.id), [first.id]);
});

test('linking your own lost report is optional and must be yours', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const other = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const answers = await answersFor(finder, item.id, { correct: true });
  const theirLost = (await createItem(other, { type: 'lost', questions: [] })).body.item;
  const myLost = (await createItem(claimant, { type: 'lost', questions: [] })).body.item;

  const bad = await submit(claimant, item.id, answers, { lost_item_id: theirLost.id });
  assert.equal(bad.body.error.code, 'INVALID_LOST_ITEM');
  const ok = await submit(claimant, item.id, answers, { lost_item_id: myLost.id });
  assert.equal(ok.status, 201);
  assert.equal((await db('claims').where({ id: ok.body.claim.id }).first()).lost_item_id, myLost.id);
});

test('expireStaleClaims: idle reviews and long chats expire and the item reopens', async () => {
  const finder = await makeUser();
  const c1 = await makeUser();
  const c2 = await makeUser();
  const idleItem = await postFound(finder, ALL_FREE_TEXT);
  const chatItem = await postFound(finder, ALL_FREE_TEXT);
  const idle = (await submit(c1, idleItem.id, await answersFor(finder, idleItem.id, { correct: true }))).body.claim;
  const chatty = (await submit(c2, chatItem.id, await answersFor(finder, chatItem.id, { correct: true }))).body.claim;
  await post(finder, `/api/claims/${chatty.id}/open-chat`);

  assert.equal(await claimsService.expireStaleClaims(new Date()), 0); // nothing is stale yet

  await db('claims').where({ id: idle.id }).update({ updated_at: new Date(Date.now() - 8 * 86400000) });
  await db('conversations').where({ claim_id: chatty.id }).update({ created_at: new Date(Date.now() - 73 * 3600000) });
  assert.equal(await claimsService.expireStaleClaims(new Date()), 2);

  assert.equal((await get(c1, `/api/claims/${idle.id}`)).body.claim.status, 'expired');
  assert.equal((await get(c2, `/api/claims/${chatty.id}`)).body.claim.status, 'expired');
  assert.equal((await itemStatus(finder, idleItem.id)).status, 'active');
  assert.equal((await itemStatus(finder, chatItem.id)).status, 'active');
  assert.equal((await db('conversations').where({ claim_id: chatty.id }).first()).status, 'closed');
  assert.equal(await claimsService.expireStaleClaims(new Date()), 0); // idempotent
});

test('a fraud-style rejection (suspicious_behavior) is permanent for that claimant and item', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const claim = (await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }))).body.claim;
  assert.equal((await post(finder, `/api/claims/${claim.id}/reject`, { reason: 'suspicious_behavior' })).status, 200);
  await backdate(claim.id, 48);
  const retry = await submit(claimant, item.id, await answersFor(finder, item.id, { correct: true }));
  assert.equal(retry.status, 403);
  assert.equal(retry.body.error.code, 'CLAIM_REJECTED');
  const form = await get(claimant, `/api/items/${item.id}/claim-form`);
  assert.equal(form.body.attempts.can_submit, false);
  assert.equal(form.body.attempts.cooldown_hours, 24);
});

test('losing to another claimant does not cost attempts: retry is possible right away if the item reopens', async () => {
  const finder = await makeUser();
  const a = await makeUser();
  const b = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const answers = await answersFor(finder, item.id, { correct: true });
  const ca = (await submit(a, item.id, answers)).body.claim;
  const cb = (await submit(b, item.id, answers)).body.claim;
  await post(finder, `/api/claims/${ca.id}/open-chat`);
  assert.equal((await post(finder, `/api/claims/${ca.id}/approve`)).status, 200);
  assert.equal((await get(b, `/api/claims/${cb.id}`)).body.claim.decision_reason, 'item_claimed_by_other');
  await post(a, `/api/claims/${ca.id}/cancel`); // the approved claimant backs out -> item reopens
  assert.equal((await itemStatus(finder, item.id)).status, 'active');
  const retry = await submit(b, item.id, answers); // no cooldown: b did nothing wrong
  assert.equal(retry.status, 201);
  assert.equal(retry.body.claim.attempt_no, 2);
});

test('claimant answers are encrypted at rest; the finder still reads them', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const answers = (await answersFor(finder, item.id, { correct: true })).map((a, i) => (i === 0 ? { ...a, answer: 'CLAIMANT-SECRET-ANSWER' } : a));
  const claim = (await submit(claimant, item.id, answers)).body.claim;
  const rows = await db('claim_answers').where({ claim_id: claim.id });
  assert.equal(rows.length, 3);
  for (const r of rows) {
    assert.ok(!r.answer_enc.toString('utf8').includes('CLAIMANT-SECRET'));
    assert.match(r.answer_hash, /^[0-9a-f]{64}$/);
  }
  const cols = await db.raw('SHOW COLUMNS FROM claim_answers');
  assert.ok(!cols[0].some((c) => c.Field === 'answer_text'), 'plaintext column must not exist');
  const view = (await get(finder, `/api/claims/${claim.id}`)).body.claim;
  assert.ok(view.answers.some((a) => a.answer === 'CLAIMANT-SECRET-ANSWER'));
});

test('purgeOldAnswers deletes old answers after the retention window but preserves the claim record', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);
  const failed = (await submit(claimant, item.id, await answersFor(finder, item.id, { correct: false }))).body.claim;
  await db('claims').where({ id: failed.id }).update({ updated_at: new Date(Date.now() - 91 * 86400000) });

  assert.equal(await claimsService.purgeOldAnswers(new Date()), 3);
  assert.equal(Number((await db('claim_answers').where({ claim_id: failed.id }).count({ n: '*' }).first()).n), 0);
  const claim = await db('claims').where({ id: failed.id }).first();
  assert.equal(claim.status, 'auto_failed');
  assert.ok(claim.answers_purged_at);
});

test('free-text questions are not a bypass: wrong objective answers still auto-fail a mixed item', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const mixed = [OBJECTIVE_ONLY[0], OBJECTIVE_ONLY[1], { question: 'Describe the lock screen wallpaper.', answer_type: 'free_text', expected_answer: 'blue mountains' }];
  const item = await postFound(finder, mixed);
  const sub = await submit(claimant, item.id, await answersFor(finder, item.id, { correct: false }));
  assert.equal(sub.body.claim.status, 'auto_failed');
  assert.equal((await itemStatus(finder, item.id)).status, 'active');
});

test('identical answers are flagged even when the attempts fail', async () => {
  const finder = await makeUser();
  const a = await makeUser();
  const b = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);
  const wrong = await answersFor(finder, item.id, { correct: false });
  await submit(a, item.id, wrong);
  const second = (await submit(b, item.id, wrong)).body.claim;
  assert.equal(second.status, 'auto_failed');
  const log = await db('audit_logs').where({ action: 'claim.duplicate_answers', entity_id: second.id });
  assert.equal(log.length, 1);
});

test('many failed attempts on one item raise a brute-force flag (and an event)', async () => {
  const { claimEvents } = require('../src/services/claimStatus');
  const seen = [];
  const listener = (e) => e.type === 'item.bruteforce_suspected' && seen.push(e);
  claimEvents.on('event', listener);
  const finder = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);
  const wrong = await answersFor(finder, item.id, { correct: false });
  for (let i = 0; i < 5; i++) {
    const u = await makeUser();
    assert.equal((await submit(u, item.id, wrong)).body.claim.status, 'auto_failed');
    const flagged = await db('audit_logs').where({ action: 'claim.bruteforce_suspected', entity_id: item.id });
    assert.equal(flagged.length, i === 4 ? 1 : 0, `after ${i + 1} failures`);
  }
  claimEvents.off('event', listener);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].finderId, finder.user.id);
});

test('per-item hourly cap: distributed guessing is slowed down (429 ITEM_BUSY)', async () => {
  const { v4: uuid } = require('uuid');
  const finder = await makeUser();
  const ghost = await makeUser();
  const item = await postFound(finder, OBJECTIVE_ONLY);
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: uuid(), item_id: item.id, claimant_id: ghost.user.id, status: 'expired', attempt_no: i + 1 }));
  await db('claims').insert(rows);
  const someone = await makeUser();
  const res = await submit(someone, item.id, await answersFor(finder, item.id, { correct: true }));
  assert.equal(res.status, 429);
  assert.equal(res.body.error.code, 'ITEM_BUSY');
});

test('finder decisions are written to the audit log', async () => {
  const finder = await makeUser();
  const a = await makeUser();
  const b = await makeUser();
  const item = await postFound(finder, ALL_FREE_TEXT);
  const answers = await answersFor(finder, item.id, { correct: true });
  const ca = (await submit(a, item.id, answers)).body.claim;
  const cb = (await submit(b, item.id, answers)).body.claim;
  await post(finder, `/api/claims/${ca.id}/review`, { marks: [{ question_id: answers[0].question_id, mark: 'correct' }] });
  await post(finder, `/api/claims/${ca.id}/open-chat`);
  await post(finder, `/api/claims/${ca.id}/approve`);
  const actions = (await db('audit_logs').where({ actor_id: finder.user.id }).orderBy('id')).map((r) => r.action);
  for (const need of ['claim.reviewed', 'claim.chat_opened', 'claim.approved']) assert.ok(actions.includes(need), `missing ${need}: ${actions}`);
  const approved = await db('audit_logs').where({ action: 'claim.approved', entity_id: ca.id }).first();
  assert.equal(approved.actor_id, finder.user.id);
});
