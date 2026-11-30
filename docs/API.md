# API (all under `/api`)

Errors: `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [{path, message}] } }`

## Auth
| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | /auth/register | - | `{email, password, full_name?, captcha_token?}` -> 201, sends verify email; production requires a valid Turnstile token |
| POST | /auth/verify-email | - | `{token}` |
| POST | /auth/resend-verification | user | |
| POST | /auth/login | - | -> `{accessToken, user}` + httpOnly `refresh_token` cookie |
| POST | /auth/refresh | cookie | rotates; reuse revokes the family |
| POST | /auth/logout | cookie | 204 |
| GET | /auth/me | user | |
| POST | /auth/forgot-password | - | always 202 |
| POST | /auth/reset-password | - | `{token, password}` |

Production requires Turnstile site/secret keys. The registration form and claim form submit a short-lived challenge token; the API verifies it with Cloudflare before creating accounts or claims. Development/test environments can omit the keys.

## Reports and moderation
| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | /reports | user | `{target_type: item\|user\|message, target_id, reason}`; production requires a valid Turnstile token only on signup and claim submission |
| GET | /moderation/reports | moderator/admin | Optional `status`, `limit` (max 100), and `before_id` filters |
| PATCH | /moderation/reports/:id | moderator/admin | `{status: open\|reviewing\|actioned\|dismissed}` |
| POST | /moderation/items/:id/remove | moderator/admin | Removes an item and records an item-status history/audit entry |

## Items
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | /categories | - | |
| GET | /items | optional | `q,type,category,status,color,brand,date_from,date_to,lat,lng,radius_km,sort(newest\|nearest\|relevance),page,limit` -> `{items,page,limit,total,has_more}` |
| GET | /items/map | optional | `bbox=minLng,minLat,maxLng,maxLat` (+`type,category`) -> `{points,truncated}` |
| GET | /items/mine | user | all my items, all statuses |
| POST | /items | verified user | see `validators/items.js`; unknown keys rejected. Sensitive items may include private `doc_subtype` (`passport`, `national_id`, `driving_licence`, `student_id`, `bank_card`) to improve matching; it is never returned publicly |
| GET | /items/:id | optional | public view; owner/admin get the private view |
| POST | /items/:id/images | owner | multipart field `image`, optional `is_public` |
| GET | /items/:id/images/:imageId/private | owner/admin | |
| POST | /items/:id/close | owner | active -> closed |
| GET | /items/:id/timeline | owner / admin / claimant with a live claim | Status timeline (Phase 7). `{item_id, viewer: owner\|claimant, status, steps: [{key,label,at,note,state: done\|current\|upcoming}]}`. The owner sees every transition (with system notes) and the steps still ahead; a claimant sees only the milestones of their own journey, without notes. Anyone else (or a declined/failed claimant) gets 404 |

## Possible matches (Phase 8)
All need a signed-in user. Matches belong to the owner of the **lost** report: everyone else (strangers, the finder, admins for now, and found items) gets **404**. Responses are `Cache-Control: private, no-store`. Matches are created by the server (after a report or photo is added, and by the `matchSweep` job); there is no endpoint to create one.

| Method | Path | Notes |
|---|---|---|
| GET | /items/:id/matches | Matches for one of my lost reports, strongest first (max 30). `{item_id, matches: [Match]}` |
| GET | /matches/mine | Matches across my open lost reports. `{matches: [Match + lost_item:{id,title}], new_count}` |
| POST | /matches/:id/viewed | `suggested` -> viewed. Never reopens a dismissed match |
| POST | /matches/:id/dismiss | Hides it for good: re-scoring never brings it back or notifies again |

