// The production scheduler: the job list from definitions.js, a MySQL advisory lock per job, a short delay after boot
// (so a restart catches up quickly) and a few seconds between the first runs of different jobs.
const C = require('../config/constants');
const logger = require('../utils/logger');
const definitions = require('./definitions');
const { withDbLock } = require('./dbLock');
const { createScheduler } = require('./scheduler');

const scheduler = createScheduler({
  jobs: definitions,
  withLock: withDbLock,
  log: logger,
  firstRunDelayMs: C.JOB_FIRST_RUN_DELAY_SECONDS * 1000,
  staggerMs: 5000,
});

module.exports = scheduler;
