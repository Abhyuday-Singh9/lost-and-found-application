// Phase 6 (REST side): who is notified about what, inbox API, preferences, email fallback.
const test = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, resetDb, makeUser, auth, outbox, itemPayload } = require('./helpers');
const { get, post, put, say, claimUnderReview, claimInChat, correctAnswers } = require('./chatHelpers');
const { registerSubscribers, idle } = require('../src/realtime/subscribers');
const notificationsService = require('../src/services/notificationsService');
const claimsService = require('../src/services/claimsService');
const { env } = require('../src/config/env');

test.before(async () => { await resetDb(); registerSubscribers(); });
test.beforeEach(() => notificationsService._emailThrottle.reset());
test.after(async () => { await idle(); await db.destroy(); });

const inbox = async (u, qs = '') => (await get(u, `/api/notifications${qs}`)).body;
const types = (list) => list.notifications.map((n) => n.type);
const mailsTo = (u) => outbox.filter((m) => m.to === u.email && m.subject.startsWith('Lost & Found:'));

test('claim lifecycle notifies the right person with generic wording', async () => {
  const { finder, claimant, item, claim } = await claimUnderReview();
  await idle();
  const f = await inbox(finder);
  assert.deepEqual(types(f), ['claim.new']);
  assert.equal(f.unread_count, 1);
  assert.deepEqual(types(await inbox(claimant)), [], 'the claimant is not told about their own submission');

  await post(finder, `/api/claims/${claim.id}/open-chat`);
  await idle();
  assert.deepEqual(types(await inbox(claimant)), ['claim.chat_opened']);

  await post(finder, `/api/claims/${claim.id}/approve`);
  await idle();
  const c = await inbox(claimant);
  assert.deepEqual(types(c).sort(), ['claim.approved', 'claim.chat_opened']);
  assert.deepEqual(types(await inbox(finder)), ['claim.new'], 'the finder\'s own actions do not notify the finder');

  // nothing identifying or sensitive in any notification
  const all = JSON.stringify([await inbox(finder), c]);
  for (const secret of [finder.email, claimant.email, finder.user.alias, claimant.user.alias, finder.user.id, claimant.user.id, item.title, 'SECRET-A', 'ZQ4721QZ']) {
    assert.ok(!all.includes(secret), `notification leaked ${secret}`);
  }
  assert.equal(f.notifications[0].data.claim_id, claim.id); // ...but it does carry what the UI needs to link
});

test('a failed first-stage attempt notifies nobody', async () => {
  const finder = await makeUser();
  const claimant = await makeUser();
  const created = await request(app).post('/api/items').set(auth(finder)).send(itemPayload({
    questions: [
      { question: 'Which side is the charging port on?', answer_type: 'choice', expected_answer: 'left side', choices: ['left side', 'right side', 'top edge'] },
      { question: 'Last characters of the IMEI?', answer_type: 'exact', expected_answer: 'ZQ4721QZ' },
      { question: 'What sticker is on the back?', answer_type: 'exact', expected_answer: 'red dragon sticker' },
    ],
  }));
  const item = created.body.item;
  const owner = (await get(finder, `/api/items/${item.id}`)).body.item;
  const wrong = owner.questions.map((q) => ({ question_id: q.id, answer: q.answer_type === 'choice' ? 'right side' : 'completely wrong' }));
  const sub = await post(claimant, `/api/items/${item.id}/claims`, { answers: wrong });
  assert.equal(sub.body.claim.status, 'auto_failed');
  await idle();
  assert.deepEqual(types(await inbox(finder)), []);
  assert.deepEqual(types(await inbox(claimant)), []);
});

test('approving one claim tells the other claimant it went elsewhere; expiry tells both', async () => {
  const a = await claimInChat();
  const other = await makeUser();
  const sub = await post(other, `/api/items/${a.item.id}/claims`, { answers: await correctAnswers(a.finder, a.item.id) });
  assert.equal(sub.status, 201);
  await post(a.finder, `/api/claims/${a.claim.id}/approve`);
  await idle();
  const n = (await inbox(other)).notifications.find((x) => x.type === 'claim.rejected');
  assert.ok(n);
  assert.match(n.body, /another claim/);

  const b = await claimInChat();
  await db('conversations').where({ claim_id: b.claim.id }).update({ created_at: new Date(Date.now() - 80 * 3600 * 1000) });
  assert.equal(await claimsService.expireStaleClaims(new Date()) >= 1, true);
  await idle();
  assert.ok(types(await inbox(b.finder)).includes('claim.expired'));
  assert.ok(types(await inbox(b.claimant)).includes('claim.expired'));
});

