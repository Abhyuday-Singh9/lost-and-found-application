// Every scheduled job in one place. Each `run` receives the current time and returns a small result (a count or an
// object of counters) that is only ever logged. The service functions are the same ones the tests call directly.
const C = require('../config/constants');
const { env } = require('../config/env');
const claims = require('../services/claimsService');
const handovers = require('../services/handoverService');
const itemExpiry = require('../services/itemExpiryService');
const matching = require('../services/matchingService');
const maintenance = require('../services/itemMaintenanceService');

const every = (name) => C.JOB_INTERVAL_MINUTES[name] * 60 * 1000;

module.exports = [
  // Claims that nobody answered: idle review 7 d, follow-up chat 72 h (Phase 5).
  { name: 'expireStaleClaims', intervalMs: every('expireStaleClaims'), run: (now) => claims.expireStaleClaims(now) },
  { name: 'purgeClaimAnswers', intervalMs: every('purgeClaimAnswers'), run: (now) => claims.purgeOldAnswers(now) },
  // Handovers whose code expired > 48 h ago, and approved claims with no handover after 7 d; the item reopens (Phase 7).
  { name: 'expireStaleHandovers', intervalMs: every('expireStaleHandovers'), run: (now) => handovers.expireStaleHandovers(now) },
  // Returned items nobody confirmed for 7 d are closed (Phase 7).
  { name: 'closeStaleReturnedItems', intervalMs: every('closeStaleReturnedItems'), run: (now) => handovers.closeStaleReturnedItems(now) },
  // Open reports past their expiry (60 d found / 90 d lost) (Phase 8).
  { name: 'expireStaleItems', intervalMs: every('expireStaleItems'), run: (now) => itemExpiry.expireStaleItems(now) },
  // Re-checks recent reports for matches; repairs anything an interrupted run left undone (Phase 8).
  { name: 'matchSweep', intervalMs: every('matchSweep'), run: (now) => (env.MATCHING_ENABLED ? matching.sweepRecent({ now }) : 0) },
  // Deletes matches of items that ended more than MATCH_RETENTION_DAYS ago (Phase 8).
  { name: 'matchCleanup', intervalMs: every('matchCleanup'), run: (now) => matching.cleanup(now) },
  // Daily: re-scores open reports that had no match activity for 24 h (guide 12.3).
  { name: 'matchRematch', intervalMs: every('matchRematch'), run: (now) => (env.MATCHING_ENABLED ? matching.rematchQuiet({ now }) : 0) },
  // Daily: one reminder to owners whose report expires within 3 days.
  { name: 'expiryReminders', intervalMs: every('expiryReminders'), run: (now) => maintenance.sendExpiryReminders(now) },
  // Hourly: flags suspicious new reports (banned words, contact details, duplicate images) in audit_logs.
  { name: 'autoModeration', intervalMs: every('autoModeration'), run: (now) => maintenance.autoModerate(now) },
  // Weekly: orphan upload files and old notifications.
  { name: 'storageCleanup', intervalMs: every('storageCleanup'), run: (now) => maintenance.cleanupStorage(now) },
];
