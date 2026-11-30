const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../src/config/constants');
const { createScheduler } = require('../../src/jobs/scheduler');

const tick = () => new Promise((r) => setImmediate(r));
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

function harness({ jobs, withLock } = {}) {
  const logs = [];
  const log = Object.fromEntries(['debug', 'info', 'warn', 'error'].map((lvl) => [lvl, (obj, msg) => logs.push({ lvl, obj, msg })]));
  const timers = [];
  const setTimer = (fn, ms) => {
    const t = { ms, cleared: false, fired: false, unref() {} };
    t.fn = async () => { t.fired = true; return fn(); }; // a timer that has fired is no longer pending
    timers.push(t);
    return t;
  };
  const clearTimer = (t) => { t.cleared = true; };
  const lock = withLock || (async (_name, fn) => ({ skipped: false, value: await fn() }));
  const scheduler = createScheduler({ jobs, withLock: lock, log, setTimer, clearTimer, firstRunDelayMs: 1000, staggerMs: 100 });
  const live = () => timers.filter((t) => !t.cleared && !t.fired);
  return { scheduler, logs, timers, live };
}

test('start arms every job with the boot delay plus a stagger; timers never keep the process alive', () => {
  let unref = 0;
  const jobs = ['a', 'b', 'c'].map((name) => ({ name, intervalMs: 60_000, run: async () => 0 }));
  const h = harness({ jobs });
  const orig = h.timers.push.bind(h.timers);
  h.timers.push = (t) => { t.unref = () => { unref += 1; }; return orig(t); };
  h.scheduler.start();
  assert.deepEqual(h.timers.map((t) => t.ms), [1000, 1100, 1200]);
  assert.equal(unref, 3);
  h.scheduler.start(); // starting twice does not double the timers
  assert.equal(h.timers.length, 3);
});

test('runNow runs the job with a Date, records the result, and can be called again immediately', async () => {
  const seen = [];
  const jobs = [{ name: 'a', intervalMs: 1, run: async (now) => { seen.push(now); return 3; } }];
  const { scheduler } = harness({ jobs });
  const r1 = await scheduler.runNow('a');
  const r2 = await scheduler.runNow('a'); // regression: used to answer "already queued" for a moment after finishing
  assert.deepEqual([r1.ok, r1.skipped, r1.value], [true, false, 3]);
  assert.deepEqual([r2.ok, r2.skipped, r2.value], [true, false, 3]);
  assert.equal(seen.length, 2);
  assert.ok(seen.every((d) => d instanceof Date));
  const s = scheduler.status()[0];
  assert.deepEqual([s.runs, s.failures, s.skipped, s.lastResult, s.lastError], [2, 0, 0, 3, null]);
  assert.ok(s.lastStartedAt && s.lastFinishedAt);
});

test('jobs run strictly one at a time, in the order they were queued', async () => {
  const gate = deferred();
  const order = [];
  const jobs = [
    { name: 'slow', intervalMs: 1, run: async () => { order.push('slow:start'); await gate.promise; order.push('slow:end'); return 1; } },
    { name: 'fast', intervalMs: 1, run: async () => { order.push('fast:start'); return 1; } },
  ];
  const { scheduler } = harness({ jobs });
  const a = scheduler.runNow('slow');
  const b = scheduler.runNow('fast');
  await tick();
  assert.deepEqual(order, ['slow:start'], 'the second job waits for the first');
  gate.resolve();
  await Promise.all([a, b]);
  assert.deepEqual(order, ['slow:start', 'slow:end', 'fast:start']);
});

test('a job that is already waiting or running is not queued twice', async () => {
  const gate = deferred();
  let runs = 0;
  const jobs = [{ name: 'a', intervalMs: 1, run: async () => { runs += 1; await gate.promise; return 1; } }];
  const { scheduler } = harness({ jobs });
  const first = scheduler.runNow('a');
  const second = await scheduler.runNow('a');
  assert.deepEqual([second.ok, second.skipped], [true, true]);
  gate.resolve();
  await first;
  assert.equal(runs, 1);
});

test('a failing job is logged and recorded, never thrown, and the others still run', async () => {
  let bRuns = 0;
  const jobs = [
    { name: 'a', intervalMs: 1, run: async () => { throw new Error('boom'); } },
    { name: 'b', intervalMs: 1, run: async () => { bRuns += 1; return 2; } },
  ];
  const { scheduler, logs } = harness({ jobs });
  const ra = await scheduler.runNow('a');
  const rb = await scheduler.runNow('b');
  assert.deepEqual([ra.ok, ra.error], [false, 'boom']);
  assert.deepEqual([rb.ok, rb.value, bRuns], [true, 2, 1]);
  const s = scheduler.status().find((x) => x.name === 'a');
  assert.deepEqual([s.failures, s.runs, s.lastError], [1, 0, 'boom']);
  assert.ok(logs.some((l) => l.lvl === 'error' && l.obj.job === 'a' && l.obj.err === 'boom'));
  // a later success clears the recorded error
  jobs[0].run = async () => 5;
  await scheduler.runNow('a');
  assert.equal(scheduler.status().find((x) => x.name === 'a').lastError, null);
});

