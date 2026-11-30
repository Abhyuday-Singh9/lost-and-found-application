// Phase 7 acceptance: code shown only to the claimant; the 6th attempt is refused (5 wrong entries lock it); an
// expired code is rejected; completion sets `returned` and updates trust scores; the timeline shows every step.
const test = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, resetDb, makeUser, outbox } = require('./helpers');
const {
  get, post, claimUnderReview, claimInChat, claimApproved, meetPayload, handoverScheduled, codeFor, wrongCodeFor, verify,
} = require('./chatHelpers');
const { registerSubscribers, idle } = require('../src/realtime/subscribers');
const handoverService = require('../src/services/handoverService');
const claimsService = require('../src/services/claimsService');

test.before(async () => { await resetDb(); registerSubscribers(); });
test.after(async () => { await idle(); await db.destroy(); });

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const url = (ctx, tail = '') => `/api/claims/${ctx.claim.id}/handover${tail}`;
const trust = async (u) => (await db('users').where({ id: u.user.id }).first('trust_score')).trust_score;
const itemRow = (ctx) => db('items').where({ id: ctx.item.id }).first('status');
const claimRow = (ctx) => db('claims').where({ id: ctx.claim.id }).first('status', 'final_decision_reason');
const hoRow = (ctx) => db('handovers').where({ claim_id: ctx.claim.id }).first();
const history = (ctx) => db('item_status_history').where({ item_id: ctx.item.id }).orderBy('id').pluck('to_status');
const inboxTypes = async (u) => (await get(u, '/api/notifications')).body.notifications.map((n) => n.type);

// ------------------------------------------------------------------------------------------ arranging

test('finder arranges the handover: claim and item move to handover_pending, claimant sees where and when', async () => {
  const ctx = await claimApproved();
  const before = await get(ctx.finder, url(ctx));
  assert.equal(before.status, 200);
  assert.equal(before.body.can_schedule, true);
  assert.equal(before.body.handover, null);

  const res = await post(ctx.finder, url(ctx), meetPayload());
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.handover.status, 'scheduled');
  assert.equal(res.body.handover.attempts_left, 5);
  assert.equal(res.body.can_schedule, false);
  assert.equal((await claimRow(ctx)).status, 'handover_pending');
  assert.equal((await itemRow(ctx)).status, 'handover_pending');
  assert.deepEqual((await history(ctx)).slice(-2), ['verified', 'handover_pending']);

  const claimantView = await get(ctx.claimant, url(ctx));
  assert.equal(claimantView.status, 200);
  assert.equal(claimantView.body.handover.meet_location_text, 'Imphal Police Station, main gate');
  assert.equal(claimantView.body.handover.method, 'police_station');
  assert.equal(claimantView.body.can_schedule, false);
});

test('before the handover is arranged, the claimant learns nothing about a place', async () => {
  const ctx = await claimApproved();
  const r = await get(ctx.claimant, url(ctx));
  assert.equal(r.status, 200);
  assert.equal(r.body.handover, null);
  assert.equal(r.body.can_schedule, false);
});

test('only the finder can arrange; strangers get 404; it needs an approved claim; it can only be arranged once', async () => {
  const ctx = await claimApproved();
  const stranger = await makeUser();
  const asClaimant = await post(ctx.claimant, url(ctx), meetPayload());
  assert.equal(asClaimant.status, 403);
  assert.equal(asClaimant.body.error.code, 'WRONG_ROLE');
  assert.equal((await post(stranger, url(ctx), meetPayload())).status, 404);
  assert.equal((await get(stranger, url(ctx))).status, 404);

  const inChat = await claimInChat(); // follow-up questions still running: not approved yet
  const tooEarly = await post(inChat.finder, url(inChat), meetPayload());
  assert.equal(tooEarly.status, 409);
  assert.equal(tooEarly.body.error.code, 'HANDOVER_NOT_ALLOWED');

  assert.equal((await post(ctx.finder, url(ctx), meetPayload())).status, 201);
  const again = await post(ctx.finder, url(ctx), meetPayload());
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'HANDOVER_EXISTS');
});

