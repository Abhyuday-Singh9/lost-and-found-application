# TEST RESULT — Lost & Found

**Report updated:** 2026-11-01  
**Baseline run date:** 2026-10-31T23:59:09+05:30  
**Remediation follow-up:** 2026-11-01  
**Commit:** no git  
**Tester:** Copilot SDK in VS Code  
**Environment:** Node v22.6.0 · MySQL 8.0.41 · Windows (build 26100) · DB `lostfound_qa_20261031`  
**Baseline suite runs:** Full backend suite 3 consecutive times; 281 tests per run.  
**Remediation suite:** 286 tests; all passed.

## 1. VERDICT

**PASS WITH LIMITATIONS**

The remediation follow-up passed **286/286 backend tests**, **4/4 web tests**, and **115/115 server unit tests**. Migration rollback/re-apply succeeded, both production dependency audits report zero vulnerabilities, and the root production build passed. Lint passed with 12 warnings.

The original baseline was FAIL (280/281 backend tests per run, same contact-filter failure across three runs). The detailed 171-check matrix and defect descriptions below preserve that baseline; see §15 for remediation results. Browser E2E/accessibility, live Turnstile verification, hosted CI execution, coverage, and parts of the full acceptance matrix remain unverified.

## 2. SUMMARY

| Metric | Value |
|---|---|
| Spec checks | 171 (161 phase IDs + 10 race cases) |
| Baseline spec checks passed / failed / skipped / N/A | 4 / 13 / 150 / 4 |
| Backend baseline | 3 runs of 281; each 280 passed, 1 failed |
| Backend after remediation | 286 passed, 0 failed |
| Web baseline / after remediation | 3/4 / 4/4 passed |
| Follow-up defects fixed | 10/10 baseline findings addressed |
| Flaky | 0 observed in the follow-up run |
| Baseline defects: Critical / High / Medium / Low / Info | 0 / 1 / 6 / 3 / 0 |
| Coverage (lines / branches) | NOT COLLECTED / NOT COLLECTED |
| Coverage — services / serializers / middleware | NOT COLLECTED |
| Backend suite duration | 145.03 s / 145.22 s / 143.32 s |

The phase results and detailed spec-check statuses below are the original baseline: `SKIPPED` means the detailed requirement was not fully proven, even if the broad suite exercised part of that feature. The existing `lostfound_test` database was left untouched because its migration ledger refers to files missing from this checkout. Tests used the isolated `lostfound_qa_20261031` database. Backend runs set `RATE_LIMIT_ENABLED=false` because the repository `.env` otherwise rate-limits the serial suite's own test users; full production rate-limit acceptance remains unverified.

## 3. PHASE RESULTS

The following phase totals are the baseline matrix, not a recalculation of the remediation checks. Remediated checks are described in §15.

| Phase | Tests | Pass | Fail | Skip | N/A | Status |
|---|---:|---:|---:|---:|---:|---|
| 1 Foundation | 12 | 2 | 2 | 8 | 0 | ❌ |
| 2 Auth | 17 | 0 | 2 | 15 | 0 | ❌ |
| 3 Items/Privacy | 20 | 0 | 0 | 20 | 0 | ⚠️ |
| 4 Map/Search | 11 | 0 | 0 | 11 | 0 | ⚠️ |
| 5 Claims | 24 | 1 | 1 | 22 | 0 | ❌ |
| 6 Chat/Notifications | 14 | 0 | 1 | 13 | 0 | ❌ |
| 7 Handover | 13 | 0 | 0 | 13 | 0 | ⚠️ |
| 8 Matching | 12 | 1 | 0 | 11 | 0 | ⚠️ |
| 9 Moderation/Security | 17 | 0 | 5 | 12 | 0 | ❌ |
| 9b AI (optional) | 4 | 0 | 0 | 0 | 4 | ➖ |
| 10 E2E/Release | 17 | 0 | 2 | 15 | 0 | ❌ |
| Concurrency (RC) | 10 | 0 | 0 | 10 | 0 | ⚠️ |
| **Total** | **171** | **4** | **13** | **150** | **4** | **❌** |

## 4. DETAILED RESULTS

Evidence abbreviations: **NOT FULLY VERIFIED** = a portion of the feature was exercised, but the complete criterion (for example all actors, edge cases, persistence, or browser behavior) was not covered; **UNIT** = server unit suite; **FOUNDATION** = `node --test tests/foundation-offline.test.js`; **WEB** = `npm --prefix web test`. For full-run counts see §4.5.

### Phase 1 — Foundation

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P1-01 | API and web startup/shutdown | §15.1 | SKIPPED | NOT FULLY VERIFIED; no live app startup |
| P1-02 | Health response and MySQL version | §15.1 | PASS | Full suite `npm test` against MySQL 8.0.41 passed health checks for `/health` and `/api/health`; no credentials in returned health JSON |
| P1-03 | Reject MySQL below 8.0 | §15.1 | SKIPPED | MySQL 8.0.41 was available; no below-8.0 server stub was available |
| P1-04 | Missing/invalid environment fails safely | §15.1 | SKIPPED | Not run |
| P1-05 | Empty-DB migration/schema constraints | §5 | SKIPPED | Fresh QA DB accepted all 16 migrations and the suite's schema checks; all requested column/type/FK/index constraints were not exhaustively audited |
| P1-06 | Spatial/full-text/composite indexes | §5, §9 | SKIPPED | NOT FULLY VERIFIED; no `SHOW INDEX` |
| P1-07 | Migration rollback and re-apply | §15.1 | FAIL | Baseline: rollback could not drop `idx_claim_answers_hash`, required by a foreign-key constraint. Remediation follow-up: rollback and re-apply both succeeded; see §15. |
| P1-08 | Category seeds and sensitive flags | §5 | SKIPPED | NOT FULLY VERIFIED |
| P1-09 | Example env coverage, secret hygiene, ignore rule | §0.10 | FAIL | Baseline: `UPLOAD_DIR` was missing from `.env.example`; now documented. `.env` is ignored and no JWT/encryption secret literal was found. |
| P1-10 | Standard errors, 404, malformed JSON | §0.7 | SKIPPED | FOUNDATION and backend suite passed unknown-route/malformed-input checks, but the full thrown-error and 30+ bad-request corpus was not covered |
| P1-11 | Helmet, powered-by, and CORS allowlist | §15.1 | PASS | FOUNDATION: security headers present, `X-Powered-By` absent, disallowed origin not reflected; 3/3 |
| P1-12 | Logger redaction | §3.3 | SKIPPED | Not verified against captured application logs |