test('a chat message notifies the other side once until they read it', async () => {
  const { finder, claimant, claim } = await claimInChat();
  await idle();
  const before = (await inbox(finder)).notifications.filter((n) => n.type === 'chat.message').length;
  assert.equal(before, 0);
  await say(claimant, claim.id, 'first');
  await say(claimant, claim.id, 'second');
  await say(claimant, claim.id, 'third');
  let chatNotes = (await inbox(finder)).notifications.filter((n) => n.type === 'chat.message');
  assert.equal(chatNotes.length, 1, 'three messages, one unread notification');
  assert.ok(!JSON.stringify(chatNotes).includes('first'), 'message text never goes into a notification');

  await post(finder, `/api/notifications/${chatNotes[0].id}/read`);
  await say(claimant, claim.id, 'fourth');
  chatNotes = (await inbox(finder)).notifications.filter((n) => n.type === 'chat.message');
  assert.equal(chatNotes.length, 2, 'after reading, the next message notifies again');
  assert.deepEqual((await inbox(claimant)).notifications.filter((n) => n.type === 'chat.message'), [], 'senders are not notified of their own messages');
});

test('inbox: pagination, unread filter, mark one / all read, ownership', async () => {
  const { finder, claimant } = await claimInChat();
  await idle(); // finder holds one notification (claim.new), claimant one (chat_opened)
  const mine = await inbox(finder);
  assert.equal(mine.notifications.length, 1);
  const id = mine.notifications[0].id;

  assert.equal((await inbox(finder, '?unread=true')).notifications.length, 1);
  const read = await post(finder, `/api/notifications/${id}/read`);
  assert.equal(read.status, 200);
  assert.equal(read.body.unread_count, 0);
  assert.equal(read.body.notification.read, true);
  assert.equal((await inbox(finder, '?unread=true')).notifications.length, 0);

  // somebody else's notification id is indistinguishable from a missing one
  const cn = (await inbox(claimant)).notifications[0];
  const theirs = await post(finder, `/api/notifications/${cn.id}/read`);
  const missing = await post(finder, '/api/notifications/999999999/read');
  assert.equal(theirs.status, 404);
  assert.deepEqual(theirs.body, missing.body);
  assert.equal((await inbox(claimant)).unread_count, 1, 'and it was not marked read');

  assert.equal((await post(claimant, '/api/notifications/read-all')).body.unread_count, 0);
  assert.equal((await inbox(claimant)).unread_count, 0);

  assert.equal((await request(app).get('/api/notifications')).status, 401);
  assert.equal((await get(finder, '/api/notifications?limit=500')).status, 400);
  assert.equal((await post(finder, '/api/notifications/abc/read')).status, 400);
});

test('inbox sync: after_id returns only newer notifications, oldest first', async () => {
  const { finder, claimant, claim } = await claimInChat();
  await idle();
  const first = (await inbox(claimant)).notifications[0];
  // generate a second one for the claimant
  await post(finder, `/api/claims/${claim.id}/approve`);
  await idle();
  const newer = await inbox(claimant, `?after_id=${first.id}`);
  assert.deepEqual(types(newer), ['claim.approved']);
  const olderPage = await inbox(claimant, `?limit=1`);
  assert.equal(olderPage.notifications.length, 1);
  assert.equal(olderPage.notifications[0].type, 'claim.approved', 'default order is newest first');
});

