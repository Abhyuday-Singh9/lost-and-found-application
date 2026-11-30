# Progress

## Phase 1 - Foundation: DONE
- Monorepo (`server/`, `web/`), ESLint + Prettier config, `.env.example`, env validation (fails fast, JWT/encryption keys required).
- Express app: helmet, CORS allowlist, JSON limit, `/health` + `/api/health` (DB + MySQL >= 8 check), JSON error handler (Zod -> 400).
- **All section-5 tables** as 10 migrations; `docs/schema.sql` is generated from the same SQL files.
- Server refuses to start on MySQL < 8 / MariaDB.

## Phase 2 - Auth: DONE
- Register (argon2id, random alias, **real email verification**), login, refresh **rotation + family revocation on reuse**, logout, `/auth/me`.
- Password reset (1 h, single use, revokes all sessions). Resend verification.
- `requireAuth` (DB re-check, bans immediate), `optionalAuth`, `requireRole`, `requireVerifiedEmail`.
- Rate limits: login 5/min per IP+email, signup, reset, refresh, search, create, upload.
- React: login, register, verify, forgot/reset, protected routes, silent refresh, verify-email banner.

## Phase 3 - Item reporting: DONE
- `POST /items` (lost/found), Zod strict schemas, found = 3-5 questions (AES-GCM encrypted answers), server-side expiry (60/90 days), **fuzzed public location (<=300 m, generated once)**, sensitive-category rules, transactional create, status history + state machine.
- Photo upload: type + decode validation, EXIF stripped, 1280 px WebP, dHash, private/public copies, owner-only private endpoint.
- Allowlist `publicItem` / `ownerItem` serializers; `GET /items/:id`, `/items/mine`, `/items/:id/close`.
- React: 3-4 step wizard with map LocationPicker (click/drag/GPS/address), item detail with owner-only panel, My items.

## Phase 4 - Search & map: DONE
- `GET /items`: full-text (MATCH AGAINST, LIKE fallback < 3 chars), type/category/colour/brand/date/status filters, radius + `distance_km`, sort newest/nearest/relevance, pagination, strict validation.
- `GET /items/map`: bbox query, <= 500 points + `truncated`, filters.
- React: filter bar (URL-synced, GPS-denied fallback to pin picker), results grid, pagination, map with clustering (zoomed out) and 300 m circles (zoomed in).

## Phase 5 - Claim & verification (Stages 1 + 2): DONE
- Claim form (questions + choices only), submit with server-side scoring (`services/verification.js`): exact (typo-tolerant for letters, strict for numbers/short answers), choice, free-text (finder judges). Stage 1 requires both the score threshold and sufficient answer evidence; weak question sets are rejected when posted.
- Claim state machine (`claimTransitions.js` + `transitionClaim`), mirroring the item one. Approval is only possible from `chat_open` (cross-questioning is mandatory).
- Anti-fraud: 3 attempts per item, 24 h cooldown, 10 claims/day, new-account per-item throttles, failed-claim and suspicious-rejection account limits, replay detection for answer sets already rejected by a finder, and duplicate-answer flags in `audit_logs`.
- Finder: review marks, open chat (creates conversation + system message), approve (item -> `verified`, other claims rejected), reject with preset reason (item reopens if nothing else is pending). Claimant: cancel.
- `expireStaleClaims()` (idle review 7 d, chat 72 h) and `purgeOldAnswers()` (terminal claim answers after 90 d) are scheduled jobs.
- `claimEvents` emits after commit; **Phase 6 subscribes** for notifications/sockets.
- React: claim form, My claims, finder's claims list, claim detail (both roles), real "Claim this item" button.

## Phase 5 hardening (post-review): DONE
- Answer matching is number-exact and letter-typo-tolerant only; short answers get no tolerance (decision 28).
- Claimant answers encrypted at rest + keyed hash; migration `011_claim_answers_encrypt` (decision 29).
- Brute-force/duplicate flags for failed attempts, per-item hourly cap, and 90-day answer retention (decision 30 and migration `016_claim_fraud`).
- Question-quality rules + category suggestions in the wizard (decision 31).
- Audit rows for finder/claimant decisions (decision 32); cooldown hours come from the server; ordinary rejections are not permanent (decision 20).
- **Run `npm run migrate` on an existing database** (011 encrypts existing claim answers; 016 adds fraud-signal and retention indexes/metadata). Fresh databases need nothing extra.

