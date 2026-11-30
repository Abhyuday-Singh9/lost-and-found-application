// A tiny in-process job runner. Dependencies are injected so the behaviour is unit-testable without MySQL or real time.
//   - jobs run ONE AT A TIME (a single queue), so a slow job can never starve the DB pool or overlap with itself;
//   - after a job finishes, the next run of THAT job is scheduled `intervalMs` later (no pile-up if a run is slow);
//   - one failing job is logged and the others keep running;
//   - `withLock(name, fn)` decides whether this process may run the job right now (a MySQL advisory lock in production,
//     so several API instances do not all run the same job); it resolves { skipped: true } or { skipped: false, value }.
// Job results are small counters, never user data, so logging them is safe.
function createScheduler({ jobs, withLock, log, setTimer = setTimeout, clearTimer = clearTimeout, firstRunDelayMs = 0, staggerMs = 0 }) {
  const state = new Map(jobs.map((j) => [j.name, { runs: 0, skipped: 0, failures: 0, lastStartedAt: null, lastFinishedAt: null, lastResult: null, lastError: null }]));
  const byName = new Map(jobs.map((j) => [j.name, j]));
  const timers = new Map();
  const queued = new Set();
  let chain = Promise.resolve();
  let stopped = true;

  async function execute(job) {
    const s = state.get(job.name);
    s.lastStartedAt = new Date();
    try {
      const out = await withLock(job.name, () => job.run(new Date()));
      if (out.skipped) {
        s.skipped += 1;
        log.debug({ job: job.name }, 'job skipped: another instance is running it');
        return { name: job.name, ok: true, skipped: true, value: null, error: null };
      }
      s.runs += 1;
      s.lastResult = out.value;
      s.lastError = null;
      const quiet = out.value === 0 || out.value === undefined || out.value === null;
      (quiet ? log.debug : log.info).call(log, { job: job.name, result: out.value }, 'job finished');
      return { name: job.name, ok: true, skipped: false, value: out.value, error: null };
    } catch (err) {
      s.failures += 1;
      s.lastError = err && err.message ? err.message : String(err);
      log.error({ job: job.name, err: s.lastError }, 'job failed');
      return { name: job.name, ok: false, skipped: false, value: null, error: s.lastError };
    } finally {
      s.lastFinishedAt = new Date();
    }
  }

  /** Queues one run (or joins the run already queued) and resolves with its outcome. Never rejects. */
  function runNow(name) {
    const job = byName.get(name);
    if (!job) return Promise.resolve({ name, ok: false, skipped: false, value: null, error: 'unknown job' });
    if (queued.has(name)) return Promise.resolve({ name, ok: true, skipped: true, value: null, error: null }); // already waiting
    queued.add(name);
    const run = chain.then(async () => {
      try {
        return await execute(job);
      } finally {
        queued.delete(name); // cleared BEFORE the caller's promise resolves, so an immediate second runNow really runs
      }
    });
    chain = run.then(() => undefined, () => undefined); // execute never rejects; this keeps the queue alive regardless
    return run;
  }

  function arm(job, delayMs) {
    if (stopped) return;
    const t = setTimer(async () => {
      timers.delete(job.name);
      if (stopped) return;
      await runNow(job.name);
      arm(job, job.intervalMs);
    }, delayMs);
    if (t && typeof t.unref === 'function') t.unref(); // never keep the process alive just for a timer
    timers.set(job.name, t);
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    jobs.forEach((job, i) => arm(job, firstRunDelayMs + i * staggerMs));
  }

  /** Stops scheduling and waits for the run in progress (if any). */
  async function stop() {
    stopped = true;
    for (const t of timers.values()) clearTimer(t);
    timers.clear();
    await chain;
  }

  const status = () => jobs.map((j) => ({ name: j.name, intervalMs: j.intervalMs, ...state.get(j.name) }));

  return { start, stop, runNow, status, names: () => jobs.map((j) => j.name) };
}

module.exports = { createScheduler };
