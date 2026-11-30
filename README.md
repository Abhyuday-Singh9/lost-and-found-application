# Lost & Found - Phases 1-8

Node 20+ / Express / MySQL 8 / React (Vite). Covers: foundation, auth, item reporting (with privacy), search + map, claims & verification (stages 1-2), real-time chat + notifications, handover with one-time code/QR + status timeline, lost/found matching + scheduled background jobs.

## 1. Database (fresh start recommended)

If you used the previous `v1` project, **drop and recreate the database**; the migration names changed and knex will complain about missing files otherwise.

```sql
DROP DATABASE IF EXISTS lostfound;
CREATE DATABASE lostfound CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS lostfound_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'lostfound_user'@'localhost' IDENTIFIED BY 'your-password';
GRANT ALL ON lostfound.*      TO 'lostfound_user'@'localhost';
GRANT ALL ON lostfound_test.* TO 'lostfound_user'@'localhost';
```

Either run the migrations (step 3) **or** load the plain SQL: `mysql -u root -p < docs/schema.sql` (creates `lostfound` and all 17 tables).

## 2. Configure

```bash
cp .env.example .env
node -e "console.log('JWT_SECRET='+require('crypto').randomBytes(48).toString('hex'))"
node -e "console.log('ENCRYPTION_KEY='+require('crypto').randomBytes(32).toString('hex'))"
# paste both lines + your DB_* values into .env
```

## 3. Install, migrate, run

```bash
npm install && npm run install:all
npm run migrate          # skip if you loaded docs/schema.sql. Existing DB? Migrations 011-015 include claim encryption, notification preferences, handover columns, expiry reminders, and scalable matching.
npm run dev              # API :4000, web :5173
```

Open http://localhost:5173. With no SMTP configured, verification/reset emails are written to `server/.dev-mail/` - open the file and follow the link.

## 4. Tests

```bash
npm test                 # migrates <DB_NAME>_test, then runs unit + integration tests serially
npm --prefix server run test:unit   # dependency-free unit tests only (no DB)
```

## Layout
`server/src`: routes -> controllers -> services -> repositories (all SQL), `serializers/` (allowlist DTOs), `validators/` (Zod), `db/sql/*.sql` (schema source of truth), `jobs/` (scheduler, advisory lock, job list, CLI).
`docs/`: schema.sql, API.md, DECISIONS.md, PROGRESS.md, PRIVACY_CHECKLIST.md.

## Manual smoke test
1. Register -> open the mail file -> verify -> sign in.
2. "I found something" -> fill the wizard (3 questions) -> add a photo -> post.
3. Open the item as yourself (private panel visible) and in a private window (only blurred area, no questions/notes).
4. Browse: try text, category, "Near me" (deny GPS to see the pin fallback), radius, sort nearest, pagination.
5. Map: zoom out (clusters) and in (300 m circles).
6. Claims (use two accounts, e.g. a normal and a private window): the second account opens the found item -> "Claim this item" -> answers. Stage 1 checks both answer score and evidence strength; weak or guessable verification questions are rejected when posting. Failed and replayed claims do not reach the finder. As the finder open **My items -> item -> View claims**, mark answers, **Ask follow-up questions**, then **Approve** (item becomes `verified`) or **Reject**.
7. Chat + notifications (two accounts, two windows): after the finder clicks **Ask follow-up questions**, both claim pages show a **Conversation** panel. Type in one window: the other updates instantly, shows "typing…" and "Seen". Try pasting `call me on 98765 43210`: it is hidden before sending. The bell in the top bar counts unread notifications live; open **Notifications** for the list and **Settings** (email on/off, quiet hours).
8. Offline fallback: close the claimant's window, send a message as the finder, then look in `server/.dev-mail/`: the claimant gets a generic email (title + link only).
9. Handover (two accounts): after **Approve**, the finder's claim page shows **Arrange the handover**: pick a place and a time within 24 h. The claimant's claim page now shows the place and a **6-digit code with a QR**. As the finder enter the code (try a wrong one first: it counts down from 5 tries; after the 5th the handover locks and even the right code is refused until you press **Issue a new code**). A correct code marks the item **returned**; both sides then press the confirm button (the claimant can rate) and the item closes. The **Progress** timeline on the claim page and under *My items -> item* shows every step. To try the QR, point a phone camera at the claimant's screen: the link opens the finder's claim page with the code pre-filled (log in as the finder). In Chrome the finder page also has a **Scan QR code** button that reads it with the camera.