## Phase 6 - Real-time chat & notifications: DONE
- **Chat** (guide 7.3 / 11): REST (`GET/POST /claims/:id/messages`, `/read`) and Socket.IO (`claim:join`, `message:send`, `message:read`, `typing`). Messages are saved before they are pushed; sender shown by role + alias. Contact details masked, HTML/invisible characters stripped, 1000 chars max, 20 messages/min/user, 72 h window enforced at send time, read receipts, typing indicators, `after_id` catch-up after a reconnect.
- **Sockets**: JWT handshake, dropped at token expiry (client refreshes + reconnects), account status re-checked on every action, `user:{id}` and `claim:{id}` rooms (claim room only for parties), payload validation, 16 KB frame cap.
- **Notifications**: inbox API (`GET /notifications`, read / read-all, `after_id` sync), live `notification:new`, bell badge synced across tabs, claim lifecycle + chat triggers, generic wording, dedupe/skip-if-viewing for chat pings, **email fallback** for offline users (verified address, throttled, quiet hours, opt-out) and per-user preferences (migration `012`).
- Claim events now produce: a system line in the chat, `claim:updated` for open screens, and notifications (`realtime/subscribers.js`).
- React: `RealtimeProvider` (one socket per user, token refresh on reconnect), notification bell + page + settings, `ChatPanel` (optimistic send, HTTP fallback when offline, reconnect catch-up, "Seen", typing, contact-info hint) inside the claim page for both roles.
- Not in this phase (by design): Web Push (optional later), handover (Phase 7), matching notifications (Phase 8), moderator access to chats / reports (Phase 9).

## Phase 7 - Handover (Stage 3) & status tracking: DONE
- **Schema:** migration `013` adds `code_nonce, issued_at, reissue_count, claimant_rating, rated_at` to `handovers` (`docs/schema.sql` regenerated). **Run `npm run migrate` on an existing database.**
- **Flow** (guide 7.4): finder arranges (method + time + place, optional pin) -> claim and item `handover_pending`; claimant gets a one-time 6-digit code + QR (derived on demand, only a keyed hash stored); finder enters or scans it at the meeting -> claim `completed`, item `returned`, trust scores updated, chat closed; both confirm -> item `closed`; claimant may rate the finder alias (feeds `trust_score`).
- **Safety:** 5 wrong codes lock it and the 6th attempt is refused even if correct; expired codes are refused before comparison; attempts counted under the item lock and committed before the error; re-issue (max 3) for recovery/rescheduling; place only visible to the two parties and withdrawn when the claim ends; contact details masked in the place text; nothing sensitive in notifications.
- **Timeline:** `GET /items/:id/timeline` + `StatusTimeline` component (owner: every transition and what is still ahead; claimant: own milestones, no notes).
- **Jobs ready, Phase 8 must schedule:** `expireStaleClaims()`, **`expireStaleHandovers()`**, **`closeStaleReturnedItems()`**.
- **React:** `HandoverPanel` (arrange / code / enter / re-issue / confirm + rating), `HandoverCode` (code + QR), `CodeEntry` (type, QR-link prefill, camera scan where supported), `HandoverForm`, `StatusTimeline` on the claim pages and the item's owner panel.
- Deferred by design (Decision 59): moderator confirmation for sensitive items, disputes, penalties/low-trust limits (Phase 9).

