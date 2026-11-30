module.exports = {
  ACCESS_TOKEN_TTL: '15m',
  REFRESH_TOKEN_DAYS: 7,
  VERIFY_TOKEN_HOURS: 24,
  RESET_TOKEN_HOURS: 1,

  FOUND_EXPIRY_DAYS: 60,
  LOST_EXPIRY_DAYS: 90,

  PUBLIC_RADIUS_M: 300,
  MAX_IMAGES_PER_ITEM: 5,
  MAX_UPLOAD_BYTES: 5 * 1024 * 1024,
  MAX_IMAGE_EDGE_PX: 1280,

  // Item statuses that anyone (even anonymous) may see.
  PUBLIC_STATUSES: ['active', 'claim_pending'],

  SEARCH_MAX_LIMIT: 50,
  SEARCH_DEFAULT_LIMIT: 20,
  SEARCH_MAX_RADIUS_KM: 200,
  MAP_MAX_POINTS: 500,

  // --- Claims (Phase 5) ---
  CLAIM_MAX_ATTEMPTS_PER_ITEM: 3,
  CLAIM_COOLDOWN_HOURS: 24,
  CLAIM_MAX_PER_DAY: 10,
  CLAIM_AUTO_PASS_PERCENT: 50, // objective-answer score needed to reach the finder
  // true = a low objective score auto-fails EVEN when the item also has free-text questions (stricter than the
  // guide's literal wording; stops free text from acting as a bypass). Items with ONLY free-text questions still
  // go to the finder, because there is nothing objective to grade.
  CLAIM_AUTO_FAIL_EVEN_WITH_FREE_TEXT: true,
  CLAIM_ITEM_MAX_PER_HOUR: 20, // all claimants combined: slows distributed guessing on one item
  CLAIM_FAIL_FLAG_THRESHOLD: 5, // this many auto-failed attempts on one item in 24 h => audit flag (+ event)
  CLAIM_STALE_DAYS: 7, // under_review with no activity -> expired
  CLAIM_CHAT_HOURS: 72, // chat_open longer than this -> expired
  CLAIM_ANSWER_MAX_CHARS: 500,
  CLAIM_EXACT_BITS: 8,
  CLAIM_MIN_EVIDENCE_BITS: 6,
  CLAIM_NEW_ACCOUNT_DAYS: 3,
  CLAIM_ITEM_MAX_PER_HOUR_NEW: 5,
  CLAIM_MAX_FAILED_PER_WEEK: 8,
  CLAIM_SUSPICIOUS_BLOCK: 2,
  CLAIM_SUSPICIOUS_WINDOW_DAYS: 30,
  CLAIM_FAILED_WINDOW_DAYS: 7,
  CLAIM_REPLAY_REJECTED_ANSWERS: true,
  CLAIM_ANSWER_RETENTION_DAYS: 90,
  CLAIM_PURGE_BATCH: 500,
  QUESTION_REJECT_BASIC_COLOR_ANSWERS: true,
  CLAIM_REJECT_REASONS: [
    'answers_incorrect',
    'cannot_describe_item',
    'suspicious_behavior',
    'item_already_returned',
    'other',
  ],
  ACTIVE_CLAIM_STATUSES: ['submitted', 'under_review', 'chat_open', 'approved', 'handover_pending'],
  REVIEWABLE_CLAIM_STATUSES: ['under_review', 'chat_open'],

  // --- Chat & notifications (Phase 6) ---
  CHAT_MAX_BODY_CHARS: 1000,
  CHAT_MESSAGES_PER_MINUTE: 20, // per user, REST + socket combined (guide 11)
  CHAT_PAGE_DEFAULT: 50,
  CHAT_PAGE_MAX: 100,
  CHAT_MASK_CONTACT_INFO: true, // false = only warn, store the text as typed
  CHAT_TYPING_PER_10S: 15,
  SOCKET_MAX_BUFFER_BYTES: 16 * 1024,
  NOTIFY_PAGE_DEFAULT: 20,
  NOTIFY_PAGE_MAX: 50,
  NOTIFY_EMAIL_THROTTLE_MINUTES: 15, // max one offline email per user+type+claim in this window

  // --- Handover (Phase 7, guide 7.4) ---
  HANDOVER_METHODS: ['meet_public_place', 'police_station', 'custody_point'],
  HANDOVER_CODE_DIGITS: 6,
  HANDOVER_CODE_HOURS: 24, // the one-time code (and the meeting time) must fall inside this window
  HANDOVER_MAX_ATTEMPTS: 5, // wrong entries allowed; after the 5th the handover is locked and even the right code is refused
  HANDOVER_MAX_REISSUES: 3, // finder can issue a fresh code (reschedule / recover from a lock) this many times
  HANDOVER_MEET_TOLERANCE_MINUTES: 5, // meet_at may be this far in the past (form delay, clock skew)
  HANDOVER_LOCATION_MAX_CHARS: 255,
  HANDOVER_GRACE_HOURS: 48, // after the code expires the finder can still re-issue; then the claim expires and the item reopens
  HANDOVER_SETUP_DAYS: 7, // approved but no handover arranged for this long -> expired, item reopens
  HANDOVER_AUTO_CLOSE_DAYS: 7, // returned but not confirmed by both parties for this long -> item closed
  HANDOVER_VERIFY_PER_HOUR: 30, // express rate limit per user on the verify endpoint (on top of the 5-attempt lock)

  // --- Matching (Phase 8) ---
  // Scores run 0-100. Only FUZZED public coordinates and PUBLIC photos are ever compared (Decision 61).
  MATCH_MAX_DISTANCE_KM: 10, // farther apart than this = never a candidate
  MATCH_SENSITIVE_MAX_KM: 3, // identity documents match only inside this radius (they carry no wording to confirm a farther guess)
  MATCH_SAME_PLACE_KM: 0.6, // two points that were each blurred by up to 300 m can be this far apart for the same real spot
  MATCH_TIME_TOLERANCE_HOURS: 1, // a found item may look "found before it was lost" by this much (people estimate times)
  MATCH_FULL_TIME_HOURS: 24, // lost -> found within a day scores full marks on time ...
  MATCH_MAX_DAYS: 30, // ... fading to 0 after this many days; beyond it the pair is not a candidate
  MATCH_MIN_TEXT: 0.2, // non-sensitive pairs must share at least this much wording (stops "same category + nearby" noise)
  MATCH_STRONG_TEXT: 0.3, // wording overlap at/above this counts as real evidence (a pair may only NOTIFY with evidence)
  MATCH_STRONG_PHOTO: 0.7, // photo score at/above this counts as real evidence (and is shown as the 'photo' reason)
  MATCH_WEIGHTS: { location: 30, time: 15, text: 30, color: 8, brand: 7, photo: 10 },
  MATCH_PHOTO_FULL_BITS: 6, // dHash Hamming distance (of 64 bits) at or below this = same picture
  MATCH_PHOTO_ZERO_BITS: 20, // ... at or above this = unrelated
  MATCH_SENSITIVE_CAP: 60, // identity documents have no public wording or photos: never better than "medium" (document type known and equal)
  MATCH_SENSITIVE_UNKNOWN_CAP: 52, // document type missing on either side: stays below MATCH_NOTIFY_MIN, so it is listed but never notified
  MATCH_STORE_MIN: 35, // pairs scoring below this are not stored at all
  MATCH_NOTIFY_MIN: 55, // ... and the lost item's owner is told from this score upwards, IF the pair also has strong evidence
  MATCH_MEDIUM_MIN: 55,
  MATCH_HIGH_MIN: 75,
  MATCH_CANDIDATE_LIMIT: 300, // candidates scored per run (bounds the cost of one new item)
  MATCH_LIST_LIMIT: 30,
  // Throughput / scale (the sweep now works from items.match_checked_at instead of a created_at window)
  MATCH_CONCURRENCY: 4, // in-process runs at once (keep <= DB pool size minus what request handling needs)
  MATCH_QUEUE_MAX: 5000, // waiting runs held in memory; overflow stays dirty in the DB for the sweep
  MATCH_SWEEP_CONCURRENCY: 4, // parallel items inside one sweep/rematch job
  MATCH_UPSERT_CHUNK: 100, // rows per INSERT ... ON DUPLICATE KEY UPDATE
  MATCH_NOTIFY_RETRY_BATCH: 200, // failed/lost notifications retried per sweep
  MATCH_CLEANUP_BATCH: 1000, // matches deleted per statement
  MATCH_CLEANUP_MAX_BATCHES: 50, // per cleanup run
  MATCH_USE_JOB_LOCK: true, // MySQL advisory lock so only one app instance runs a given matching job at a time
  MATCH_RETENTION_DAYS: 30, // matches whose item has ended (closed/expired/removed/returned) are deleted after this

  // --- Scheduled jobs (Phase 8) ---
  JOB_INTERVAL_MINUTES: {
    expireStaleClaims: 15,
    purgeClaimAnswers: 1440,
    expireStaleHandovers: 15,
    closeStaleReturnedItems: 360,
    expireStaleItems: 60,
    matchSweep: 10, // cheap: only dirty items + notification retries
    matchCleanup: 1440,
    matchRematch: 60, // hourly, MATCH_REMATCH_BATCH items per run, least recently checked first (guide 12.3)
    expiryReminders: 1440, // daily: warn owners 3 days before a report expires (guide 11 / 12.3)
    autoModeration: 60, // hourly: flag suspicious new reports in audit_logs (guide 12.3)
    storageCleanup: 10080, // weekly: orphan upload files + old notifications (guide 12.3)
  },
  JOB_FIRST_RUN_DELAY_SECONDS: 20, // after boot; jobs are then staggered a few seconds apart
  ITEM_EXPIRE_BATCH: 500,
  EXPIRY_REMINDER_DAYS: 3, // an open report gets ONE reminder when it has this many days (or fewer) left
  MATCH_REMATCH_QUIET_HOURS: 72, // an open item not fully scored for this long is re-scored by matchRematch
  MATCH_REMATCH_BATCH: 500,
  CLEANUP_READ_NOTIFICATIONS_DAYS: 30, // read notifications older than this are deleted
  CLEANUP_ALL_NOTIFICATIONS_DAYS: 180, // every notification older than this is deleted
  CLEANUP_ORPHAN_MIN_AGE_HOURS: 24, // an upload file nobody references is only deleted once it is this old (upload in flight)

  // --- Auto-moderation (guide 12.3). Flags are written to audit_logs (`item.flagged`) until the Phase 9 moderator UI. ---
  MODERATION_WINDOW_HOURS: 48, // only reports created within this window are scanned
  MODERATION_BATCH: 500,
  MODERATION_BANNED_KEYWORDS: ['viagra', 'casino', 'porn', 'escort service', 'crypto giveaway', 'loan offer', 'betting tips', 'earn money fast'],

  // --- Trust score (guide 7.5; fraud/report penalties arrive in Phase 9) ---
  TRUST_MIN: 0,
  TRUST_MAX: 100,
  TRUST_FINDER_COMPLETED: 5,
  TRUST_CLAIMANT_COMPLETED: 2,
  TRUST_RATING_DELTA: { 1: -4, 2: -2, 3: 0, 4: 2, 5: 3 }, // claimant's 1-5 rating of the finder alias

  SENSITIVE_TITLE: 'Identity document',
  SENSITIVE_DESCRIPTION:
    'Sensitive item. Details are hidden for privacy. Answer the finder\u2019s verification questions to claim it.',
};
