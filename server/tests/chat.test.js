// Phase 6 (REST side): chat access control, persistence, sanitising, contact masking, pagination, read receipts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, resetDb, makeUser, auth } = require('./helpers');
const { get, post, say, claimUnderReview, claimInChat } = require('./chatHelpers');
const chatService = require('../src/services/chatService');
const { env } = require('../src/config/env');
const { registerSubscribers, idle } = require('../src/realtime/subscribers');

test.before(async () => { await resetDb(); registerSubscribers(); });
test.after(async () => { await idle(); await db.destroy(); });

test('no chat until the finder opens it; strangers always get 404', async () => {
  const { finder, claimant, claim } = await claimUnderReview();
  const early = await say(claimant, claim.id, 'hello?');
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, 'CHAT_NOT_OPEN');
  const empty = await get(claimant, `/api/claims/${claim.id}/messages`);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.messages, []);
  assert.equal(empty.body.conversation_status, null);

  const stranger = await makeUser();
  const missing = '00000000-0000-4000-8000-000000000000';
  for (const [method, url, payload] of [
    ['get', `/api/claims/${claim.id}/messages`, undefined],
    ['post', `/api/claims/${claim.id}/messages`, { body: 'hi' }],
    ['post', `/api/claims/${claim.id}/messages/read`, {}],
  ]) {
    const r = await request(app)[method](url).set(auth(stranger)).send(payload);
    const gone = await request(app)[method](url.replace(claim.id, missing)).set(auth(stranger)).send(payload);
    assert.equal(r.status, 404, `${method} ${url}`);
    assert.deepEqual(r.body, gone.body, 'a stranger cannot tell "not yours" from "does not exist"');
  }
  assert.equal((await request(app).get(`/api/claims/${claim.id}/messages`)).status, 401);
  void finder;
});

test('messages round-trip in order, identified by role and alias only', async () => {
  const { finder, claimant, claim } = await claimInChat();
  assert.equal((await say(finder, claim.id, 'Which side is the crack on?')).status, 201);
  assert.equal((await say(claimant, claim.id, 'Bottom left corner.')).status, 201);

  for (const viewer of [finder, claimant]) {
    const res = await get(viewer, `/api/claims/${claim.id}/messages`);
    assert.equal(res.status, 200);
    assert.equal(res.body.conversation_status, 'open');
    const m = res.body.messages;
    assert.equal(m.length, 3);
    assert.equal(m[0].type, 'system');
    assert.equal(m[0].sender_role, null);
    assert.equal(m[0].sender_alias, null);
    assert.deepEqual(m.slice(1).map((x) => [x.sender_role, x.sender_alias, x.body]), [
      ['finder', finder.user.alias, 'Which side is the crack on?'],
      ['claimant', claimant.user.alias, 'Bottom left corner.'],
    ]);
    const text = JSON.stringify(res.body);
    for (const secret of [finder.user.id, claimant.user.id, finder.email, claimant.email, 'sender_id', 'user_id']) assert.ok(!text.includes(secret), `leaked ${secret}`);
  }
});

test('input is sanitised and validated', async () => {
  const { claimant, claim } = await claimInChat();
  const tags = await say(claimant, claim.id, '  <b>bold</b> <img src=x onerror=alert(1)>text\u200B  ');
  assert.equal(tags.status, 201);
  assert.equal(tags.body.message.body, 'bold text');

  const empty = await say(claimant, claim.id, ' <i></i> \u200B ');
  assert.equal(empty.status, 400);
  assert.equal(empty.body.error.code, 'EMPTY_MESSAGE');

  const long = await say(claimant, claim.id, 'a'.repeat(1001));
  assert.equal(long.status, 400);
  assert.equal(long.body.error.code, 'MESSAGE_TOO_LONG');
  assert.equal((await say(claimant, claim.id, 'a'.repeat(2001))).status, 400);
  assert.equal((await post(claimant, `/api/claims/${claim.id}/messages`, { body: 'x', type: 'system' })).status, 400); // strict keys
  assert.equal((await post(claimant, `/api/claims/${claim.id}/messages`, {})).status, 400);
  assert.equal((await say(claimant, claim.id, 'a'.repeat(1000))).status, 201); // exactly the limit is fine
});

test('contact details are masked (and reported) before anything is stored', async () => {
  const { finder, claimant, claim, conversationId } = await claimInChat();
  const res = await say(claimant, claim.id, 'Call me on 98765 43210 or mail jo.hn@gmail.com, or see www.example.org/me');
  assert.equal(res.status, 201);
  assert.deepEqual([...res.body.warnings].sort(), ['email', 'phone', 'url']);
  assert.equal(res.body.masked, true);
  assert.equal(res.body.message.body, 'Call me on [phone hidden] or mail [email hidden], or see [link hidden]');

  const stored = await db('messages').where({ conversation_id: conversationId, type: 'text' }).first();
  assert.ok(!/\d{5}|gmail|example\.org/.test(stored.body), `unmasked data reached the DB: ${stored.body}`);
  const seen = JSON.stringify((await get(finder, `/api/claims/${claim.id}/messages`)).body);
  assert.ok(!/98765|gmail|example\.org/.test(seen));

  const clean = await say(claimant, claim.id, 'The case has a small tear near the camera.');
  assert.deepEqual(clean.body.warnings, []);
  assert.equal(clean.body.masked, false);
});