`Match` = `{id, confidence: high\|medium\|low, reasons: [category, nearby, time, description, color, brand, photo], distance_km, is_new, created_at, found_item: <public item>, my_claim: {id, status}\|null}`. A pair must pass opposite-type, category, ownership, open/expiry, public-location and event-time filters. Non-sensitive pairs also need minimum public-text similarity. Suggestions can be stored at a lower score than the notification threshold; notifications require strong independent evidence (strong wording/photo, or matching brand and colour). Sensitive document matches require matching private subtypes to notify; unknown subtypes may appear as low-confidence suggestions but do not notify. Item synonyms, Unicode text, normalized colours and brands also contribute to matching. Numeric scores and evidence strengths remain private.
`found_item` is exactly what `GET /items/:id` returns to the public. **Never included:** the numeric score and per-signal weights, the finder's id, exact coordinates, private photos, verification questions. Only matches whose found item is still public (`active` / `claim_pending`, not past expiry) are listed. `distance_km` is measured between the two *blurred* locations.

Notification type `match.new` (generic text, `data: {item_id: <lost item>, match_id}`); one unread notification per lost item at a time. Item expiry sends `item.expired` (`data: {item_id}`).

## Claims (Phase 5)
All claim endpoints need a verified, signed-in user. Non-parties always get **404** (never 403) so claim ids cannot be probed.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | /items/:id/claim-form | any user except the finder | questions + choices only, plus `attempts {used,max,cooldown_hours,can_submit,blocked_code,retry_at}`. 403 own item, 400 lost item, 409 item no longer open |
| POST | /items/:id/claims | claimant | `{answers:[{question_id,answer}], lost_item_id?, captcha_token?}` - every question exactly once. Production requires a valid Turnstile token. Returns the **claimant view** (`status` = `under_review` or `auto_failed`; no score, no per-answer result) |
| GET | /items/:id/claims | finder (or admin) | summaries by alias; first-stage failures are not listed |
| GET | /claims/mine | claimant | |
| GET | /claims/:id | claimant / finder / admin | claimant view or finder view (answers, auto results, your own expected answers) |
| POST | /claims/:id/review | finder | `{marks:[{question_id, mark: correct\|wrong\|unsure}]}` while `under_review`/`chat_open` |
| POST | /claims/:id/open-chat | finder | `under_review -> chat_open`, creates the conversation + a system message |
| POST | /claims/:id/approve | finder | only from `chat_open`; item -> `verified`; other open claims -> `rejected` |
| POST | /claims/:id/reject | finder | `{reason}` one of `answers_incorrect, cannot_describe_item, suspicious_behavior, item_already_returned, other` |
| POST | /claims/:id/cancel | claimant | withdraw; item returns to `active` if nothing else is pending |

Claim error codes: `OWN_ITEM, NOT_CLAIMABLE, ITEM_NOT_OPEN, NO_QUESTIONS, CLAIM_ALREADY_ACTIVE (409), CLAIM_REJECTED / ACCOUNT_RESTRICTED (403), COOLDOWN / MAX_ATTEMPTS / DAILY_LIMIT / ITEM_BUSY / ITEM_PROTECTED / TOO_MANY_FAILED (429), ANSWERS_MISMATCH, INVALID_CHOICE, INVALID_LOST_ITEM, UNKNOWN_QUESTION (400), CLAIM_NOT_REVIEWABLE, ILLEGAL_TRANSITION, ITEM_NOT_PENDING (409), WRONG_ROLE (403)`.

Stage 1 also checks how much evidence a correct answer set provides: multiple-choice answers contribute less evidence than typed answers, and weak question sets are rejected when the found report is created. Plain colour answers are not accepted as verification questions. New accounts are rate-limited per item; repeated failures across items or repeated finder decisions of `suspicious_behavior` can temporarily restrict further claims. Answer sets already rejected by a finder are auto-failed if another account replays them. Encrypted answers for failed or otherwise finished claims are purged after 90 days; the claim record remains.