### Phase 2 — Auth & authorization

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P2-01 | Signup, alias uniqueness, default role/trust | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-02 | Duplicate-email handling | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-03 | Password validation and argon2id | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-04 | Verification-token expiry/replay/hash | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-05 | Unverified-user restrictions | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-06 | Signup CAPTCHA enforcement | §13 | FAIL | Baseline: CAPTCHA absent. Follow-up adds server-verified Turnstile on registration; production configuration still required. |
| P2-07 | Generic login errors/user enumeration | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-08 | Login rate limit | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-09 | Access JWT validation/expiry | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-10 | Refresh cookie flags and token placement | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-11 | Refresh rotation and hashed storage | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-12 | Refresh reuse family revocation/race | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-13 | Logout revocation | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-14 | Password reset expiry/revocation/rate limit | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P2-15 | Banned/suspended/deleted user access | §4.2 | SKIPPED | NOT FULLY VERIFIED |
| P2-16 | Role checks and mass-assignment | §4.2 | SKIPPED | NOT FULLY VERIFIED |
| P2-17 | Account deletion and anonymization | §13 | FAIL | Baseline: route absent. Follow-up adds password-confirmed anonymization, session revocation, open-item/claim cleanup; regression test passed. |

### Phase 3 — Items, uploads, privacy

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P3-01 | Lost/found creation and coordinates | §3, §5 | SKIPPED | NOT FULLY VERIFIED |
| P3-02 | Verification-question count | §7.1 | SKIPPED | NOT FULLY VERIFIED |
| P3-03 | Question quality/choice decoys | §7.1 | SKIPPED | NOT FULLY VERIFIED |
| P3-04 | Expected-answer encryption at rest | §3.3, §5 | SKIPPED | NOT FULLY VERIFIED; no raw DB check |
| P3-05 | Private-note encryption at rest | §3.3 | SKIPPED | NOT FULLY VERIFIED |
| P3-06 | Stable location fuzzing and distribution | §3.3 | SKIPPED | NOT FULLY VERIFIED |
| P3-07 | Sensitive-category public suppression | §3.3 | SKIPPED | NOT FULLY VERIFIED |
| P3-08 | Item mass-assignment protection | §3, §8 | SKIPPED | NOT FULLY VERIFIED |
| P3-09 | 60/90-day expiry defaults | §12.3 | SKIPPED | NOT FULLY VERIFIED |
| P3-10 | Duplicate-post detection | §13 | SKIPPED | NOT FULLY VERIFIED |
| P3-11 | EXIF stripping/resize/re-encode | §3.3 | SKIPPED | NOT FULLY VERIFIED; upload fixture not exercised |
| P3-12 | Magic-byte/type validation | §3.3 | SKIPPED | NOT FULLY VERIFIED |
| P3-13 | Upload size/count/image-bomb limits | §3.3 | SKIPPED | NOT FULLY VERIFIED |
| P3-14 | Random filenames/private-path isolation | §3.3 | SKIPPED | NOT FULLY VERIFIED |
| P3-15 | Private-photo serializer/access control | §3.2 | SKIPPED | NOT FULLY VERIFIED |
| P3-16 | Perceptual hash stored | §5 | SKIPPED | NOT FULLY VERIFIED |
| P3-17 | Public/owner serializer access | §3.2 | SKIPPED | NOT FULLY VERIFIED |
| P3-18 | Global public-response leak scan | §3.2 | SKIPPED | Privacy integration tests ran, but the scanner covers selected endpoints rather than every endpoint/actor combination |
| P3-19 | Explicit allowlist serializer/new-column test | §3.3 | SKIPPED | NOT FULLY VERIFIED |
| P3-20 | Stored XSS browser test | §3.3 | SKIPPED | Playwright unavailable |

### Phase 4 — Map & search

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P4-01 | Default public item statuses | §9 | SKIPPED | NOT FULLY VERIFIED |
| P4-02 | Filters, invalid values, page/limit | §9 | SKIPPED | NOT FULLY VERIFIED |
| P4-03 | Radius/boundary/antimeridian behavior | §9 | SKIPPED | NOT FULLY VERIFIED |
| P4-04 | Nearest sort from fuzzed coordinates | §9 | SKIPPED | NOT FULLY VERIFIED |
| P4-05 | Full-text/LIKE fallback/special chars | §9 | SKIPPED | NOT FULLY VERIFIED |
| P4-06 | Search SQL injection corpus | §9 | SKIPPED | NOT FULLY VERIFIED |
| P4-07 | Lightweight map DTO/bbox validation | §10 | SKIPPED | NOT FULLY VERIFIED |
| P4-08 | EXPLAIN/index usage | §9 | SKIPPED | NOT FULLY VERIFIED |
| P4-09 | Pagination stability/cursor handling | §9 | SKIPPED | NOT FULLY VERIFIED |
| P4-10 | 20k-item p95 search benchmark | §9 | SKIPPED | NOT FULLY VERIFIED |
| P4-11 | LocationPicker/map UI behavior | §10 | SKIPPED | Playwright unavailable |

