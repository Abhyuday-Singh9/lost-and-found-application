// Shared setup for the Phase 6 tests: a finder and a claimant with a claim already in cross-questioning.
const assert = require('node:assert/strict');
const { app, request, makeUser, auth, createItem } = require('./helpers');

const get = (u, url) => request(app).get(url).set(auth(u));
const post = (u, url, body) => request(app).post(url).set(auth(u)).send(body);
const put = (u, url, body) => request(app).put(url).set(auth(u)).send(body);

async function correctAnswers(finder, itemId) {
  const item = (await get(finder, `/api/items/${itemId}`)).body.item;
  return item.questions.map((q) => ({ question_id: q.id, answer: q.expected_answer ?? 'a free text answer' }));
}

/** finder posts a found item, claimant claims it with correct answers (under_review). No chat yet. */
async function claimUnderReview({ itemOver } = {}) {
  const finder = await makeUser();
  const claimant = await makeUser();
  const created = await createItem(finder, itemOver);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const item = created.body.item;
  const sub = await post(claimant, `/api/items/${item.id}/claims`, { answers: await correctAnswers(finder, item.id) });
  assert.equal(sub.status, 201, JSON.stringify(sub.body));
  assert.equal(sub.body.claim.status, 'under_review');
  return { finder, claimant, item, claim: sub.body.claim };
}

/** ... and the finder has opened the chat (claim = chat_open, conversation exists). */
async function claimInChat(opts) {
  const ctx = await claimUnderReview(opts);
  const opened = await post(ctx.finder, `/api/claims/${ctx.claim.id}/open-chat`);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  return { ...ctx, conversationId: opened.body.claim.conversation_id };
}

const say = (u, claimId, body) => post(u, `/api/claims/${claimId}/messages`, { body });

/** ... and the finder approved the claim (claim approved, item verified). The handover is not arranged yet. */
async function claimApproved(opts) {
  const ctx = await claimInChat(opts);
  const r = await post(ctx.finder, `/api/claims/${ctx.claim.id}/approve`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return ctx;
}

const meetPayload = (over = {}) => ({
  method: 'police_station',
  meet_at: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
  meet_location_text: 'Imphal Police Station, main gate',
  ...over,
});

/** ... and the finder arranged the handover (claim + item handover_pending, code issued). */
async function handoverScheduled(opts) {
  const ctx = await claimApproved(opts);
  const r = await post(ctx.finder, `/api/claims/${ctx.claim.id}/handover`, meetPayload());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return ctx;
}

/** The claimant fetches their one-time code. */
async function codeFor(ctx) {
  const r = await get(ctx.claimant, `/api/claims/${ctx.claim.id}/handover/code`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.code;
}

const wrongCodeFor = (code) => (code === '000000' ? '000001' : '000000');
const verify = (u, claimId, code) => post(u, `/api/claims/${claimId}/handover/verify`, { code });

module.exports = { get, post, put, say, claimUnderReview, claimInChat, correctAnswers, claimApproved, meetPayload, handoverScheduled, codeFor, wrongCodeFor, verify };