test('setup validation: time inside the code window, known method, strict keys, pin both-or-neither', async () => {
  const ctx = await claimApproved();
  const bad = async (over, code) => {
    const r = await post(ctx.finder, url(ctx), meetPayload(over));
    assert.equal(r.status, 400, JSON.stringify(over));
    if (code) assert.equal(r.body.error.code, code);
  };
  await bad({ meet_at: new Date(Date.now() + 30 * HOUR).toISOString() }, 'MEET_AT_OUT_OF_RANGE');
  await bad({ meet_at: new Date(Date.now() - 2 * HOUR).toISOString() }, 'MEET_AT_OUT_OF_RANGE');
  await bad({ method: 'dark_alley' }, 'VALIDATION_ERROR');
  await bad({ is_admin: true }, 'VALIDATION_ERROR');
  await bad({ meet_lat: 24.8 }, 'VALIDATION_ERROR');
  await bad({ meet_location_text: '9876543210' }, 'HANDOVER_DETAILS_REQUIRED');
  assert.equal((await claimRow(ctx)).status, 'approved', 'nothing changed by the failed attempts');
  assert.equal(await hoRow(ctx), undefined);
});

test('contact details typed into the meeting place are masked (guide 3.3)', async () => {
  const ctx = await claimApproved();
  const r = await post(ctx.finder, url(ctx), meetPayload({ meet_location_text: 'City Mall gate, call 9876543210 or me@example.com' }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const text = r.body.handover.meet_location_text;
  assert.ok(!text.includes('9876543210') && !text.includes('me@example.com'), text);
  assert.ok(text.includes('City Mall gate'));
});

// ------------------------------------------------------------------------------------------ the code

test('the code is shown to the claimant only, with a QR; never stored in plain; never in any other response', async () => {
  const ctx = await handoverScheduled();
  const res = await get(ctx.claimant, url(ctx, '/code'));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.match(res.body.code, /^[0-9]{6}$/);
  assert.ok(res.body.qr_svg.startsWith('<svg'));
  assert.match(res.headers['cache-control'], /no-store/);
  const code = res.body.code;

  assert.equal((await get(ctx.claimant, url(ctx, '/code'))).body.code, code, 'stable across reloads');

  const asFinder = await get(ctx.finder, url(ctx, '/code'));
  assert.equal(asFinder.status, 403);
  assert.ok(!JSON.stringify(asFinder.body).includes(code));
  assert.equal((await get(await makeUser(), url(ctx, '/code'))).status, 404);

  const row = await hoRow(ctx);
  assert.match(row.code_hash, /^[0-9a-f]{64}$/);
  for (const [col, val] of Object.entries(row)) assert.notEqual(String(val), code, `column ${col} holds the plain code`);

  // the code is in no other response either (both parties, view + timeline + claim)
  for (const [who, u] of [['finder', ctx.finder], ['claimant', ctx.claimant]]) {
    for (const path of [url(ctx), `/api/claims/${ctx.claim.id}`, `/api/items/${ctx.item.id}/timeline`, `/api/claims/${ctx.claim.id}/messages`]) {
      const r = await get(u, path);
      assert.ok(!JSON.stringify(r.body).includes(code), `${who} ${path} leaked the code`);
      assert.ok(!JSON.stringify(r.body).includes(row.code_hash), `${who} ${path} leaked the hash`);
      assert.ok(!JSON.stringify(r.body).includes(row.code_nonce), `${who} ${path} leaked the nonce`);
    }
  }
});

test('the claimant is told about the handover without place, code or names (email-safe wording)', async () => {
  const ctx = await handoverScheduled();
  await idle();
  const list = (await get(ctx.claimant, '/api/notifications')).body;
  assert.ok(list.notifications.map((n) => n.type).includes('handover.scheduled'));
  const all = JSON.stringify(list) + JSON.stringify(outbox.filter((m) => m.to === ctx.claimant.email));
  for (const secret of ['Imphal Police Station', await codeFor(ctx), ctx.finder.user.alias, ctx.finder.email]) assert.ok(!all.includes(secret), `leaked ${secret}`);
  const chat = (await get(ctx.claimant, `/api/claims/${ctx.claim.id}/messages`)).body.messages;
  assert.ok(chat.some((m) => m.type === 'system' && /arranged the handover/.test(m.body)), 'system line in the chat');
});

// ------------------------------------------------------------------------------------------ verifying

test('correct code: claim completed, item returned, trust scores updated, chat closed, history written', async () => {
  const ctx = await handoverScheduled();
  const code = await codeFor(ctx);
  const [finderBefore, claimantBefore] = [await trust(ctx.finder), await trust(ctx.claimant)];

  assert.equal((await verify(ctx.claimant, ctx.claim.id, code)).status, 403, 'the claimant cannot complete their own handover');
  assert.equal((await verify(await makeUser(), ctx.claim.id, code)).status, 404);

  const res = await verify(ctx.finder, ctx.claim.id, code);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.handover.status, 'completed');
  assert.ok(res.body.handover.completed_at);
  assert.equal((await claimRow(ctx)).status, 'completed');
  assert.equal((await itemRow(ctx)).status, 'returned');
  assert.deepEqual((await history(ctx)).slice(-3), ['verified', 'handover_pending', 'returned']);
  assert.equal(await trust(ctx.finder), finderBefore + 5);
  assert.equal(await trust(ctx.claimant), claimantBefore + 2);
  assert.equal((await db('conversations').where({ claim_id: ctx.claim.id }).first('status')).status, 'closed');

  const again = await verify(ctx.finder, ctx.claim.id, code);
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'HANDOVER_ALREADY_COMPLETED');
  assert.equal(await trust(ctx.finder), finderBefore + 5, 'no double reward');

  await idle();
  assert.ok((await inboxTypes(ctx.claimant)).includes('handover.completed'));
  assert.ok((await inboxTypes(ctx.finder)).includes('handover.completed'));
  assert.equal((await get(ctx.claimant, url(ctx, '/code'))).status, 409, 'a finished handover has no code to show');
});