test('pagination: newest page, older pages, and after_id sync for reconnects', async () => {
  const { finder, claimant, claim } = await claimInChat();
  const sent = [];
  for (let i = 1; i <= 5; i++) sent.push((await say(i % 2 ? finder : claimant, claim.id, `message ${i}`)).body.message);

  const page1 = (await get(finder, `/api/claims/${claim.id}/messages?limit=2`)).body;
  assert.deepEqual(page1.messages.map((m) => m.body), ['message 4', 'message 5']);
  assert.equal(page1.has_more_before, true);

  const page2 = (await get(finder, `/api/claims/${claim.id}/messages?limit=2&before_id=${page1.messages[0].id}`)).body;
  assert.deepEqual(page2.messages.map((m) => m.body), ['message 2', 'message 3']);

  const missed = (await get(finder, `/api/claims/${claim.id}/messages?after_id=${sent[2].id}`)).body;
  assert.deepEqual(missed.messages.map((m) => m.body), ['message 4', 'message 5']);
  assert.equal((await get(finder, `/api/claims/${claim.id}/messages?after_id=${sent[4].id}`)).body.messages.length, 0);

  assert.equal((await get(finder, `/api/claims/${claim.id}/messages?after_id=1&before_id=5`)).status, 400);
  assert.equal((await get(finder, `/api/claims/${claim.id}/messages?limit=1000`)).status, 400);
});

test('read receipts mark only the other party\'s text messages', async () => {
  const { finder, claimant, claim } = await claimInChat();
  const a = (await say(claimant, claim.id, 'one')).body.message;
  await say(claimant, claim.id, 'two');
  const mine = (await say(finder, claim.id, 'finder says hi')).body.message;

  assert.equal((await post(finder, `/api/claims/${claim.id}/messages/read`, { up_to_id: a.id })).body.marked, 1);
  assert.equal((await post(finder, `/api/claims/${claim.id}/messages/read`, {})).body.marked, 1); // the rest
  assert.equal((await post(finder, `/api/claims/${claim.id}/messages/read`, {})).body.marked, 0); // idempotent

  const rows = (await get(claimant, `/api/claims/${claim.id}/messages`)).body.messages;
  assert.ok(rows.filter((m) => m.sender_role === 'claimant').every((m) => m.read_at), 'claimant messages are read');
  assert.equal(rows.find((m) => m.id === mine.id).read_at, null, 'the finder\'s own message is not marked by the finder');
  assert.equal(rows.find((m) => m.type === 'system').read_at, null, 'system lines are never receipts');
});

test('rejecting closes the chat for both sides but history stays readable', async () => {
  const { finder, claimant, claim } = await claimInChat();
  await say(claimant, claim.id, 'before the decision');
  assert.equal((await post(finder, `/api/claims/${claim.id}/reject`, { reason: 'other' })).status, 200);
  await idle();

  for (const u of [finder, claimant]) {
    const r = await say(u, claim.id, 'too late');
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'CHAT_CLOSED');
  }
  const hist = (await get(finder, `/api/claims/${claim.id}/messages`)).body;
  assert.equal(hist.conversation_status, 'closed');
  assert.ok(hist.messages.some((m) => m.body === 'before the decision'));
  assert.ok(hist.messages.some((m) => m.type === 'system' && /declined/.test(m.body)), 'a system line records the decision');
});

test('the 72 hour window for follow-up questions is enforced even before the expiry job runs', async () => {
  const { claimant, claim } = await claimInChat();
  await db('conversations').where({ claim_id: claim.id }).update({ created_at: new Date(Date.now() - 73 * 3600 * 1000) });
  const r = await say(claimant, claim.id, 'still there?');
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'CHAT_EXPIRED');
});

test('approved claims keep chatting (handover coordination); approval leaves a system line', async () => {
  const { finder, claimant, claim } = await claimInChat();
  assert.equal((await post(finder, `/api/claims/${claim.id}/approve`)).status, 200);
  await idle();
  const r = await say(claimant, claim.id, 'Thank you! When can we meet?');
  assert.equal(r.status, 201);
  const msgs = (await get(claimant, `/api/claims/${claim.id}/messages`)).body.messages;
  assert.ok(msgs.some((m) => m.type === 'system' && m.body === 'The finder approved this claim.'));
});

test('message rate limit: 20 per minute per user, shared across REST and sockets', async () => {
  const { claimant, finder, claim } = await claimInChat();
  const before = env.RATE_LIMIT_ENABLED;
  env.RATE_LIMIT_ENABLED = true;
  chatService._sendWindow.reset();
  try {
    for (let i = 0; i < 20; i++) assert.equal((await say(claimant, claim.id, `msg ${i}`)).status, 201, `message ${i}`);
    const blocked = await say(claimant, claim.id, 'one too many');
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, 'RATE_LIMITED');
    assert.equal((await say(finder, claim.id, 'the other side is unaffected')).status, 201);
  } finally {
    env.RATE_LIMIT_ENABLED = before;
    chatService._sendWindow.reset();
  }
});

test('the service itself refuses unverified senders (the socket path skips the REST middleware)', async () => {
  const { finder, claim } = await claimInChat();
  const unverified = { ...finder.user, email_verified_at: null };
  await assert.rejects(chatService.sendMessage(claim.id, unverified, { body: 'hi' }), (e) => e.code === 'EMAIL_NOT_VERIFIED' && e.status === 403);
  await assert.rejects(chatService.markRead(claim.id, unverified, 1), (e) => e.code === 'EMAIL_NOT_VERIFIED');
  assert.equal((await say(finder, claim.id, 'still fine when verified')).status, 201);
});