### Phase 5 — Claims & verification

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P5-01 | Claim form has no answer/correctness leak | §7.2 | SKIPPED | NOT FULLY VERIFIED |
| P5-02 | Finder cannot claim own item | §4.2, §7.2 | SKIPPED | NOT FULLY VERIFIED |
| P5-03 | Scoring, normalization, weights, free text | §7.2 | PASS | UNIT: verification unit module passed in all 3 runs; includes weighted scoring, exact/choice normalization, threshold edges |
| P5-04 | Threshold/free-text outcomes | §7.2 | SKIPPED | Unit logic passed, but configured threshold/integration behavior not fully exercised |
| P5-05 | No answer-learning leak | §7.2 | SKIPPED | NOT FULLY VERIFIED |
| P5-06 | Expected answers inaccessible to claimant | §3.2, §7.2 | SKIPPED | NOT FULLY VERIFIED |
| P5-07 | Claimant-only claim access | §4.2 | SKIPPED | NOT FULLY VERIFIED |
| P5-08 | Three attempts and DB uniqueness | §7.5 | SKIPPED | NOT FULLY VERIFIED |
| P5-09 | 24-hour cooldown | §7.5 | SKIPPED | NOT FULLY VERIFIED |
| P5-10 | Daily active-claim limit | §7.5 | SKIPPED | NOT FULLY VERIFIED |
| P5-11 | Duplicate-answer collusion signal | §7.5 | SKIPPED | NOT FULLY VERIFIED |
| P5-12 | Trust-score claim restrictions | §7.5 | SKIPPED | NOT FULLY VERIFIED |
| P5-13 | Sensitive-item moderator confirmation | §7.5 | SKIPPED | NOT FULLY VERIFIED |
| P5-14 | Lost-report link cannot bypass verification | §7.5 | SKIPPED | NOT FULLY VERIFIED |
| P5-15 | Claim CAPTCHA enforcement | §13 | FAIL | Baseline: CAPTCHA absent. Follow-up adds server-verified Turnstile on claim submission; production configuration still required. |
| P5-16 | Finder-only answer marking | §7.2 | SKIPPED | NOT FULLY VERIFIED |
| P5-17 | Finder-only/idempotent open-chat | §7.3 | SKIPPED | NOT FULLY VERIFIED |
| P5-18 | Finder-only approve/reject and preset reasons | §7.3 | SKIPPED | NOT FULLY VERIFIED |
| P5-19 | Exhaustive item/claim transition matrices | §6.1, §6.2 | SKIPPED | UNIT covers selected transitions, not the required full matrix/DB invariants |
| P5-20 | Atomic history/notification transition effects | §6.1 | SKIPPED | NOT FULLY VERIFIED |
| P5-21 | Item reopening after all claims resolve | §6.1 | SKIPPED | NOT FULLY VERIFIED |
| P5-22 | Single approved claim/concurrent approval | §6.2 | SKIPPED | NOT FULLY VERIFIED |
| P5-23 | Claimant cancel/stale-claim job | §7.5 | SKIPPED | NOT FULLY VERIFIED |
| P5-24 | 72-hour chat duration | §7.3 | SKIPPED | NOT FULLY VERIFIED |

### Phase 6 — Real-time chat & notifications

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P6-01 | Socket authentication/rejection cases | §11 | SKIPPED | NOT FULLY VERIFIED |
| P6-02 | Room authorization and sender spoofing | §11 | SKIPPED | NOT FULLY VERIFIED |
| P6-03 | Chat REST party access | §4.2, §11 | SKIPPED | NOT FULLY VERIFIED |
| P6-04 | Persistence before emit/restart | §11 | SKIPPED | NOT FULLY VERIFIED |
| P6-05 | Message validation/sanitization/closed chat | §11 | SKIPPED | NOT FULLY VERIFIED |
| P6-06 | 20/min REST and socket rate limit | §11 | SKIPPED | NOT FULLY VERIFIED |
| P6-07 | Contact detail detection/masking corpus | §3.3, §11 | FAIL | Baseline: `a [at] b dot com` was not detected. Follow-up server regression (7/7) and web suite (4/4) pass; baseline status retained for matrix totals. |
| P6-08 | Recipient-only read receipts | §11 | SKIPPED | NOT FULLY VERIFIED |
| P6-09 | Claim-scoped typing events | §11 | SKIPPED | NOT FULLY VERIFIED |
| P6-10 | Reconnect catch-up/no gaps | §11 | SKIPPED | NOT FULLY VERIFIED |
| P6-11 | Notification triggers, privacy, latency, email | §11 | SKIPPED | NOT FULLY VERIFIED |
| P6-12 | Own-notification read authorization | §4.2 | SKIPPED | NOT FULLY VERIFIED |
| P6-13 | Message-body log redaction | §3.3 | SKIPPED | Full logs not captured/scanned |
| P6-14 | 100 concurrent socket clients | §11 | SKIPPED | NOT FULLY VERIFIED |

### Phase 7 — Handover & status tracking

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P7-01 | Finder-only handover setup/validation | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| P7-02 | Six-digit CSPRNG/hash/expiry | §7.4 | SKIPPED | UNIT covers derivation/hash shape, not live DB storage/expiry or source CSPRNG requirement |
| P7-03 | Claimant-only code retrieval | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| P7-04 | Verify, attempt lock, completion states | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| P7-05 | Expiry and re-issue invalidation | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| P7-06 | One-time code replay rejection | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| P7-07 | Brute-force lock | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| P7-08 | Verification races | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| P7-09 | Stage-gated exact pickup location | §3.2, §7.4 | SKIPPED | NOT FULLY VERIFIED |
| P7-10 | Dual confirmation and one-time rating | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| P7-11 | Trust-score updates/bounds | §7.5 | SKIPPED | NOT FULLY VERIFIED |
| P7-12 | No-show expiry/reopen | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| P7-13 | Party-only privacy-safe timeline | §6.1 | SKIPPED | NOT FULLY VERIFIED |

### Phase 8 — Matching & automation

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P8-01 | Fixture score ordering and breakdown | §12.1 | SKIPPED | NOT FULLY VERIFIED |
| P8-02 | Candidate filters | §12.1 | SKIPPED | NOT FULLY VERIFIED |
| P8-03 | Configurable weights/validation | §12.1 | SKIPPED | NOT FULLY VERIFIED |
| P8-04 | Matching component unit tests | §12.1 | PASS | UNIT: matching rules passed all 3 runs (text, distance, time, attributes, photo hash, ordering) |
| P8-05 | Create/update idempotence and stale-match removal | §12.1 | SKIPPED | NOT FULLY VERIFIED |
| P8-06 | Notification score threshold | §12.1 | SKIPPED | NOT FULLY VERIFIED |
| P8-07 | Match-payload privacy | §3.2, §12.1 | SKIPPED | NOT FULLY VERIFIED |
| P8-08 | Match owner access/dismissal | §12.1 | SKIPPED | NOT FULLY VERIFIED |
| P8-09 | Match cannot skip verification | §7.2 | SKIPPED | NOT FULLY VERIFIED |
| P8-10 | Expiry/rematch/cleanup job behavior | §12.3 | SKIPPED | NOT FULLY VERIFIED |
| P8-11 | Auto-moderation flags/false positives | §12.3 | SKIPPED | NOT FULLY VERIFIED |
| P8-12 | 10k-candidate match performance | §12.1 | SKIPPED | NOT FULLY VERIFIED |