test('wrong codes count (the counter survives the error), then the 6th attempt locks even with the right code', async () => {
  const ctx = await handoverScheduled();
  const code = await codeFor(ctx);
  const wrong = wrongCodeFor(code);

  for (let i = 1; i <= 5; i++) {
    const r = await verify(ctx.finder, ctx.claim.id, wrong);
    assert.equal(r.status, 400, `attempt ${i}`);
    assert.equal(r.body.error.code, 'WRONG_CODE');
    assert.equal(r.body.error.details.attempts_left, 5 - i);
    assert.equal(r.body.error.details.locked, i === 5);
    assert.equal((await hoRow(ctx)).attempts, i, `attempt ${i} was persisted even though the request failed`);
  }

  const sixth = await verify(ctx.finder, ctx.claim.id, code); // the CORRECT code
  assert.equal(sixth.status, 423);
  assert.equal(sixth.body.error.code, 'HANDOVER_LOCKED');
  assert.equal((await claimRow(ctx)).status, 'handover_pending', 'still not completed');
  assert.equal((await itemRow(ctx)).status, 'handover_pending');
  assert.equal((await hoRow(ctx)).attempts, 5, 'refused attempts are not counted further');

  const claimantSide = await get(ctx.claimant, url(ctx, '/code'));
  assert.equal(claimantSide.status, 423);
  assert.equal((await get(ctx.claimant, url(ctx))).body.handover.status, 'locked');

  await idle();
  assert.ok((await inboxTypes(ctx.claimant)).includes('handover.locked'));
  assert.ok((await inboxTypes(ctx.finder)).includes('handover.locked'));
  const audit = await db('audit_logs').where({ entity: 'claim', entity_id: ctx.claim.id }).pluck('action');
  assert.equal(audit.filter((a) => a === 'handover.wrong_code').length, 5);
  assert.ok(audit.includes('handover.locked'));
});

test('an expired code is rejected without using an attempt (and is not compared)', async () => {
  const ctx = await handoverScheduled();
  const code = await codeFor(ctx);
  await db('handovers').where({ claim_id: ctx.claim.id }).update({ code_expires_at: new Date(Date.now() - 60 * 1000) });

  for (const attempt of [code, wrongCodeFor(code)]) {
    const r = await verify(ctx.finder, ctx.claim.id, attempt);
    assert.equal(r.status, 410);
    assert.equal(r.body.error.code, 'CODE_EXPIRED');
  }
  assert.equal((await hoRow(ctx)).attempts, 0);
  assert.equal((await get(ctx.claimant, url(ctx, '/code'))).status, 410);
  assert.equal((await get(ctx.claimant, url(ctx))).body.handover.status, 'expired');
  assert.equal((await claimRow(ctx)).status, 'handover_pending');
});