test('preferences: defaults, update, validation', async () => {
  const u = await makeUser();
  const def = (await get(u, '/api/notifications/preferences')).body.preferences;
  assert.deepEqual(def, { in_app: true, email: true, quiet_start: null, quiet_end: null, timezone: null });

  const ok = await put(u, '/api/notifications/preferences', { in_app: true, email: false, quiet_start: '22:00', quiet_end: '07:00', timezone: 'Asia/Kolkata' });
  assert.equal(ok.status, 200);
  assert.deepEqual((await get(u, '/api/notifications/preferences')).body.preferences, { in_app: true, email: false, quiet_start: '22:00', quiet_end: '07:00', timezone: 'Asia/Kolkata' });

  for (const bad of [
    { in_app: true, email: true, quiet_start: '22:00' },                                           // only one bound
    { in_app: true, email: true, quiet_start: '22:00', quiet_end: '07:00' },                       // no time zone
    { in_app: true, email: true, quiet_start: '22:00', quiet_end: '07:00', timezone: 'Mars/Base' }, // unknown zone
    { in_app: true, email: true, quiet_start: '10:00', quiet_end: '10:00', timezone: 'UTC' },      // empty window
    { in_app: true, email: true, quiet_start: '25:00', quiet_end: '07:00', timezone: 'UTC' },      // bad time
    { in_app: 'yes', email: true },                                                                 // wrong type
    { in_app: true, email: true, push: true },                                                      // unknown key
  ]) {
    assert.equal((await put(u, '/api/notifications/preferences', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await put(u, '/api/notifications/preferences', { in_app: true, email: true })).status, 200); // clearing quiet hours
  assert.equal((await request(app).put('/api/notifications/preferences').send({})).status, 401);
});

test('in-app switched off: nothing new is stored for that user', async () => {
  const { finder, item } = await claimUnderReview();
  await idle();
  assert.equal((await inbox(finder)).notifications.length, 1, 'the claim that arrived before the opt-out');

  await put(finder, '/api/notifications/preferences', { in_app: false, email: false });
  const second = await makeUser();
  const sub = await post(second, `/api/items/${item.id}/claims`, { answers: await correctAnswers(finder, item.id) });
  assert.equal(sub.status, 201, JSON.stringify(sub.body));
  await idle();
  assert.equal((await inbox(finder)).notifications.length, 1, 'the second claim stored nothing');

  await put(finder, '/api/notifications/preferences', { in_app: true, email: false });
  const third = await makeUser();
  assert.equal((await post(third, `/api/items/${item.id}/claims`, { answers: await correctAnswers(finder, item.id) })).status, 201);
  await idle();
  assert.equal((await inbox(finder)).notifications.length, 2, 'switching back on resumes delivery');
});

test('email fallback: offline users get a generic, throttled email that respects preferences', async () => {
  const { finder, claimant, claim } = await claimUnderReview();
  await idle();
  const mails = mailsTo(finder);
  assert.equal(mails.length, 1, 'the offline finder is emailed about the new claim');
  assert.match(mails[0].subject, /New claim to review/);
  assert.ok(mails[0].text.includes(`${env.WEB_ORIGIN}/notifications`));
  for (const secret of [claimant.user.alias, claimant.email, claim.id, 'SECRET-A', 'blue mountains']) assert.ok(!mails[0].text.includes(secret) && !mails[0].subject.includes(secret), `email leaked ${secret}`);

  // throttle: same user + type + claim inside the window => no second email (a second chat ping, say)
  await notificationsService.notify(finder.user.id, { type: 'claim.new', title: 'New claim to review', body: 'x', data: { claim_id: claim.id } });
  assert.equal(mailsTo(finder).length, 1, 'throttled');
  notificationsService._emailThrottle.reset();
  await notificationsService.notify(finder.user.id, { type: 'claim.new', title: 'New claim to review', body: 'x', data: { claim_id: claim.id } });
  assert.equal(mailsTo(finder).length, 2, 'allowed again once the window is clear');

  // email switched off
  notificationsService._emailThrottle.reset();
  await put(finder, '/api/notifications/preferences', { in_app: true, email: false });
  await notificationsService.notify(finder.user.id, { type: 'claim.cancelled', title: 'A claim was withdrawn', body: 'x', data: { claim_id: claim.id } });
  assert.equal(mailsTo(finder).length, 2, 'no email when the user opted out');

  // quiet hours covering "now" (UTC window around the current time)
  await put(finder, '/api/notifications/preferences', {
    in_app: true, email: true, timezone: 'UTC',
    quiet_start: new Date(Date.now() - 3600e3).toISOString().slice(11, 16),
    quiet_end: new Date(Date.now() + 3600e3).toISOString().slice(11, 16),
  });
  notificationsService._emailThrottle.reset();
  await notificationsService.notify(finder.user.id, { type: 'claim.expired', title: 'A claim expired', body: 'x', data: { claim_id: claim.id } });
  assert.equal(mailsTo(finder).length, 2, 'no email during quiet hours');
  assert.equal((await inbox(finder)).notifications.filter((n) => n.type === 'claim.expired').length, 1, 'the in-app inbox still receives it');
});

test('deferEmail: a slow mail server never delays the caller, and the email still goes out', async () => {
  const mailService = require('../src/services/mailService');
  const { finder, claim } = await claimUnderReview();
  await idle();
  notificationsService._emailThrottle.reset();
  const before = mailsTo(finder).length;
  const realSend = mailService.send;
  let release;
  mailService.send = (msg) => new Promise((r) => { release = () => r(realSend(msg)); });
  try {
    const t0 = Date.now();
    const created = await notificationsService.notify(finder.user.id, { type: 'chat.message', title: 'New message', body: 'x', data: { claim_id: claim.id } }, { deferEmail: true });
    assert.ok(created, 'the in-app row is written before returning');
    assert.ok(Date.now() - t0 < 500, 'returned without waiting for SMTP');
    assert.equal(mailsTo(finder).length, before, 'email not sent yet');
    for (let i = 0; i < 100 && !release; i++) await new Promise((r) => setTimeout(r, 20)); // send starts after an async prefs/user lookup
    release();
    await notificationsService.idle();
    assert.equal(mailsTo(finder).length, before + 1, 'email delivered in the background');
  } finally {
    mailService.send = realSend;
  }
});