## Phase 8 - Matching & scheduled jobs: DONE
- **No schema change** (the `matches` table from migration 009 already fits); `docs/schema.sql` is unchanged.
- **Matching engine** (`matchingRules.js` pure scoring, `matchingService.js`, `matchesRepository.js`): lost <-> found suggestions from blurred location, time, wording, colour, brand and public-photo dHash; hard filters, 0-100 score, confidence bands, generic reasons; identity documents on place + time only, capped. Triggered after item/photo creation (post-commit, fire-and-forget) and by a sweep; idempotent; owner of the lost report notified once (`match.new`, generic). Decisions 60-64.
- **API:** `GET /items/:id/matches`, `GET /matches/mine`, `POST /matches/:id/viewed|dismiss` (owner only, 404 otherwise).
- **Scheduler** (`jobs/`): in-process, serial, per-job MySQL advisory lock, failure-isolated, graceful stop; all three Phase 5/7 job functions are now scheduled, plus new `expireStaleItems`, `matchSweep`, `matchCleanup`. CLI: `npm run jobs -- run <name|all>`. `JOBS_ENABLED`, `MATCHING_ENABLED` switches. Decisions 65-68.
- **Item expiry** (new): open reports past `expires_at` become `expired`; items with a claim in flight are left alone.
- **React:** `MatchList` + `MatchesPanel` (owner panel on a lost report), `Matches` page and nav link, notification links (`match.new`, `item.expired`), claim form pre-selects the lost report from a match.
- Small refactors: `hydratePublic` moved to `services/itemViews.js`; `notify({dedupe})` also dedupes by `item_id`; `itemsRepository.findPublicRowsByIds`.

## Not started (Phase 9)
Admin/moderation (reports, chat access, penalties, low-trust limits, moderator confirmation for sensitive handovers, the `disputed` claim state), optional Web Push, optional embedding-based matching signal.

## Verified how (Phases 1-4, re-run for the Phase 5 hand-off)
- Full suite (unit + integration incl. privacy leak scan and EXPLAIN) executed against MySQL 8.0.46: **50/50 passed** before Phase 5 was added.

## Verified how (original note)
- 12 dependency-free unit tests (fuzz, AES-GCM, state machine, bbox) were executed and pass.
- Integration tests (auth, items, images, privacy leak scan, search, EXPLAIN) and the React build were **written but not executed by the author** (no MySQL / npm network in the authoring sandbox). Run `npm test` and `npm run dev` and report failures.

## Verified how (Phase 5 hardening)
- 29 dependency-free unit tests (matching, question rules, HMAC, state machines) executed and pass.
- The new/updated integration tests in `claims.test.js` and `items.test.js` were **written but not executed** (no MySQL in the authoring sandbox). Run `npm test`.