test('verify input: format is checked; only digits (with an optional space or hyphen) are accepted', async () => {
  const ctx = await handoverScheduled();
  for (const bad of ['12345', '1234567', 'abcdef', '', '12 34 56']) {
    const r = await verify(ctx.finder, ctx.claim.id, bad);
    assert.equal(r.status, 400, bad);
  }
  assert.equal((await hoRow(ctx)).attempts, 0, 'malformed input is not an attempt');
  const code = await codeFor(ctx);
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  assert.equal((await verify(ctx.finder, ctx.claim.id, spaced)).status, 200);
});

test('verify needs an active handover', async () => {
  const ctx = await claimApproved(); // approved, nothing arranged
  const r = await verify(ctx.finder, ctx.claim.id, '123456');
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'HANDOVER_NOT_ACTIVE');
});

test('concurrent wrong guesses can never exceed the attempt limit', async () => {
  const ctx = await handoverScheduled();
  const code = await codeFor(ctx);
  const wrong = wrongCodeFor(code);
  const results = await Promise.all(Array.from({ length: 10 }, () => verify(ctx.finder, ctx.claim.id, wrong)));
  const counted = results.filter((r) => r.status === 400).length;
  const locked = results.filter((r) => r.status === 423).length;
  assert.equal(counted, 5, 'exactly 5 wrong entries are processed');
  assert.equal(locked, 5);
  assert.equal((await hoRow(ctx)).attempts, 5);
  assert.equal((await verify(ctx.finder, ctx.claim.id, code)).status, 423);
});

// ------------------------------------------------------------------------------------------ re-issue

test('re-issue gives a fresh code and fresh attempts; the old code stops working; capped', async () => {
  const ctx = await handoverScheduled();
  const oldCode = await codeFor(ctx);
  for (let i = 0; i < 5; i++) await verify(ctx.finder, ctx.claim.id, wrongCodeFor(oldCode));
  assert.equal((await verify(ctx.finder, ctx.claim.id, oldCode)).status, 423);

  assert.equal((await post(ctx.claimant, url(ctx, '/reissue'), {})).status, 403, 'the claimant cannot re-issue');
  assert.equal((await post(await makeUser(), url(ctx, '/reissue'), {})).status, 404);

  const re = await post(ctx.finder, url(ctx, '/reissue'), {});
  assert.equal(re.status, 200, JSON.stringify(re.body));
  assert.equal(re.body.handover.status, 'scheduled');
  assert.equal(re.body.handover.attempts_left, 5);
  assert.equal(re.body.handover.reissues_left, 2);

  const newCode = await codeFor(ctx);
  assert.notEqual(newCode, oldCode);
  const oldTry = await verify(ctx.finder, ctx.claim.id, oldCode);
  assert.equal(oldTry.status, 400, 'the old code is dead');
  assert.equal(oldTry.body.error.code, 'WRONG_CODE');
  assert.equal((await verify(ctx.finder, ctx.claim.id, newCode)).status, 200);
});

test('re-issue can reschedule (new place drops the old pin) and is limited to 3', async () => {
  const ctx = await claimApproved();
  const set = await post(ctx.finder, url(ctx), meetPayload({ method: 'meet_public_place', meet_location_text: 'City Mall gate', meet_lat: 24.81, meet_lng: 93.93 }));
  assert.equal(set.status, 201);
  assert.equal(set.body.handover.meet_lat, 24.81);

  const moved = await post(ctx.finder, url(ctx, '/reissue'), { meet_location_text: 'Police Station', method: 'police_station' });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.handover.meet_location_text, 'Police Station');
  assert.equal(moved.body.handover.meet_lat, null, 'the old pin is gone');

  const farFuture = await post(ctx.finder, url(ctx, '/reissue'), { meet_at: new Date(Date.now() + 3 * DAY).toISOString() });
  assert.equal(farFuture.status, 400);
  assert.equal(farFuture.body.error.code, 'MEET_AT_OUT_OF_RANGE');
  assert.equal((await hoRow(ctx)).reissue_count, 1, 'a rejected re-issue changes nothing');

  assert.equal((await post(ctx.finder, url(ctx, '/reissue'), {})).status, 200);
  assert.equal((await post(ctx.finder, url(ctx, '/reissue'), {})).status, 200);
  const fourth = await post(ctx.finder, url(ctx, '/reissue'), {});
  assert.equal(fourth.status, 429);
  assert.equal(fourth.body.error.code, 'REISSUE_LIMIT');
});

