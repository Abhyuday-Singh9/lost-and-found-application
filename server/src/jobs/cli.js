// Run jobs once, from a shell or cron, instead of (or next to) the in-process scheduler:
//   npm run jobs -- list
//   npm run jobs -- run all            every job, once
//   npm run jobs -- run matchSweep     one job
// Exit code 0 = every requested job succeeded (or was skipped because another instance holds its lock), 1 = a job failed.
// Claim/handover expiries notify people through the same subscribers as the API, so they are registered here too (there
// is no WebSocket in this process: offline e-mail fallback applies to everyone, see Decision 65).
const { db } = require('../db/knex');
const scheduler = require('./index');
const { registerSubscribers, idle: subscribersIdle } = require('../realtime/subscribers');
const notifications = require('../services/notificationsService');
const matching = require('../services/matchingService');

async function main() {
  const [cmd, target] = process.argv.slice(2);
  const names = scheduler.names();
  if (cmd === 'list' || !cmd) {
    console.log(`Jobs:\n  ${names.join('\n  ')}\n\nUsage: npm run jobs -- run <name|all>`);
    return 0;
  }
  if (cmd !== 'run' || !target || (target !== 'all' && !names.includes(target))) {
    console.error(`Usage: npm run jobs -- run <${names.join('|')}|all>`);
    return 2;
  }
  registerSubscribers();
  let failed = 0;
  for (const name of target === 'all' ? names : [target]) {
    const r = await scheduler.runNow(name);
    console.log(`${r.ok ? (r.skipped ? 'skipped' : 'ok     ') : 'FAILED '} ${name}${r.skipped ? ' (another instance holds the lock)' : ''}${r.ok && !r.skipped ? ` ${JSON.stringify(r.value)}` : ''}${r.error ? ` ${r.error}` : ''}`);
    if (!r.ok) failed += 1;
  }
  await subscribersIdle(); // let notifications and e-mails finish before the process exits
  await notifications.idle();
  await matching.idle();
  return failed ? 1 : 0;
}

main()
  .then(async (code) => { await db.destroy(); process.exit(code); })
  .catch(async (err) => {
    console.error('Job runner failed:', err.message);
    await db.destroy().catch(() => {});
    process.exit(1);
  });