### Phase 9 — Moderation, safety & hardening

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P9-01 | Abuse reporting/privacy/rate limit | §13 | FAIL | Baseline: route absent. Follow-up adds authenticated report submission, validation, audit, and per-user rate limit; integration test passed. |
| P9-02 | Moderator/admin route scope | §4.2, §13 | FAIL | Baseline: route absent. Follow-up adds moderator/admin role-protected report review; integration test passed. |
| P9-03 | Immediate ban/suspension propagation | §4.2 | SKIPPED | NOT FULLY VERIFIED |
| P9-04 | Admin item removal/history/audit | §13 | FAIL | Baseline: route absent. Follow-up adds role-guarded removal, status history, audit, and public-photo cleanup; integration test passed. |
| P9-05 | Audit-log coverage/append-only/privacy | §13 | SKIPPED | NOT FULLY VERIFIED; route/action matrix not verified |
| P9-06 | Production-mode headers/errors | §15 | SKIPPED | Production server not started |
| P9-07 | CSRF protection on cookie endpoints | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P9-08 | XSS corpus/browser execution | §3.3 | SKIPPED | Playwright unavailable |
| P9-09 | Parameter fuzz and SQL structure audit | §0.6, §14 | SKIPPED | Controller scan found no SQL statements (one `DELETE` comment); repository-wide/fuzz checks not run |
| P9-10 | Auth-bypass/JWT attack corpus | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| P9-11 | Endpoint rate limits/IP spoofing | §4.1 | SKIPPED | NOT FULLY VERIFIED; runtime emitted `ERR_ERL_KEY_GEN_IPV6` diagnostics, behavior not validated |
| P9-12 | Upload security re-check | §3.3 | SKIPPED | NOT FULLY VERIFIED |
| P9-13 | Production dependency audit | §16 | FAIL | Baseline: 3 High server + 2 Moderate web findings. Follow-up upgraded dependencies; both production audits report zero vulnerabilities. |
| P9-14 | Repository/history secret scan | §0.10 | SKIPPED | No Git repository/history available; only `.env.example` checked |
| P9-15 | Captured-log canary/secret scan | §3.3 | SKIPPED | Full suite/log capture unavailable |
| P9-16 | Deletion/anonymization across tables | §13 | FAIL | Baseline: deletion absent. Follow-up implements anonymization and cleanup; API integration test passed. |
| P9-17 | OWASP checklist references | §16 | SKIPPED | No completed test mapping can be substantiated |

### Phase 9b — Optional Python AI service

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P9B-01 | Node-only behavior with AI disabled | §12.2 | N/A | Optional AI service not built |
| P9B-02 | Service-down/slow/invalid-response fallback | §12.2 | N/A | Optional AI service not built |
| P9B-03 | Public-data-only service requests | §12.2 | N/A | Optional AI service not built |
| P9B-04 | Embedding persistence/cosine behavior | §12.2 | N/A | Optional AI service not built |

### Phase 10 — Polish, E2E & release

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| P10-01 | Full happy-path E2E/privacy interception | §17 | SKIPPED | NOT FULLY VERIFIED; Playwright unavailable |
| P10-02 | Wrong-answer/attempt-limit failure path | §17 | SKIPPED | NOT FULLY VERIFIED; Playwright unavailable |
| P10-03 | Handover-code lock/re-issue path | §17 | SKIPPED | NOT FULLY VERIFIED; Playwright unavailable |
| P10-04 | Finder rejection/second claimant path | §17 | SKIPPED | NOT FULLY VERIFIED; Playwright unavailable |
| P10-05 | Claimant no-show expiry path | §17 | SKIPPED | NOT FULLY VERIFIED; Playwright unavailable |
| P10-06 | Unverified posting rejection UI | §17 | SKIPPED | NOT FULLY VERIFIED; Playwright unavailable |
| P10-07 | Mid-session ban/socket disconnect | §17 | SKIPPED | NOT FULLY VERIFIED; Playwright unavailable |
| P10-08 | Protected-route/admin-page access | §17 | SKIPPED | Playwright unavailable |
| P10-09 | Token storage/refresh/logout sync | §17 | SKIPPED | Playwright unavailable |
| P10-10 | Empty/loading/error and console checks | §17 | SKIPPED | Playwright unavailable |
| P10-11 | Accessibility scans/keyboard journey | §17 | SKIPPED | Playwright/axe unavailable |
| P10-12 | Responsive/touch/map checks | §17 | SKIPPED | Playwright unavailable |
| P10-13 | PWA/i18n checks | §13 | SKIPPED | Browser checks unavailable |
| P10-14 | Terms/privacy/consent/safety guidance | §13 | SKIPPED | Browser checks unavailable |
| P10-15 | Production build/run instructions | §15 | FAIL | Baseline: root build alias absent. Follow-up adds `npm run build`; root production build succeeds, but production API/source-map checks remain unverified. |
| P10-16 | Backup/restore row-count check | §15 | SKIPPED | NOT FULLY VERIFIED |
| P10-17 | CI E2E workflow | §15 | FAIL | Baseline: workflow absent. Follow-up adds CI for MySQL-backed tests/build/lint; full browser E2E still unavailable. |

### Concurrency cases

| ID | Test | Spec ref | Status | Evidence |
|---|---|---|---|---|
| RC-01 | Parallel claim submissions | §7.5 | SKIPPED | NOT FULLY VERIFIED |
| RC-02 | Concurrent approvals | §6.2 | SKIPPED | NOT FULLY VERIFIED |
| RC-03 | Parallel wrong handover codes | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| RC-04 | Parallel correct-code verification | §7.4 | SKIPPED | NOT FULLY VERIFIED |
| RC-05 | Parallel refresh-token reuse | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| RC-06 | Parallel open-chat calls | §7.3 | SKIPPED | NOT FULLY VERIFIED |
| RC-07 | Expiry/approval transition race | §6.1 | SKIPPED | NOT FULLY VERIFIED |
| RC-08 | Duplicate signup race | §4.1 | SKIPPED | NOT FULLY VERIFIED |
| RC-09 | Concurrent cron execution | §12.3 | SKIPPED | NOT FULLY VERIFIED |
| RC-10 | Parallel rating submissions | §7.4 | SKIPPED | NOT FULLY VERIFIED |