test('re-issue needs an active handover', async () => {
  const ctx = await claimApproved();
  const r = await post(ctx.finder, url(ctx, '/reissue'), {});
  assert.equal(r.status, 409);
});

// ------------------------------------------------------------------------------------------ confirm + rating

test('confirmation: only after completion; both parties; claimant rates the finder once; item closes when both confirmed', async () => {
  const ctx = await handoverScheduled();
  const early = await post(ctx.claimant, url(ctx, '/confirm'), { rating: 5 });
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, 'HANDOVER_NOT_COMPLETED');

  assert.equal((await verify(ctx.finder, ctx.claim.id, await codeFor(ctx))).status, 200);
  const finderScore = await trust(ctx.finder);

  assert.equal((await post(ctx.finder, url(ctx, '/confirm'), { rating: 5 })).body.error.code, 'RATING_NOT_ALLOWED');
  assert.equal((await post(ctx.claimant, url(ctx, '/confirm'), { rating: 6 })).status, 400);
  assert.equal((await post(await makeUser(), url(ctx, '/confirm'), {})).status, 404);

  const c = await post(ctx.claimant, url(ctx, '/confirm'), { rating: 5 });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.handover.claimant_confirmed, true);
  assert.equal(c.body.handover.finder_confirmed, false);
  assert.equal(c.body.handover.rated, true);
  assert.equal(c.body.handover.my_rating, 5);
  assert.equal(await trust(ctx.finder), finderScore + 3, 'a 5-star rating raises the finder trust');
  assert.equal((await itemRow(ctx)).status, 'returned', 'one confirmation is not enough to close');

  const twice = await post(ctx.claimant, url(ctx, '/confirm'), { rating: 1 });
  assert.equal(twice.status, 409);
  assert.equal(twice.body.error.code, 'ALREADY_RATED');
  assert.equal(await trust(ctx.finder), finderScore + 3);
  assert.equal((await post(ctx.claimant, url(ctx, '/confirm'), {})).status, 200, 'confirming again is harmless');

  const f = await post(ctx.finder, url(ctx, '/confirm'), {});
  assert.equal(f.status, 200);
  assert.equal(f.body.handover.finder_confirmed, true);
  assert.equal(f.body.handover.my_rating, undefined, 'the finder is not shown the claimant\'s private rating value');
  assert.equal((await itemRow(ctx)).status, 'closed');
  assert.deepEqual((await history(ctx)).slice(-2), ['returned', 'closed']);
});

test('a poor rating lowers the finder score and the score never leaves 0..100', async () => {
  const ctx = await handoverScheduled();
  await verify(ctx.finder, ctx.claim.id, await codeFor(ctx));
  const before = await trust(ctx.finder);
  assert.equal((await post(ctx.claimant, url(ctx, '/confirm'), { rating: 1 })).status, 200);
  assert.equal(await trust(ctx.finder), before - 4);

  const ctx2 = await handoverScheduled();
  await db('users').where({ id: ctx2.finder.user.id }).update({ trust_score: 99 });
  await verify(ctx2.finder, ctx2.claim.id, await codeFor(ctx2));
  assert.equal(await trust(ctx2.finder), 100, '99 + 5 is clamped to 100');
  await db('users').where({ id: ctx2.finder.user.id }).update({ trust_score: 1 });
  await post(ctx2.claimant, url(ctx2, '/confirm'), { rating: 1 });
  assert.equal(await trust(ctx2.finder), 0, '1 - 4 is clamped to 0');
});

// ------------------------------------------------------------------------------------------ cancel, expiry jobs