10. Matching (two accounts): account A: **I lost something** (e.g. category *Phones*, title "Black phone lost near market", a pin on the map, a time a few hours ago). Account B: **I found something** with similar details, the same category and a nearby pin, found around the time A lost it. A's bell lights up only when there is a sufficiently strong match; **Matches** shows B's item with a confidence band and generic reasons, never a score. A shared document type can strengthen a document match; leaving the type unknown suppresses its notification. **This is mine** opens the claim form with the lost report pre-selected; **Not mine** hides it for good. Matching also considers multilingual wording, common item synonyms, normalized colours/brands, and public photo similarity.
11. Background jobs: with `npm run dev` the jobs start about 20 s after boot (look for `scheduled jobs started` in the API log). Try one by hand: `npm run jobs -- list`, then `npm run jobs -- run expireStaleItems`. To see expiry work, set an open report's `expires_at` to the past in MySQL and run it: the report becomes **expired** and its owner gets a notification.

## Production notes (Phase 8)
- Run `npm run migrate` to apply migrations `015_matching_scale` and `016_claim_fraud` before deploying this update.
- **Scheduled jobs now exist.** The API process runs them itself (`JOBS_ENABLED=true`, the default): `expireStaleClaims`, `purgeClaimAnswers` (daily), `expireStaleHandovers` (every 15 min), `closeStaleReturnedItems` (6 h), `expireStaleItems` (1 h), `matchSweep` (30 min), `matchCleanup` (daily), `matchRematch` (daily), `expiryReminders` (daily), `autoModeration` (hourly), `storageCleanup` (weekly). Each job takes a MySQL advisory lock (`GET_LOCK`), so running several API instances is safe: only one runs a given job at a time. This replaces the Phase 7 note about scheduling the three job functions yourself.
- **Cron instead?** Set `JOBS_ENABLED=false` on the API and run `npm run jobs -- run all` (or one name) from cron. That process has no WebSocket, so notification e-mails go to everyone it notifies, even if they are online on the API (Decision 65).
- `MATCHING_ENABLED=false` stops new match suggestions; existing ones stay visible.
- The first run after a restart happens ~20 s after boot, so a restart never leaves expired items waiting for a full interval.
- Matching uses a bounded queue and concurrency, ranks up to 300 candidates per item by rough place/time distance, batches match writes, and uses `idx_items_match_geo`. Dirty-item and stale-item jobs recover missed or changed matches.
- Match notifications require a high enough score plus strong evidence. Sensitive document matches require the same private document subtype; unknown types do not generate notifications.

## Production notes (Phase 7)
- Run `npm run migrate` (013 adds columns to `handovers`).
- **`ENCRYPTION_KEY` also protects handover codes:** codes are derived from it. Rotating it invalidates outstanding codes (the finder re-issues; the claimant sees "ask the finder to issue a new one").
- Set `WEB_ORIGIN` to the public URL of the site: it is embedded in the QR code.
- The three expiry jobs are now scheduled automatically (Phase 8, see below).

## Production notes (Phase 6)
- The API now serves WebSockets on the same port under `/socket.io`. A reverse proxy must pass the upgrade: in Nginx, `location /socket.io/ { proxy_pass http://127.0.0.1:4000; proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; }`.
- Chat/notification rate limits, the email throttle and the "who is online" check live in process memory: run **one** API instance (or add Redis and the Socket.IO Redis adapter before scaling out).
- Run `npm run migrate` on an existing database (adds `notification_preferences`).