### Follow-up execution against MySQL

The existing `lostfound_test` schema had a migration ledger for three files not present in this checkout (`013_adaptive_matching_schema.js`, `014_verification_questions_attribute_id.js`, `015_claim_probes.js`). It was left unchanged. A new database, `lostfound_qa_20261031`, was created with `utf8mb4`; the current project's 16 migrations applied successfully there.

| Run | Command | Result |
|---|---|---|
| Initial attempt | `npm test` with `DB_NAME_TEST=lostfound_qa_20261031` and the `.env` rate limit enabled | 182 passed / 99 failed; later failures were test-user setup blocked by the process-wide signup rate limit. Excluded from the clean three-run series. |
| 1 | `npm test` with `DB_NAME_TEST=lostfound_qa_20261031`, `RATE_LIMIT_ENABLED=false` | 280 passed / 1 failed / 0 skipped; 145.03 s |
| 2 | Same full-suite command and environment | 280 passed / 1 failed / 0 skipped; 145.22 s |
| 3 | Same full-suite command and environment | 280 passed / 1 failed / 0 skipped; 143.32 s |
| Coverage command | `npm run test -- --coverage` with the same test DB and rate-limit override | 280 passed / 1 failed; same contact-filter test; no coverage report was generated |
| Frontend | `npm test` from `web` | 3 passed / 1 failed; obfuscated email was not detected |
| Rollback | `npm run migrate:rollback` with `NODE_ENV=test`, `DB_NAME_TEST=lostfound_qa_20261031` | Failed: `DROP INDEX idx_claim_answers_hash` is rejected because the index is required by a foreign-key constraint. The schema remains at migration 016. |

The one backend baseline failure was consistently `literal "dot" obfuscation is detected and masked`; this was fixed. The requested `npm run test -- --coverage` script did not produce coverage data, so coverage remains NOT COLLECTED.

## 5. SKIPPED / NOT TESTED

| ID(s) | Reason | Risk of not testing |
|---|---|---|
| P1-01, P1-03–P1-06, P1-08, P1-10, P1-12 | Live combined API/web start-stop, old-MySQL simulation, exhaustive schema/index validation, full error corpus, and logger-redaction scan not run; migration latest did succeed on the fresh QA DB | Remaining startup, schema, error, and logging guarantees are not established |
| P2-01–P2-05, P2-07–P2-16 | Backend auth integration tests ran, but full uniqueness scale, rate-limit behavior, cookie matrix, malformed JWT matrix, and all role/status actors were not all proven; tests ran with rate limits disabled | Auth behavior is only partially verified; limit controls specifically remain unverified |
| P3-01–P3-20 | DB integration suite ran, but exhaustive privacy actor scans, raw encrypted-field inspection, 500-item fuzz distribution, upload attack corpus, and browser XSS were not established | Item privacy, upload hardening, and full serializer coverage remain unverified |
| P4-01–P4-11 | Search integration tests ran; 20k-item performance, EXPLAIN acceptance, all filter combinations, edge geographies, and browser map behavior not established | Search correctness/performance and map UX remain partly unverified |
| P5-01, P5-02, P5-04–P5-14, P5-16–P5-24 | Claim/API and unit tests ran, but the full actor matrix, fake-clock thresholds, every transition pair, DB-level tampering, notifications, and all races were not covered by the prompt's strict acceptance criteria | Remaining claim authorization/state/concurrency guarantees are not established |
| P6-01–P6-06, P6-08–P6-14 | Chat/socket integration tests ran; only the separate obfuscated-email pattern failed. 100-client load, full event privacy scan, logs, and complete rate-limit acceptance were not run | Realtime/privacy/load guarantees remain partly unverified |
| P7-01–P7-13 | Handover integration tests ran; all required expiry, secret/log scan, dual-actor matrix and parallel-race variants were not established individually | Handover edge cases and concurrency guarantees remain partly unverified |
| P8-01–P8-03, P8-05–P8-12 | Matching/jobs integration and unit tests ran, but 10k performance and all cron concurrency/notification assertions were not proven against the full test prompt | Matching scale and job-race guarantees remain partly unverified |
| P9-03, P9-05–P9-12, P9-14–P9-15, P9-17 | No browser XSS suite or Git history scan; some moderation/security features are absent; broad IDOR, fuzz, audit-log and OWASP tests not complete | Broader access control, logs, abuse resistance and OWASP coverage remain unverified |
| P10-01–P10-14, P10-16 | Playwright and axe are unavailable; E2E flows, browser privacy/accessibility/responsive checks and backup/restore were not run | No browser journey or release UX evidence |
| RC-01–RC-10 | Existing tests cover selected concurrency paths, but not the complete ten-scenario 20+ request matrix and post-race invariants | Full race-condition guarantees remain unverified |
| Coverage metrics | The project's coverage command runs tests but emits no coverage report | Required coverage thresholds cannot be determined |

## 6. BASELINE FLAKY-TEST REVIEW

| ID | Runs (pass/fail pattern) | Suspected cause |
|---|---|---|
| None observed | Baseline full backend suite: 3 runs, each 280 pass / 1 fail; same failure. Follow-up suite: 286/286 pass. | No run-to-run variation observed in these runs |

## 7. DEFECTS IDENTIFIED IN BASELINE RUN

The following entries describe findings from the baseline audit. Subsequent implementation and verification status is summarized in §15.

### DEF-001 — High vulnerabilities in server production dependencies
- **Severity:** HIGH
- **Test ID(s):** P9-13
- **Spec ref:** §16
- **Reproduction:** From `server`, run `npm audit --omit=dev`.
- **Expected:** No unresolved High/Critical production dependency vulnerabilities.
- **Actual:** Exit code 1; npm reports 3 HIGH findings affecting `nodemailer`, `sharp`, and `zod`.
- **Impact:** Known dependency vulnerabilities remain in the production dependency tree.
- **Baseline follow-up:** Resolved; patched dependencies pass both current production audits with zero vulnerabilities. See §15.