## Handover (Phase 7)
All under `/claims/:id/handover`. Only the two parties of the claim can use them: everyone else (and admins, for now) gets **404**, exactly as for a missing claim. Responses are `Cache-Control: private, no-store`.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | /claims/:id/handover | finder, claimant | `{role, claim_status, can_schedule, handover}`; `handover` is `null` until arranged. `handover`: `{status: scheduled\|locked\|expired\|completed\|inactive, method, meet_at, meet_location_text, meet_lat, meet_lng, code_expires_at, issued_at, max_attempts, attempts_left, reissues_left, completed_at, claimant_confirmed, finder_confirmed, rated, my_rating?}`. The place fields are `null` once the handover is `inactive` (claim cancelled/expired). `my_rating` is only sent to the claimant. **Never contains the code, its hash or its nonce** |
| POST | /claims/:id/handover | finder | Arrange it (claim must be `approved`). `{method: meet_public_place\|police_station\|custody_point, meet_at (ISO), meet_location_text (3-255), meet_lat?, meet_lng?}` (pin both-or-neither, unknown keys rejected). `meet_at` must fall inside the code window (now .. +24 h). Claim -> `handover_pending`, item -> `handover_pending`, code issued. 201 |
| GET | /claims/:id/handover/code | **claimant only** | `{code, expires_at, qr_svg}`. Finder gets 403 `WRONG_ROLE`. 409 `HANDOVER_NOT_ACTIVE`, 410 `CODE_EXPIRED`, 423 `HANDOVER_LOCKED`. The QR encodes `<WEB_ORIGIN>/claims/<id>#code=<code>` (the code is in the URL fragment, which is never sent to a server) |
| POST | /claims/:id/handover/verify | finder | `{code}` (`123456`, `123 456` or `123-456`). Success: claim -> `completed`, item -> `returned`, trust updated, chat closed. Failure: 400 `WRONG_CODE` with `details: {attempts_left, locked}`; 410 `CODE_EXPIRED`; 423 `HANDOVER_LOCKED`; 409 `HANDOVER_ALREADY_COMPLETED` / `HANDOVER_NOT_ACTIVE` |
| POST | /claims/:id/handover/reissue | finder | New code + 5 fresh attempts; optional partial `{method, meet_at, meet_location_text, meet_lat, meet_lng}` merged into the current arrangement (a new place text drops the old pin). The old code dies at once. Max 3 per handover: 429 `REISSUE_LIMIT` |
| POST | /claims/:id/handover/confirm | finder, claimant | After completion: `{rating?: 1-5}`. The claimant's confirmation may carry a rating of the finder (once; the finder gets 403 `RATING_NOT_ALLOWED` if they send one). When both parties confirmed, the item becomes `closed`. Idempotent. 409 `HANDOVER_NOT_COMPLETED`, 409 `ALREADY_RATED` |

Rules: **5 wrong codes lock the handover; the 6th attempt is refused (423) even with the correct code**, until the finder re-issues. An expired code is refused before it is compared and does not use an attempt. Meeting-place text is cleaned like chat: markup stripped, phone numbers / emails / links masked.

Other errors: `HANDOVER_NOT_ALLOWED` (claim not approved / item not ready), `HANDOVER_EXISTS` (already arranged: use re-issue), `MEET_AT_OUT_OF_RANGE`, `HANDOVER_DETAILS_REQUIRED`, `HANDOVER_DETAILS_INVALID` (400).

The claim and item events also reach open screens as `claim:updated {claim_id, status}` (see Realtime). System lines appear in the chat for: arranged, new code, locked, completed, expired.

## Chat (Phase 6)
Only the two parties of a claim can use these; anyone else (and admins, for now) gets **404**, the same as for a missing claim. A conversation exists once the finder has opened the chat.

| Method | Path | Notes |
|---|---|---|
| GET | /claims/:id/messages | `?limit` (default 50, max 100) = newest page, oldest first. `?before_id=N` = older page. `?after_id=N` = everything newer (use after a reconnect). Returns `{role, conversation_status, messages, has_more_before}`; `conversation_status` is `null` before the chat is opened |
| POST | /claims/:id/messages | `{body}` (max 1000 chars after cleaning). Returns `{message, warnings, masked}`; `warnings` lists `phone`, `email`, `url` when contact details were found (and, by default, replaced by `[phone hidden]` etc.) |
| POST | /claims/:id/messages/read | `{up_to_id?}` marks the other party's text messages read. Returns `{marked}` |

A message is `{id, type: text\|system, sender_role: finder\|claimant\|null, sender_alias, body, created_at, read_at}`. System lines (`type: system`) have no sender. No user ids or emails ever appear.