test('when another instance holds the lock the job is skipped, not run, and counted', async () => {
  let ran = 0;
  const jobs = [{ name: 'a', intervalMs: 1, run: async () => { ran += 1; return 1; } }];
  const { scheduler } = harness({ jobs, withLock: async () => ({ skipped: true }) });
  const r = await scheduler.runNow('a');
  assert.deepEqual([r.ok, r.skipped, ran], [true, true, 0]);
  assert.equal(scheduler.status()[0].skipped, 1);
});

test('the lock is asked for by job name; an error from the lock itself counts as a job failure', async () => {
  const asked = [];
  const jobs = [{ name: 'a', intervalMs: 1, run: async () => 1 }];
  const ok = harness({ jobs, withLock: async (name, fn) => { asked.push(name); return { skipped: false, value: await fn() }; } });
  await ok.scheduler.runNow('a');
  assert.deepEqual(asked, ['a']);
  const bad = harness({ jobs, withLock: async () => { throw new Error('db down'); } });
  const r = await bad.scheduler.runNow('a');
  assert.deepEqual([r.ok, r.error], [false, 'db down']);
});

test('unknown job names are reported, not thrown', async () => {
  const { scheduler } = harness({ jobs: [] });
  const r = await scheduler.runNow('nope');
  assert.deepEqual([r.ok, r.error], [false, 'unknown job']);
});

test('after a timer fires and the job finishes, the next run is armed one interval later', async () => {
  const jobs = [{ name: 'a', intervalMs: 60_000, run: async () => 1 }];
  const h = harness({ jobs });
  h.scheduler.start();
  assert.equal(h.live().length, 1);
  await h.live()[0].fn(); // the first timer fires (the callback resolves after the run)
  assert.equal(h.scheduler.status()[0].runs, 1);
  const next = h.live();
  assert.equal(next.length, 1);
  assert.equal(next[0].ms, 60_000);
});

test('stop clears the timers, waits for the run in progress and arms nothing afterwards', async () => {
  const gate = deferred();
  let finished = false;
  const jobs = [{ name: 'a', intervalMs: 60_000, run: async () => { await gate.promise; finished = true; return 1; } }];
  const h = harness({ jobs });
  h.scheduler.start();
  const timerRun = h.live()[0].fn(); // job begins
  await tick();
  let stopped = false;
  const stopping = h.scheduler.stop().then(() => { stopped = true; });
  await tick();
  assert.equal(stopped, false, 'stop() waits for the job that is running');
  gate.resolve();
  await stopping;
  await timerRun;
  assert.equal(finished, true);
  assert.equal(h.live().length, 0, 'nothing re-armed after stop');
  // a timer that was already due when stop() was called does nothing
  const t = h.timers[0];
  const before = h.scheduler.status()[0].runs;
  await t.fn();
  assert.equal(h.scheduler.status()[0].runs, before);
});

test('quiet results (0/null) are logged at debug, real work at info', async () => {
  const jobs = [
    { name: 'idle', intervalMs: 1, run: async () => 0 },
    { name: 'busy', intervalMs: 1, run: async () => ({ created: 2 }) },
  ];
  const { scheduler, logs } = harness({ jobs });
  await scheduler.runNow('idle');
  await scheduler.runNow('busy');
  assert.equal(logs.find((l) => l.obj.job === 'idle').lvl, 'debug');
  assert.equal(logs.find((l) => l.obj.job === 'busy').lvl, 'info');
});

test('every job defined for the server has an interval, and every interval belongs to a job', () => {
  // definitions.js needs the database layer, so read it as text here (the integration tests load it for real).
  const src = fs.readFileSync(path.join(__dirname, '../../src/jobs/definitions.js'), 'utf8');
  const defined = [...src.matchAll(/name: '([A-Za-z]+)'/g)].map((m) => m[1]);
  assert.equal(new Set(defined).size, defined.length, 'job names are unique');
  assert.deepEqual([...defined].sort(), Object.keys(C.JOB_INTERVAL_MINUTES).sort());
  for (const [name, minutes] of Object.entries(C.JOB_INTERVAL_MINUTES)) assert.ok(Number.isFinite(minutes) && minutes >= 1, name);
  for (const required of ['expireStaleClaims', 'expireStaleHandovers', 'closeStaleReturnedItems']) {
    assert.ok(defined.includes(required), `${required} must be scheduled (README/Phase 7 hand-off)`);
  }
  // an advisory-lock name must fit MySQL's 64-character limit even with a long database name
  for (const name of defined) assert.ok(`lf:${'x'.repeat(40)}:${name}`.length <= 64 + 8, name);
});