### DEF-002 — Moderate vulnerabilities in web production dependencies
- **Severity:** MEDIUM
- **Test ID(s):** P9-13
- **Spec ref:** §16
- **Reproduction:** From `web`, run `npm audit --omit=dev`.
- **Expected:** No unresolved High/Critical findings; document remaining moderate risks.
- **Actual:** Exit code 1; npm reports 2 MODERATE advisories in `react-router` / `react-router-dom`.
- **Impact:** Vulnerable router versions are included in the production web dependency tree.
- **Baseline follow-up:** Resolved; router upgraded and production web audit reports zero vulnerabilities. See §15.

### DEF-003 — CAPTCHA is absent from signup and claim flows
- **Severity:** MEDIUM
- **Test ID(s):** P2-06, P5-15
- **Spec ref:** §13
- **Reproduction:** Search `server/src` and `web/src` for `captcha`; no references are present.
- **Expected:** Server validates a CAPTCHA token on signup and claim submission.
- **Actual:** No CAPTCHA integration or validation was found.
- **Impact:** Automated signup/claim abuse has no CAPTCHA barrier.
- **Baseline follow-up:** Implemented with server-verified Turnstile and unit tests. Live provider integration still requires production credentials. See §15.

### DEF-004 — Account deletion/anonymization is not implemented
- **Severity:** MEDIUM
- **Test ID(s):** P2-17, P9-16
- **Spec ref:** §13
- **Reproduction:** Inspect `server/src/routes/me.js` and `docs/PROGRESS.md`; `DELETE /me` is explicitly deferred/not built.
- **Expected:** A user can delete their account, with personal data anonymized and tokens revoked.
- **Actual:** No deletion route is implemented.
- **Impact:** The required account-deletion/privacy workflow is unavailable.
- **Baseline follow-up:** Implemented with password confirmation, anonymization, token invalidation, item/claim cleanup, and an API regression test. See §15.

### DEF-005 — Obfuscated email containing literal “dot” is not detected
- **Severity:** MEDIUM
- **Test ID(s):** P6-07
- **Spec ref:** §3.3, §11
- **Reproduction:** Run `node --test tests/unit/contactInfo.test.js` from `server`.
- **Expected:** `maskContactInfo('a [at] b dot com')` flags and masks the email.
- **Actual:** The test fails; `found` does not include `email`. The web helper test fails for the same input.
- **Impact:** This contact-sharing form can evade the server chat filter and the client warning.
- **Baseline follow-up:** Resolved; server and client now detect the specified obfuscation, and server/web tests pass. See §15.

### DEF-006 — Report and moderation API routes are absent
- **Severity:** MEDIUM
- **Test ID(s):** P9-01, P9-02, P9-04
- **Spec ref:** §8, §13
- **Reproduction:** Inspect the registered files in `server/src/routes`; there is no reports or admin route module.
- **Expected:** Report submission/review, scoped admin access, and item removal endpoints.
- **Actual:** No corresponding routes are registered.
- **Impact:** Users cannot submit abuse reports through the API and moderators/admins cannot perform the required actions.
- **Baseline follow-up:** Implemented report submission, moderator/admin review, audited item removal, and an integration test. Broader IDOR coverage remains in the baseline skipped matrix. See §15.

### DEF-007 — `.env.example` omits `UPLOAD_DIR`
- **Severity:** LOW
- **Test ID(s):** P1-09
- **Spec ref:** §0.10
- **Reproduction:** Compare raw environment keys in `server/src/config/env.js` with `.env.example`.
- **Expected:** Every environment variable used by the app is documented.
- **Actual:** Optional raw variable `UPLOAD_DIR` is absent. No JWT/encryption secret literal was found, and `.env` is ignored.
- **Impact:** Deployers cannot discover the supported upload-directory override from the example file.
- **Baseline follow-up:** Resolved; documented as an optional setting in `.env.example`. See §15.

### DEF-008 — Root production build command is missing
- **Severity:** LOW
- **Test ID(s):** P10-15
- **Spec ref:** §15
- **Reproduction:** Run `npm run build` from the repository root.
- **Expected:** The documented root build command succeeds.
- **Actual:** npm exits 1 with `Missing script: "build"`; `npm --prefix web run build` succeeds.
- **Impact:** The required root-level release command is unavailable, although the web package builds directly.
- **Baseline follow-up:** Resolved for the root web build command; API production configuration checks remain unverified. See §15.

### DEF-009 — No CI workflow is present
- **Severity:** LOW
- **Test ID(s):** P10-17
- **Spec ref:** §15
- **Reproduction:** Check for `.github/workflows`; the directory does not exist.
- **Expected:** CI runs the happy path and at least three failure-path E2E tests.
- **Actual:** No workflow directory or CI E2E configuration is present.
- **Impact:** Release acceptance is not automatically enforced.
- **Baseline follow-up:** A GitHub Actions workflow was added for build, lint, unit, and MySQL-backed tests; hosted execution remains pending. Browser E2E is not included because Playwright is unavailable. See §15.

### DEF-010 — Migration rollback cannot drop a foreign-key-dependent index
- **Severity:** MEDIUM
- **Test ID(s):** P1-07
- **Spec ref:** §15.1
- **Reproduction:** Set `NODE_ENV=test` and `DB_NAME_TEST=lostfound_qa_20261031`, then run `npm run migrate:rollback`.
- **Expected:** All migrations roll back, after which `npm run migrate` can re-apply them.
- **Actual:** Exit code 1 while migration `016_claim_fraud` tries to drop `idx_claim_answers_hash`; MySQL reports that the index is required by a foreign-key constraint. The schema remains at migration 016.
- **Impact:** The documented rollback round-trip cannot complete on a fresh database.
- **Baseline follow-up:** Resolved; the rollback now safely handles the dependent foreign key, and rollback/re-apply both succeeded on the isolated QA database. See §15.

## 8. SECURITY & PRIVACY CHECKLIST (§16 of the build guide)