test('the claimant withdraws during the handover: item reopens, place and code are no longer available', async () => {
  const ctx = await handoverScheduled();
  const code = await codeFor(ctx);
  const res = await post(ctx.claimant, `/api/claims/${ctx.claim.id}/cancel`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await claimRow(ctx)).status, 'cancelled');
  assert.equal((await itemRow(ctx)).status, 'active');

  const view = await get(ctx.claimant, url(ctx));
  assert.equal(view.body.handover.status, 'inactive');
  assert.equal(view.body.handover.meet_location_text, null, 'the place is no longer disclosed');
  assert.equal((await get(ctx.claimant, url(ctx, '/code'))).status, 409);
  const v = await verify(ctx.finder, ctx.claim.id, code);
  assert.equal(v.status, 409, 'a cancelled claim cannot be completed with its old code');
  assert.equal((await claimRow(ctx)).status, 'cancelled');
});

test('job: handovers abandoned past the grace period expire the claim and reopen the item', async () => {
  const ctx = await handoverScheduled();
  await db('handovers').where({ claim_id: ctx.claim.id }).update({ code_expires_at: new Date(Date.now() - 30 * HOUR) });
  assert.equal(await handoverService.expireStaleHandovers(), 0, 'inside the 48 h grace period the finder can still re-issue');
  assert.equal((await claimRow(ctx)).status, 'handover_pending');

  await db('handovers').where({ claim_id: ctx.claim.id }).update({ code_expires_at: new Date(Date.now() - 50 * HOUR) });
  assert.equal(await handoverService.expireStaleHandovers(), 1);
  const claim = await claimRow(ctx);
  assert.equal(claim.status, 'expired');
  assert.equal(claim.final_decision_reason, 'handover_expired');
  assert.equal((await itemRow(ctx)).status, 'active');
  await idle();
  assert.ok((await inboxTypes(ctx.claimant)).includes('handover.expired'));
  assert.ok((await inboxTypes(ctx.finder)).includes('handover.expired'));
  assert.equal(await handoverService.expireStaleHandovers(), 0, 'idempotent');
});

test('job: an approved claim with no handover arranged for 7 days expires and the item reopens', async () => {
  const ctx = await claimApproved();
  assert.equal(await handoverService.expireStaleHandovers(), 0);
  await db('claims').where({ id: ctx.claim.id }).update({ updated_at: new Date(Date.now() - 8 * DAY) });
  assert.equal(await handoverService.expireStaleHandovers(), 1);
  const claim = await claimRow(ctx);
  assert.equal(claim.status, 'expired');
  assert.equal(claim.final_decision_reason, 'handover_not_scheduled');
  assert.equal((await itemRow(ctx)).status, 'active');
});

test('job: a completed handover never expires; a returned item nobody confirmed is closed after 7 days', async () => {
  const ctx = await handoverScheduled();
  await verify(ctx.finder, ctx.claim.id, await codeFor(ctx));
  await db('handovers').where({ claim_id: ctx.claim.id }).update({ code_expires_at: new Date(Date.now() - 90 * HOUR) });
  assert.equal(await handoverService.expireStaleHandovers(), 0);
  assert.equal((await claimRow(ctx)).status, 'completed');

  assert.equal(await handoverService.closeStaleReturnedItems(), 0, 'too recent');
  await db('handovers').where({ claim_id: ctx.claim.id }).update({ completed_at: new Date(Date.now() - 8 * DAY) });
  assert.equal(await handoverService.closeStaleReturnedItems(), 1);
  assert.equal((await itemRow(ctx)).status, 'closed');
  assert.equal(await handoverService.closeStaleReturnedItems(), 0);
});

test('existing claim expiry still works for claims in review (regression for the shared reopen logic)', async () => {
  const ctx = await claimUnderReview();
  await db('claims').where({ id: ctx.claim.id }).update({ updated_at: new Date(Date.now() - 8 * DAY) });
  assert.ok((await claimsService.expireStaleClaims()) >= 1);
  assert.equal((await itemRow(ctx)).status, 'active');
});

// ------------------------------------------------------------------------------------------ timeline