## Verified how (Phase 6)
- Full suite executed against MySQL 8.0.46 with real Socket.IO clients over a real HTTP server: **139/139 passed** (93 pre-existing + new chat, notification, realtime and unit tests).
- The real-socket tests caught one bug during development (an acknowledgement sent after a forced disconnect was lost, so a suspended user's client hung); fixed and covered by a test.
- The React app builds (`vite build`). ESLint (`eslint.config.js`) is configured for **server code only**, so the React code is **not linted**; server code has 0 errors (3 older warnings in files from earlier phases). **The browser UI itself was not exercised by hand** (no browser in the authoring sandbox): please click through the README smoke test with two accounts.
- `server.js` was booted against a fresh database (all 12 migrations ran from scratch) and its WebSocket endpoint probed: a bad token is refused with `TOKEN_INVALID`, a valid one connects, joining an unknown claim returns `NOT_FOUND`.
- The integration tests of Phases 1-5, which earlier notes list as "written but not executed", were executed in this run: **93/93 passed** on the hardened Phase 5 code before Phase 6 was added.

## Verified how (Phase 7)
- **Executed in the authoring sandbox (no MySQL, no npm network):** 79 dependency-free unit tests pass (36 new: QR encoder, code derivation/hashing, verification/lock/expiry rules, detail validation, timeline, trust). The QR encoder was additionally verified by decoding 61 rendered codes (versions 1-10, up to 213 bytes, Unicode) with OpenCV, and its Reed-Solomon output matches the published ISO 18004 worked example. The new Zod validators were exercised directly (19 checks). All server and web files pass a syntax check; every `.jsx` file parses (TypeScript parser, with a negative control).
- **Written but NOT executed:** `server/tests/handover.test.js` (28 integration tests: arranging, code visibility, 5+1 lock, expiry, concurrency, re-issue, confirm/rating/trust, cancel, job functions, timeline, privacy scans), the changed `claimsService` paths, migration `013` and every React component. **Run `npm test` and the smoke test below and report any failure.** The riskiest untested spots are the SQL in `handoversRepository.js` (job queries) and the migration.

## Verified how (Phase 8)
- **Executed in the authoring sandbox (no MySQL, no npm network):** 109 dependency-free unit tests pass (79 earlier + 18 matching-rule tests + 12 scheduler tests with a fake clock/lock). 11 deliberate code breakages (time order, sensitive cap and radius, wording gate, digit handling, unknown-vs-mismatch, the scheduler's queue flag, overlap guard, stop-waits-for-job) were each caught by a test, then reverted. Every server file passes `node --check`; all 39 `.jsx` files parse (TypeScript parser, with a negative control).
- **Written but NOT executed:** `server/tests/matching.test.js` (20 integration tests: both orders, hard filters, idempotence, notification dedupe, owner-only access, leak scan, dismiss, claim on a match, expired item, public vs private photos, documents, the switch, sweep repair, cleanup), `server/tests/jobs.test.js` (6: item expiry incl. claims in flight, the real advisory lock, all jobs through the scheduler, stale-claim expiry end to end, the CLI), the SQL in `matchesRepository.js` (candidate query, `INSERT IGNORE` affected-rows check, multi-table `DELETE`), `dbLock.js`, and every new React component. **Run `npm test` and the smoke test (steps 10-11) and report any failure.** Riskiest spots: the `INSERT IGNORE ... affectedRows` check, `GET_LOCK` on a pooled connection, and the cleanup `DELETE ... JOIN`.

## Phase 8 completion (review follow-up): DONE
- **Verified by really running it:** MySQL 8.0 + the whole suite. Before this change 259/261 passed; the two failures were a real timeline label bug (Decision 69) and a race in the `deferEmail` test. Now **270/270** integration + unit tests pass (109 unit tests unchanged); `vite build` succeeds.
- Added the missing guide 12.3 jobs (Decision 70-71), `PATCH`/`DELETE /items/:id`, `GET /items/:id/owner-view`, `/me*` aliases (Decision 72-74). Migration `014` (`npm run migrate`).
- New tests: `server/tests/completion.test.js` (9). The web app has **no UI yet** for editing/withdrawing a report; the API is ready.
- Not built (deliberate): daily digest e-mail, `/api/v1` prefix, `PATCH/DELETE /me` (Phase 9/10), moderator UI for the new flags (Phase 9).

## Matching scale and quality update
- Matching now retains Unicode-script words and folds common item synonyms, colour aliases, and minor brand typos. Sensitive documents use a private subtype signal; mismatched subtypes are excluded and unknown subtypes cannot trigger a notification.
- Notifications require strong independent evidence in addition to the score threshold. Work is bounded by an in-process queue, batched writes, dirty-item tracking, candidate ranking, and database-backed notification retry/locks.
- Migration `015_matching_scale` adds matching bookkeeping, notification state, and indexes. Existing open items are spread across the rematch backlog; new, edited, and newly photographed items are marked dirty for the sweep.
- Added private document-type selection to item reporting. The subtype is stored for matching and is not included in public serializers.
- Validation: pending.

## QA run — 2026-10-31
The baseline adversarial QA report was **FAIL**. Remediation on 2026-11-01 fixed the literal-dot contact detector, migration rollback order, dependency advisories, upload env documentation, and root build command. Added server-verified Cloudflare Turnstile for signup/claims, account anonymization/deletion, report/moderation endpoints, and a CI workflow. On MySQL 8.0.41, rollback/reapply completed and the full backend suite passed **286/286**; web tests passed **4/4**; both production dependency audits report zero vulnerabilities; root build and lint succeeded (lint has 12 pre-existing warnings). Browser/E2E and coverage remain unverified; Playwright is unavailable. See `docs/test_result.md` for baseline findings and follow-up evidence. Turnstile production keys still need to be configured before production deployment.
