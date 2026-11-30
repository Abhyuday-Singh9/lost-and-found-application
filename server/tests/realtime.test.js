// Phase 6 (WebSocket side): real Socket.IO clients against a real HTTP server.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const { io: connectClient } = require('socket.io-client');
const { app, db, resetDb, makeUser, outbox, createItem } = require('./helpers');
const { get, post, claimInChat, claimUnderReview, correctAnswers } = require('./chatHelpers');
const { attachRealtime } = require('../src/realtime/socket');
const { idle } = require('../src/realtime/subscribers');
const { env } = require('../src/config/env');
const notificationsService = require('../src/services/notificationsService');

let server;
let io;
let url;
const open = new Set();

test.before(async () => {
  await resetDb();
  server = http.createServer(app);
  io = attachRealtime(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
test.beforeEach(() => notificationsService._emailThrottle.reset());
test.after(async () => {
  for (const s of open) s.close();
  await idle();
  await new Promise((r) => io.close(r)); // also closes the http server
  await db.destroy();
});

const connect = (token, { wait = true } = {}) =>
  new Promise((resolve, reject) => {
    const s = connectClient(url, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
    open.add(s);
    if (!wait) return resolve(s);
    s.once('connect', () => resolve(s));
    s.once('connect_error', (e) => { s.close(); reject(e); });
  });
const connectAs = (u) => connect(u.token);
const ask = (s, event, payload) => new Promise((resolve) => s.emit(event, payload, resolve));
const nextEvent = (s, event, ms = 1500) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out waiting for "${event}"`)), ms);
    s.once(event, (p) => { clearTimeout(t); resolve(p); });
  });
// Resolves with everything received for `event` during `ms` (used to prove something does NOT arrive).
const collect = (s, event, ms = 400) =>
  new Promise((resolve) => {
    const got = [];
    const h = (p) => got.push(p);
    s.on(event, h);
    setTimeout(() => { s.off(event, h); resolve(got); }, ms);
  });

test('handshake: no token, garbage token and suspended accounts are refused; a valid token connects', async () => {
  await assert.rejects(connect(''), /UNAUTHORIZED/);
  await assert.rejects(connect('not.a.jwt'), /TOKEN_INVALID/);
  const u = await makeUser();
  const s = await connectAs(u);
  assert.ok(s.connected);
  s.close();

  const banned = await makeUser();
  await db('users').where({ id: banned.user.id }).update({ status: 'suspended' });
  await assert.rejects(connectAs(banned), /ACCOUNT_RESTRICTED/);
});

test('only the two parties can join a claim room; strangers learn nothing and hear nothing', async () => {
  const { finder, claimant, claim } = await claimInChat();
  const stranger = await makeUser();
  const [sf, sc, ss] = await Promise.all([connectAs(finder), connectAs(claimant), connectAs(stranger)]);

  const denied = await ask(ss, 'claim:join', { claim_id: claim.id });
  const missing = await ask(ss, 'claim:join', { claim_id: '00000000-0000-4000-8000-000000000000' });
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, 'NOT_FOUND');
  assert.deepEqual(denied, missing, 'cannot distinguish "not yours" from "does not exist"');

  const jf = await ask(sf, 'claim:join', { claim_id: claim.id });
  const jc = await ask(sc, 'claim:join', { claim_id: claim.id });
  assert.deepEqual([jf.ok, jf.role, jc.ok, jc.role], [true, 'finder', true, 'claimant']);
  assert.equal(jf.conversation_status, 'open');

  const heard = collect(ss, 'message:new');
  const typing = collect(ss, 'typing');
  const sent = await ask(sc, 'message:send', { claim_id: claim.id, body: 'only for the finder' });
  assert.equal(sent.ok, true);
  assert.deepEqual(await heard, []);
  assert.deepEqual(await typing, []);
});

test('message:send persists first, acks the sender, and reaches the other party live without any ids', async () => {
  const { finder, claimant, claim, conversationId } = await claimInChat();
  const [sf, sc] = await Promise.all([connectAs(finder), connectAs(claimant)]);
  await ask(sf, 'claim:join', { claim_id: claim.id });
  await ask(sc, 'claim:join', { claim_id: claim.id });

  const incoming = nextEvent(sf, 'message:new');
  const ack = await ask(sc, 'message:send', { claim_id: claim.id, body: 'Is the crack bottom left?', client_id: 'tmp-1' });
  assert.equal(ack.ok, true);
  assert.equal(ack.client_id, 'tmp-1');
  assert.equal(ack.message.body, 'Is the crack bottom left?');

  const got = await incoming;
  assert.equal(got.claim_id, claim.id);
  assert.deepEqual([got.message.id, got.message.sender_role, got.message.sender_alias], [ack.message.id, 'claimant', claimant.user.alias]);
  const wire = JSON.stringify(got);
  for (const secret of [finder.user.id, claimant.user.id, finder.email, claimant.email, 'sender_id']) assert.ok(!wire.includes(secret), `payload leaked ${secret}`);

  const row = await db('messages').where({ id: ack.message.id }).first();
  assert.equal(row.conversation_id, conversationId);
  assert.equal(row.body, 'Is the crack bottom left?');

  // contact details are masked on the socket path too, and the sender is told
  const masked = await ask(sc, 'message:send', { claim_id: claim.id, body: 'ring 98765 43210' });
  assert.deepEqual([masked.ok, masked.masked, masked.warnings], [true, true, ['phone']]);
  assert.equal(masked.message.body, 'ring [phone hidden]');
});

test('typing indicators reach the other joined party, never the sender, never unjoined sockets', async () => {
  const { finder, claimant, claim } = await claimInChat();
  const [sf, sc] = await Promise.all([connectAs(finder), connectAs(claimant)]);
  await ask(sf, 'claim:join', { claim_id: claim.id });

  // the claimant has NOT joined the room yet: their typing is ignored
  const silent = collect(sf, 'typing');
  await ask(sc, 'typing', { claim_id: claim.id });
  assert.deepEqual(await silent, []);

  await ask(sc, 'claim:join', { claim_id: claim.id });
  const own = collect(sc, 'typing');
  const seen = nextEvent(sf, 'typing');
  await ask(sc, 'typing', { claim_id: claim.id });
  assert.deepEqual(await seen, { claim_id: claim.id, role: 'claimant' });
  assert.deepEqual(await own, []);
});

test('read receipts are pushed to the room', async () => {
  const { finder, claimant, claim } = await claimInChat();
  const [sf, sc] = await Promise.all([connectAs(finder), connectAs(claimant)]);
  await ask(sf, 'claim:join', { claim_id: claim.id });
  await ask(sc, 'claim:join', { claim_id: claim.id });
  const sent = await ask(sc, 'message:send', { claim_id: claim.id, body: 'did you see this?' });

  const receipt = nextEvent(sc, 'message:read');
  const res = await ask(sf, 'message:read', { claim_id: claim.id, up_to_id: sent.message.id });
  assert.equal(res.ok, true);
  assert.equal(res.marked, 1);
  assert.deepEqual(await receipt, { claim_id: claim.id, reader_role: 'finder', up_to_id: sent.message.id });
  assert.ok((await db('messages').where({ id: sent.message.id }).first()).read_at);
});

test('a claim event reaches the finder\'s open session as notification:new in under a second, and online users get no email', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const item = (await createItem(finder)).body.item;
  const answers = await correctAnswers(finder, item.id);

  const sf = await connectAs(finder);
  const note = nextEvent(sf, 'notification:new', 1000);
  const upd = nextEvent(sf, 'claim:updated', 1000);
  const t0 = Date.now();
  const sub = await post(claimant, `/api/items/${item.id}/claims`, { answers });
  assert.equal(sub.status, 201);

  const n = await note;
  assert.ok(Date.now() - t0 < 1000, 'delivered within a second');
  assert.equal(n.notification.type, 'claim.new');
  assert.equal(n.unread_count, 1);
  assert.deepEqual(await upd, { claim_id: sub.body.claim.id, status: 'under_review' });
  await idle();
  assert.equal(outbox.filter((m) => m.to === finder.email && m.subject.startsWith('Lost & Found:')).length, 0, 'online: no email');

  // marking read in one tab updates the badge in the others
  const badge = nextEvent(sf, 'notification:read');
  await post(finder, `/api/notifications/${n.notification.id}/read`);
  assert.deepEqual(await badge, { unread_count: 0 });
});

test('someone looking at the chat is not also pinged; once they leave the room they are', async () => {
  const { finder, claimant, claim } = await claimInChat();
  await idle();
  const [sf, sc] = await Promise.all([connectAs(finder), connectAs(claimant)]);
  await ask(sf, 'claim:join', { claim_id: claim.id });
  await ask(sc, 'claim:join', { claim_id: claim.id });

  const chatPings = async () => (await get(finder, '/api/notifications')).body.notifications.filter((n) => n.type === 'chat.message').length;
  await ask(sc, 'message:send', { claim_id: claim.id, body: 'finder is watching the chat' });
  assert.equal(await chatPings(), 0);

  await ask(sf, 'claim:leave', { claim_id: claim.id });
  await ask(sc, 'message:send', { claim_id: claim.id, body: 'finder navigated away' });
  assert.equal(await chatPings(), 1);
});

test('the socket is dropped when its access token expires, so a stale token cannot stay connected', async () => {
  const u = await makeUser();
  const short = jwt.sign({ sub: u.user.id }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: 5 });
  const s = await connect(short);
  const expired = nextEvent(s, 'auth:expired', 10000);
  const closed = nextEvent(s, 'disconnect', 10000);
  await expired;
  assert.equal(await closed, 'io server disconnect');
});

test('a suspended user is cut off on their next action, not at token expiry', async () => {
  const { finder, claimant, claim } = await claimInChat();
  const sc = await connectAs(claimant);
  await ask(sc, 'claim:join', { claim_id: claim.id });
  assert.equal((await ask(sc, 'message:send', { claim_id: claim.id, body: 'before the ban' })).ok, true);

  await db('users').where({ id: claimant.user.id }).update({ status: 'suspended' });
  const gone = nextEvent(sc, 'disconnect', 2000);
  const r = await ask(sc, 'message:send', { claim_id: claim.id, body: 'after the ban' });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'ACCOUNT_RESTRICTED');
  await gone;
  assert.equal(await db('messages').where({ type: 'text' }).where('body', 'after the ban').first(), undefined, 'nothing was stored');
  void finder;
});

test('malformed or oversized socket payloads get a clean error, never a crash', async () => {
  const { claimant, claim } = await claimInChat();
  const s = await connectAs(claimant);
  await ask(s, 'claim:join', { claim_id: claim.id });
  for (const bad of [
    { claim_id: 'nope', body: 'x' },
    { claim_id: claim.id },
    { claim_id: claim.id, body: 'x', admin: true },
    { claim_id: claim.id, body: 'a'.repeat(2500) },
    { claim_id: claim.id, body: 42 },
    null,
  ]) {
    const r = await ask(s, 'message:send', bad);
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'VALIDATION_ERROR');
  }
  const tooLong = await ask(s, 'message:send', { claim_id: claim.id, body: 'a'.repeat(1500) });
  assert.equal(tooLong.error.code, 'MESSAGE_TOO_LONG');
  assert.equal((await ask(s, 'message:send', { claim_id: claim.id, body: 'still alive' })).ok, true);
  s.emit('message:send'); // no payload, no ack: must not throw on the server
  assert.equal((await ask(s, 'claim:join', { claim_id: claim.id })).ok, true);
});

test('reconnect: whatever was missed while offline is recovered with after_id', async () => {
  const { finder, claimant, claim } = await claimInChat();
  const sc = await connectAs(claimant);
  await ask(sc, 'claim:join', { claim_id: claim.id });
  const first = await ask(sc, 'message:send', { claim_id: claim.id, body: 'seen live' });

  const sf = await connectAs(finder);
  await ask(sf, 'claim:join', { claim_id: claim.id });
  const lastSeen = first.message.id;
  sf.close(); // the finder drops off
  await ask(sc, 'message:send', { claim_id: claim.id, body: 'missed 1' });
  await ask(sc, 'message:send', { claim_id: claim.id, body: 'missed 2' });

  const back = await get(finder, `/api/claims/${claim.id}/messages?after_id=${lastSeen}`);
  assert.deepEqual(back.body.messages.map((m) => m.body), ['missed 1', 'missed 2']);
  const notes = (await get(finder, '/api/notifications')).body;
  assert.ok(notes.notifications.some((n) => n.type === 'chat.message'), 'and a notification was waiting');
});

test('a rejected claim closes the chat: sends fail, the room gets the system line', async () => {
  const { finder, claimant, claim } = await claimInChat();
  const [sf, sc] = await Promise.all([connectAs(finder), connectAs(claimant)]);
  await ask(sf, 'claim:join', { claim_id: claim.id });
  await ask(sc, 'claim:join', { claim_id: claim.id });

  const line = nextEvent(sc, 'message:new', 2000);
  const upd = nextEvent(sc, 'claim:updated', 2000);
  assert.equal((await post(finder, `/api/claims/${claim.id}/reject`, { reason: 'other' })).status, 200);
  const m = await line;
  assert.deepEqual([m.message.type, m.message.sender_role, m.message.body], ['system', null, 'This claim was declined.']);
  assert.deepEqual(await upd, { claim_id: claim.id, status: 'rejected' });
  const r = await ask(sc, 'message:send', { claim_id: claim.id, body: 'wait!' });
  assert.equal(r.error.code, 'CHAT_CLOSED');
});

test('a claim with no chat yet: joining works (to wait for it) but sending is refused', async () => {
  const { claimant, claim } = await claimUnderReview();
  const s = await connectAs(claimant);
  const j = await ask(s, 'claim:join', { claim_id: claim.id });
  assert.deepEqual([j.ok, j.conversation_status], [true, null]);
  assert.equal((await ask(s, 'message:send', { claim_id: claim.id, body: 'hi' })).error.code, 'CHAT_NOT_OPEN');
});