test('timeline: the owner sees every step of the whole journey; the claimant a reduced, note-free view; strangers 404', async () => {
  const ctx = await handoverScheduled();
  const stranger = await makeUser();
  const path = `/api/items/${ctx.item.id}/timeline`;

  const mid = await get(ctx.finder, path);
  assert.equal(mid.status, 200, JSON.stringify(mid.body));
  assert.deepEqual(mid.body.steps.map((s) => `${s.key}:${s.state}`), [
    'active:done', 'claim_pending:done', 'verified:done', 'handover_pending:current', 'returned:upcoming', 'closed:upcoming',
  ]);
  assert.ok(mid.body.steps.some((s) => s.note), 'the owner sees the system notes');

  await verify(ctx.finder, ctx.claim.id, await codeFor(ctx));
  await post(ctx.claimant, url(ctx, '/confirm'), { rating: 4 });
  await post(ctx.finder, url(ctx, '/confirm'), {});

  const full = await get(ctx.finder, path);
  assert.deepEqual(full.body.steps.map((s) => s.label), ['Reported', 'Claim under review', 'Ownership verified', 'Handover arranged', 'Item returned', 'Closed']);
  assert.ok(full.body.steps.every((s) => s.state === 'done' && s.at), 'timeline renders all steps');

  const mine = await get(ctx.claimant, path);
  assert.equal(mine.status, 200);
  assert.equal(mine.body.viewer, 'claimant');
  assert.deepEqual(mine.body.steps.map((s) => s.key), ['claim_submitted', 'verified', 'handover_pending', 'returned', 'closed']);
  assert.ok(mine.body.steps.every((s) => s.note === null), 'no notes for the claimant');

  assert.equal((await get(stranger, path)).status, 404);
  assert.equal((await request(app).get(path)).status, 401);
  assert.equal((await get(ctx.finder, '/api/items/00000000-0000-4000-8000-000000000000/timeline')).status, 404);
});

test('timeline: a claimant whose claim failed or was declined cannot follow the item', async () => {
  const ctx = await claimUnderReview();
  const other = await makeUser();
  const path = `/api/items/${ctx.item.id}/timeline`;
  assert.equal((await get(other, path)).status, 404, 'never claimed');
  await post(ctx.finder, `/api/claims/${ctx.claim.id}/reject`, { reason: 'answers_incorrect' });
  assert.equal((await get(ctx.claimant, path)).status, 404, 'declined claims do not follow the item');
});

// ------------------------------------------------------------------------------------------ privacy

test('privacy: no handover response carries emails, user ids, real names or the other party\'s alias beyond what the claim already shows', async () => {
  const ctx = await handoverScheduled();
  await codeFor(ctx);
  const bodies = [];
  for (const u of [ctx.finder, ctx.claimant]) {
    for (const p of [url(ctx), `/api/items/${ctx.item.id}/timeline`]) bodies.push((await get(u, p)).body);
  }
  bodies.push((await get(ctx.claimant, url(ctx, '/code'))).body);
  const all = JSON.stringify(bodies);
  for (const secret of [ctx.finder.email, ctx.claimant.email, ctx.finder.user.id, ctx.claimant.user.id, 'Real Name', 'PRIVATE-NOTE-XYZ', 'SECRET-A', 'ZQ4721QZ']) {
    assert.ok(!all.includes(secret), `leaked ${secret}`);
  }
});

test('the exact place is not visible to anyone else, and the public item never shows the handover', async () => {
  const ctx = await handoverScheduled();
  const publicItem = await request(app).get(`/api/items/${ctx.item.id}`);
  assert.ok(!JSON.stringify(publicItem.body).includes('Imphal Police Station'));
  const stranger = await makeUser();
  assert.ok(!JSON.stringify((await get(stranger, `/api/items/${ctx.item.id}`)).body).includes('Imphal Police Station'));
});

test('the claimant can still read the chat after the handover (history), but the conversation is closed once completed', async () => {
  const ctx = await handoverScheduled();
  const before = await get(ctx.claimant, `/api/claims/${ctx.claim.id}`);
  assert.ok(before.body.claim.conversation_id, 'chat stays reachable while arranging the handover');
  await verify(ctx.finder, ctx.claim.id, await codeFor(ctx));
  const after = await get(ctx.claimant, `/api/claims/${ctx.claim.id}/messages`);
  assert.equal(after.status, 200);
  assert.equal(after.body.conversation_status, 'closed');
  const send = await post(ctx.claimant, `/api/claims/${ctx.claim.id}/messages`, { body: 'thanks!' });
  assert.equal(send.status, 409, 'no new messages after completion');
});