Chat error codes: `CHAT_NOT_OPEN, CHAT_CLOSED, CHAT_EXPIRED (409), EMPTY_MESSAGE, MESSAGE_TOO_LONG (400), RATE_LIMITED (429, 20 messages/min/user)`.

## Notifications (Phase 6)
| Method | Path | Notes |
|---|---|---|
| GET | /notifications | `?limit` (default 20, max 50), `?unread=true`, `?before_id=N` (older), `?after_id=N` (newer, oldest first; use after a reconnect). Returns `{notifications, unread_count}` |
| POST | /notifications/:id/read | someone else's id answers 404 |
| POST | /notifications/read-all | |
| GET / PUT | /notifications/preferences | `{in_app, email, quiet_start, quiet_end, timezone}`; quiet hours are `HH:MM` in an IANA time zone, need both bounds + a zone, and apply to **email only** |

A notification is `{id, type, title, body, data: {claim_id, item_id}, read, created_at}`. Types: `claim.new`, `claim.chat_opened`, `claim.approved`, `claim.rejected`, `claim.cancelled`, `claim.expired`, `chat.message`, and (Phase 7) `handover.scheduled`, `handover.reissued`, `handover.locked`, `handover.completed`, `handover.expired`. Texts are generic (no names, aliases, item details or message text).

## Realtime (Socket.IO, same origin, path `/socket.io`)
Connect with `io({ auth: { token: <access JWT> } })`. Failures arrive as `connect_error` with message `UNAUTHORIZED`, `TOKEN_INVALID` or `ACCOUNT_RESTRICTED`. The server disconnects a socket when its access token expires (it first emits `auth:expired`); refresh the token and reconnect.

Client -> server (each takes a payload and an ack callback; ack is `{ok:true,...}` or `{ok:false, error:{code,message}}`):
| Event | Payload | Ack |
|---|---|---|
| `claim:join` | `{claim_id}` | `{role, conversation_status, last_message_id}`; strangers get `NOT_FOUND` and never join |
| `claim:leave` | `{claim_id}` | |
| `message:send` | `{claim_id, body, client_id?}` | `{message, warnings, masked, client_id}` |
| `message:read` | `{claim_id, up_to_id?}` | `{marked}` |
| `typing` | `{claim_id}` | (ignored unless joined; max 15 per 10 s) |

Server -> client:
| Event | Room | Payload |
|---|---|---|
| `notification:new` | user | `{notification, unread_count}` |
| `notification:read` | user | `{unread_count}` (another tab marked things read) |
| `claim:updated` | user | `{claim_id, status}`: reload the claim |
| `message:new` | claim | `{claim_id, message}` (includes system lines, and echoes to the sender) |
| `message:read` | claim | `{claim_id, reader_role, up_to_id}` |
| `typing` | claim | `{claim_id, role}` |

After a reconnect, call `GET /claims/:id/messages?after_id=<last id>` and `GET /notifications?after_id=<last id>`: events missed while offline are not replayed.


## Phase 8 completion endpoints
| Method & path | Who | Notes |
|---|---|---|
| `PATCH /items/:id` | owner, verified e-mail | Partial update; strict body: `title, public_description, private_notes, color, brand, event_at, location, address_hint, holding_type`. `409 ITEM_NOT_EDITABLE` unless the item is `active`; `400 REVEALS_ANSWER`, `400 SENSITIVE_FIELD`. |
| `DELETE /items/:id` | owner | Withdraws an `active` report (status `closed`). Returns the item. |
| `GET /items/:id/owner-view` | owner / admin | Full owner DTO. 404 for everyone else. |
| `GET /me`, `/me/items`, `/me/claims`, `/me/notifications` | signed in | Aliases of `/auth/me`, `/items/mine`, `/claims/mine`, `/notifications`. |
| `DELETE /me` | signed in | Requires `{password}`; anonymizes the account, revokes refresh tokens, removes active listings and their photos, cancels open claims, and keeps pseudonymous transaction/audit references. |