| Item | Result | Test ref |
|---|---|---|
| No SQL string concatenation anywhere | ⚠️ NOT VERIFIED (controller scan found no SQL statements; repository scan incomplete) | P9-09 |
| All `:id` routes check ownership/role (no IDOR) | ⚠️ NOT VERIFIED | 4.2 |
| Passwords argon2id; refresh tokens hashed | ⚠️ NOT VERIFIED against DB | P2-03, P2-11 |
| JWT secrets/expiry from env; cookie flags | ⚠️ NOT VERIFIED | P2-09, P2-10 |
| Verification answers & private notes encrypted at rest | ⚠️ NOT VERIFIED against DB | P3-04, P3-05 |
| Handover codes hashed; attempts limited | ⚠️ NOT VERIFIED against DB | P7-02, P7-04 |
| Uploads: MIME + magic-byte, size cap, random names, non-executable path | ⚠️ NOT VERIFIED | P3-11…P3-14 |
| Output escaping (XSS) for chat/descriptions | ⚠️ NOT VERIFIED in browser | P9-08 |
| Rate limits on auth, claims, messages, uploads | ⚠️ NOT VERIFIED; IPv6 diagnostic emitted | P9-11 |
| Privacy leak test passes on all public endpoints | ⚠️ NOT VERIFIED; existing scanner has limited endpoint coverage | P3-18, 4.1 |
| Logs contain no secrets/PII | ⚠️ NOT VERIFIED | P9-15 |
| Account deletion anonymizes data | Baseline FAIL — follow-up API test passed; broader data/privacy acceptance remains unverified; see §15 | P2-17, P9-16 |

## 9. OWASP TOP 10 MAPPING

| Category | Covered by | Result |
|---|---|---|
| A01 Broken Access Control | P2-16, IDOR matrix | NOT VERIFIED — full actor matrix not run |
| A02 Cryptographic Failures | P2-03, P2-09, P3-04, P7-02 | NOT VERIFIED |
| A03 Injection | P9-08, P9-09 | NOT VERIFIED; controller scan only |
| A04 Insecure Design | P5 state/verification, P7 handover | NOT VERIFIED |
| A05 Security Misconfiguration | P1-11, P9-06 | Partial: offline header/CORS test passed; production mode NOT VERIFIED |
| A06 Vulnerable and Outdated Components | P9-13 | Baseline FAIL — both follow-up production audits report zero vulnerabilities |
| A07 Identification and Authentication Failures | P2-04–P2-15, P9-10 | NOT VERIFIED |
| A08 Software and Data Integrity Failures | P3-11–P3-16, P10-16–P10-17 | NOT VERIFIED |
| A09 Security Logging and Monitoring Failures | P1-12, P9-05, P9-15 | NOT VERIFIED |
| A10 Server-Side Request Forgery | P9-17 | NOT VERIFIED; no SSRF test executed |

## 10. DEFINITION OF DONE (§17) CHECK

❌ **NOT VERIFIED.** Backend/API checks passed after remediation, but a full new-user browser journey could not be completed because Playwright is unavailable and that E2E flow is not implemented in the repository.  
**“No party's identity, exact location, or verification answers were exposed at any step.” — NOT VERIFIED.**

## 11. PERFORMANCE NUMBERS

| Measure | Result | Target |
|---|---|---|
| Search p95 (20k items) | NOT VERIFIED | < 500 ms |
| Notification latency | NOT VERIFIED | < 1 s |
| Matching 1 item vs 10k | NOT VERIFIED | — |

## 12. SPEC AMBIGUITIES & DECISIONS

- The test prompt asks for root `npm run migrate:latest`, while this project exposes root `npm run migrate` (which applies the latest migrations). A fresh QA DB accepted all 16 migrations; rollback and re-apply now both pass.
- The test prompt requires root `npm run build`; this alias was added and verified. Production API/source-map checks remain unverified.
- The existing `lostfound_test` database had migration entries for files missing from this checkout, so it was left untouched. All integration tests ran against a newly created `lostfound_qa_20261031` database, isolated from the configured development database.
- The build guide describes Phases 9–10 as subsequent phases; current progress states Phase 8 is complete and account deletion/moderation UI are not built. This run treated the test prompt's Phase 9–10 requirements as in-scope, safer interpretation.
- `express-rate-limit` emitted `ERR_ERL_KEY_GEN_IPV6` diagnostics during offline app tests. The configured key generator delegates to `ipKeyGenerator`, but IPv6 rate-limit behavior was not exercised; recorded as a validation risk, not a confirmed bypass.

## 13. RECOMMENDED NEXT STEPS

1. Configure Turnstile keys in production and validate the live provider flow.
2. Execute the new CI workflow on the hosted runner.
3. Add Playwright/axe and complete browser journeys, privacy interception, accessibility, responsive, and performance checks.
4. Add coverage instrumentation and enforce project-specific thresholds.
5. Continue the remaining broad security/privacy/actor-matrix checks; these were not covered by the remediation suite.

## 14. APPENDIX — BASELINE COMMANDS RUN

Commands were run from the project directory unless otherwise noted; environment variables were set only for the command needing the dedicated test DB.

