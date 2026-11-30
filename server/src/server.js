const app = require('./app');
const { env } = require('./config/env');
const { db, assertMysql8 } = require('./db/knex');
const logger = require('./utils/logger');
const { attachRealtime } = require('./realtime/socket');
const scheduler = require('./jobs');
const matching = require('./services/matchingService');

async function start() {
  const info = await assertMysql8(); // fails fast with a clear message on MySQL < 8 or bad credentials
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, mysql: info.mysqlVersion, db: env.DB_NAME_EFFECTIVE }, 'API listening');
  });
  const io = attachRealtime(server); // chat + notifications over WebSocket (Phase 6)

  // Scheduled jobs (Phase 8): claim/handover/item expiry, match sweep and cleanup. A MySQL advisory lock per job makes it
  // safe to run several API instances; set JOBS_ENABLED=false on instances that should not run them.
  if (env.JOBS_ENABLED) {
    scheduler.start();
    logger.info({ jobs: scheduler.names() }, 'scheduled jobs started');
  } else {
    logger.info('scheduled jobs are disabled (JOBS_ENABLED=false)');
  }

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    // Let the job in progress finish (max 10 s) so it does not die half-way, then stop accepting connections.
    await Promise.race([scheduler.stop(), new Promise((resolve) => setTimeout(resolve, 10_000).unref())]);
    await matching.idle();
    io.close(() => db.destroy().then(() => process.exit(0))); // also closes the HTTP server
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error(`\nStartup failed: ${err.message}\n`);
  process.exit(1);
});
