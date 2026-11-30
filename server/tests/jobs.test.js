// Phase 8: the scheduled jobs. Item expiry (new), the real MySQL advisory lock, every job runnable through the scheduler,
// and the `npm run jobs` CLI. Needs MySQL (npm test).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { db, resetDb, makeUser, createItem } = require('./helpers');
const { get, post, claimUnderReview } = require('./chatHelpers');
const { expireStaleItems } = require('../src/services/itemExpiryService');
const { createScheduler } = require('../src/jobs/scheduler');
const { withDbLock, lockName } = require('../src/jobs/dbLock');
const definitions = require('../src/jobs/definitions');

const H = 3600 * 1000;
const silent = { debug() {}, info() {}, warn() {}, error() {} };
const lostPayload = () => ({
  type: 'lost', title: 'Blue umbrella lost', public_description: 'Large blue umbrella with a wooden handle.', category_id: 10,
  event_at: new Date(Date.now() - 2 * H).toISOString(), location: { lat: 24.8171, lng: 93.9368 }, questions: [],
});
const status = async (id) => (await db('items').where({ id }).first('status')).status;
const expireAt = (id, date) => db('items').where({ id }).update({ expires_at: date });

test.before(resetDb);
test.after(async () => { await db.destroy(); });

test('expireStaleItems: open reports past their expiry become expired, the owner is told generically, history records it', async () => {
  await resetDb();
  const owner = await makeUser();
  const finder = await makeUser();
  const lost = (await createItem(owner, lostPayload())).body.item;
  const found = (await createItem(finder)).body.item;
  const fresh = (await createItem(finder)).body.item;
  await expireAt(lost.id, new Date(Date.now() - H));
  await expireAt(found.id, new Date(Date.now() - 24 * H));

  assert.equal(await expireStaleItems(), 2);
  assert.equal(await status(lost.id), 'expired');
  assert.equal(await status(found.id), 'expired');
  assert.equal(await status(fresh.id), 'active', 'not past its expiry: untouched');
  assert.equal(await expireStaleItems(), 0, 'idempotent');

  const hist = await db('item_status_history').where({ item_id: lost.id }).orderBy('id');
  assert.deepEqual(hist.map((h) => h.to_status), ['active', 'expired']);
  assert.equal(hist[1].actor_id, null, 'done by the system');

  const notes = (await get(owner, '/api/notifications')).body.notifications.filter((n) => n.type === 'item.expired');
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0].data, { item_id: lost.id });
  assert.ok(!JSON.stringify(notes).includes('umbrella'), 'nothing about the item in the notification');

  // an expired report is gone from public search and the owner still sees it as expired
  assert.equal((await get(owner, `/api/items/${lost.id}`)).body.item.status, 'expired');
});

test('expireStaleItems leaves items with a claim in flight alone; once the claim ends the next run expires them', async () => {
  await resetDb();
  const ctx = await claimUnderReview(); // item is claim_pending
  await expireAt(ctx.item.id, new Date(Date.now() - H));
  assert.equal(await expireStaleItems(), 0);
  assert.equal(await status(ctx.item.id), 'claim_pending');

  assert.equal((await post(ctx.claimant, `/api/claims/${ctx.claim.id}/cancel`)).status, 200);
  assert.equal(await status(ctx.item.id), 'active', 'the item reopens when the claim is withdrawn');
  assert.equal(await expireStaleItems(), 1);
  assert.equal(await status(ctx.item.id), 'expired');
});

test('the advisory lock lets one runner in at a time, and releases afterwards', async () => {
  const name = 'testLock';
  let ran = 0;
  const first = await withDbLock(name, async () => {
    ran += 1;
    const nested = await withDbLock(name, async () => { ran += 100; return 'inner'; }); // another pooled connection
    assert.deepEqual(nested, { skipped: true });
    return 'outer';
  });
  assert.deepEqual(first, { skipped: false, value: 'outer' });
  assert.equal(ran, 1);
  assert.deepEqual(await withDbLock(name, async () => 'again'), { skipped: false, value: 'again' }, 'released after the first run');
  // released even when the job throws
  await assert.rejects(withDbLock(name, async () => { throw new Error('boom'); }), /boom/);
  assert.deepEqual(await withDbLock(name, async () => 'after error'), { skipped: false, value: 'after error' });
  assert.ok(lockName('expireStaleHandovers').length <= 64);
});

test('every defined job runs through the real scheduler and database lock without error', async () => {
  await resetDb();
  const scheduler = createScheduler({ jobs: definitions, withLock: withDbLock, log: silent });
  assert.deepEqual(scheduler.names().sort(), ['autoModeration', 'closeStaleReturnedItems', 'expireStaleClaims', 'expireStaleHandovers', 'expireStaleItems', 'expiryReminders', 'matchCleanup', 'matchRematch', 'matchSweep', 'purgeClaimAnswers', 'storageCleanup']);
  for (const name of scheduler.names()) {
    const r = await scheduler.runNow(name);
    assert.deepEqual([name, r.ok, r.skipped, r.error], [name, true, false, null]);
  }
  // while another session holds a job's lock, that job is skipped (not failed) and the others still run
  await db.transaction(async (trx) => {
    await trx.raw('SELECT GET_LOCK(?, 0)', [lockName('matchSweep')]);
    try {
      const held = await scheduler.runNow('matchSweep');
      assert.deepEqual([held.ok, held.skipped], [true, true]);
      assert.equal((await scheduler.runNow('matchCleanup')).skipped, false);
    } finally {
      await trx.raw('SELECT RELEASE_LOCK(?)', [lockName('matchSweep')]);
    }
  });
  assert.equal((await scheduler.runNow('matchSweep')).skipped, false);
});

test('the Phase 5/7 jobs, run by the scheduler, do their work (stale claims expire, the item reopens)', async () => {
  await resetDb();
  const ctx = await claimUnderReview();
  await db('claims').where({ id: ctx.claim.id }).update({ updated_at: new Date(Date.now() - 8 * 24 * H) });
  const scheduler = createScheduler({ jobs: definitions, withLock: withDbLock, log: silent });
  const r = await scheduler.runNow('expireStaleClaims');
  assert.deepEqual([r.ok, r.value], [true, 1]);
  assert.equal((await db('claims').where({ id: ctx.claim.id }).first('status')).status, 'expired');
  assert.equal(await status(ctx.item.id), 'active');
});

test('the CLI lists jobs, runs one or all, and rejects unknown names', () => {
  const run = (...args) => spawnSync(process.execPath, ['src/jobs/cli.js', ...args], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, NODE_ENV: 'test' }, encoding: 'utf8',
  });
  const list = run('list');
  assert.equal(list.status, 0, list.stderr);
  for (const n of ['expireStaleClaims', 'purgeClaimAnswers', 'expireStaleHandovers', 'closeStaleReturnedItems', 'expireStaleItems', 'matchSweep', 'matchCleanup', 'matchRematch', 'expiryReminders', 'autoModeration', 'storageCleanup']) assert.ok(list.stdout.includes(n), n);
  const one = run('run', 'matchCleanup');
  assert.equal(one.status, 0, one.stderr + one.stdout);
  assert.match(one.stdout, /ok\s+matchCleanup/);
  const all = run('run', 'all');
  assert.equal(all.status, 0, all.stderr + all.stdout);
  assert.equal(run('run', 'nonsense').status, 2);
  assert.equal(run('run').status, 2);
});