| # | Command | Exit | Key output |
|---:|---|---:|---|
| 1 | `node --version`; `npm --version` | 0 | Node v22.6.0; npm 10.8.2 |
| 2 | `npm --prefix server run test:unit` (before added regression case) | 0 | 111 tests passed |
| 3 | `node --test tests/foundation-offline.test.js` (from `server`) | 0 | 3 passed |
| 4 | `npm --prefix web test` | 1 | 3 passed, 1 failed: obfuscated `dot` email not detected |
| 5 | `npm run lint` | 0 | 0 errors, 12 warnings |
| 6 | `npm --prefix web run build` | 0 | Vite build succeeded; large-chunk warning |
| 7 | `npm audit --omit=dev` (from `server`) | 1 | 3 High findings |
| 8 | `npm audit --omit=dev` (from `web`) | 1 | 2 Moderate findings |
| 9 | `npm test` with `DB_NAME_TEST=lostfound_test` | 1 | Migration could not connect to `localhost:3306/lostfound_test` (`ECONNREFUSED`) |
| 10 | `npm run test -- --coverage` with `DB_NAME_TEST=lostfound_test` | 1 | Same DB connection failure before test execution |
| 11 | `npm run migrate:rollback` with `NODE_ENV=test`, `DB_NAME_TEST=lostfound_test` | 1 | Same DB connection failure; no rollback occurred |
| 12 | `npm run migrate:latest` | 1 | Missing script |
| 13 | `npm run build` | 1 | Missing script; web package-local build passed |
| 14 | `node --test tests/unit/contactInfo.test.js` (from `server`) | 1 | 6 passed, 1 failed on the specified obfuscated email |
| 15 | `npm run test:unit` (from `server`), 3 consecutive runs after adding the regression case | 1 each | Each run: 112 tests, 111 passed, 1 failed, 0 skipped; 3.01 s total |
| 16 | `npm run lint` after test additions | 0 | 0 errors, 12 warnings |
| 17 | `Start-Service MYSQL80` | 1 | Permission error: could not open service |
| 18 | `git rev-parse --show-toplevel` | 128 | Not a Git repository |
| 19 | Static config/example, CAPTCHA, route, CI and controller SQL scans | 0 / 1 for no-match scans | `UPLOAD_DIR` missing; no CAPTCHA refs; no report/admin routes or CI workflow; no SQL statements found in controllers |
| 20 | MySQL connection/version and schema-name probe | 0 | MySQL 8.0.41; existing `lostfound_test` identified separately from dev DB |
| 21 | Inspect migration ledger in existing `lostfound_test` | 0 | Three applied migration names absent from this checkout; DB left untouched |
| 22 | Create fresh `lostfound_qa_20261031` database | 0 | New `utf8mb4` schema created; no existing schema dropped or modified |
| 23 | `npm test` with `DB_NAME_TEST=lostfound_qa_20261031` (rate limit inherited from `.env`) | 1 | 182 passed / 99 failed; signup limiter blocked later test setup; not used as final stability result |
| 24 | `npm test`, `DB_NAME_TEST=lostfound_qa_20261031`, `RATE_LIMIT_ENABLED=false` (run 1) | 1 | 280 / 281 passed; only literal-dot obfuscated-email test failed; 145.03 s |
| 25 | Same `npm test` command/environment (runs 2 and 3) | 1 each | Each 280 / 281 passed with the same one failure; 145.22 s and 143.32 s |
| 26 | `npm run test -- --coverage` with the QA DB and rate-limit override | 1 | 280 / 281 passed; same failure; command produced no coverage report |
| 27 | `npm run migrate:rollback` with `NODE_ENV=test`, `DB_NAME_TEST=lostfound_qa_20261031` | 1 | Rollback fails dropping `idx_claim_answers_hash`, required by foreign-key constraint; DB remains at migration 016 |
| 28 | `npm test` without the rate-limit override (coverage-command probe), interrupted after 30 seconds | stopped | A second misconfigured run was stopped; no result counted |
| 29 | `npm test` from `web` | 1 | 3 passed / 1 failed: obfuscated email format |
| 30 | `npm --prefix web run build` | 0 | Production web build succeeds; large-chunk warning |

## 15. REMEDIATION FOLLOW-UP — 2026-11-01

| Baseline finding | Change | Follow-up verification |
|---|---|---|
| DEF-001 / DEF-002: production dependency advisories | Upgraded server `nodemailer`, `sharp`, `zod`, and web `react-router-dom`; lockfiles updated | `npm audit --omit=dev` in both packages: 0 vulnerabilities |
| DEF-003: CAPTCHA absent | Added Cloudflare Turnstile verification to registration and claim submission; production requires site/secret keys; failures fail closed | CAPTCHA service unit tests pass; live provider integration not run because production credentials are not configured |
| DEF-004: account deletion absent | Added password-confirmed `/api/me` deletion: anonymizes identity, revokes sessions, cancels active claims, closes conversations, removes active listings/photos, and scrubs prior audit metadata | Full backend API test passed, including wrong-password rejection and access/refresh invalidation |
| DEF-005: obfuscated email missed | Updated matching server/client email patterns to detect whitespace-delimited `dot` | Server contact tests 7/7 and web tests 4/4 pass |
| DEF-006: reports/moderation absent | Added report creation, moderator/admin report listing/status updates, audited item removal, public image cleanup, and rate limits | Full backend moderation integration test passed |
| DEF-007: `UPLOAD_DIR` undocumented | Added the optional upload-directory setting to `.env.example` | Manual config/example verification |
| DEF-008: root build alias absent | Added root `npm run build` | Production build succeeded; existing large-chunk warning remains |
| DEF-009: CI workflow absent | Added GitHub Actions workflow for MySQL 8, lint, build, web tests, server unit tests, and backend suite | Workflow file inspected; hosted GitHub Actions execution not available in this environment |
| DEF-010: migration rollback failed | Temporarily drops the dependent question foreign key, removes the index, then restores the foreign key before continuing rollback | Against `lostfound_qa_20261031`, rollback batch of 16 succeeded and all 16 migrations re-applied successfully |

### Follow-up checks

| Check | Result |
|---|---|
| Full backend suite against `lostfound_qa_20261031`, `RATE_LIMIT_ENABLED=false` | **286 passed / 0 failed / 0 skipped** |
| Web test suite | **4 passed / 0 failed** |
| Server unit tests | **115 passed / 0 failed** |
| Root lint | Passed with 12 existing warnings; 0 errors |
| Root production build | Passed; Vite reports a large chunk warning |
| Server production dependency audit | 0 vulnerabilities |
| Web production dependency audit | 0 vulnerabilities |
| Migration rollback then re-apply | Both succeeded; 16 migrations rolled back and reapplied |
| Browser E2E / axe accessibility | Not run; Playwright/axe are unavailable |
| Turnstile live provider verification | Not run; provider credentials/test environment were unavailable |
| Coverage | Not collected; repository test command does not generate coverage output |

The full backend run is the serial integration run (`tests/run.js` uses `--test-concurrency=1`). Do not execute DB integration test files concurrently against the same QA schema; their setup truncates shared tables.

### Deployment notes and remaining risks

- Set `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, and `VITE_TURNSTILE_SITE_KEY` for production; the server intentionally refuses production startup without its Turnstile keys.
- Run the CI workflow in GitHub before release; it was not possible to execute on the hosted runner here.
- Browser E2E/accessibility and coverage thresholds remain unverified. The baseline verdict stays recorded above; use this follow-up table for current fix status.
