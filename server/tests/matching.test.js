// Phase 8 acceptance: a found item and a lost report that fit together find each other (in either order), the lost
// item's owner is told once with generic wording, nothing private leaks through the suggestions, dismissed matches stay
// dismissed, and the sweep/cleanup jobs repair and tidy up. Needs MySQL (npm test).
process.env.MATCHING_ENABLED = 'true'; // must be set before the app loads: matching is off by default in the test environment

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { app, db, request, resetDb, makeUser, auth, createItem, jpegWithExif } = require('./helpers');
const { get, post, correctAnswers } = require('./chatHelpers');
const { env } = require('../src/config/env');
const C = require('../src/config/constants');
const matching = require('../src/services/matchingService');
const definitions = require('../src/jobs/definitions');

const H = 3600 * 1000;
const DAY = 24 * H;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const BASE = { lat: 24.817123, lng: 93.936789 }; // the same spot the default found item uses

const lostPayload = (over = {}) => ({
  type: 'lost',
  title: 'Black phone lost near market',
  public_description: 'Black Apple smartphone with a cracked corner, lost near the market.',
  category_id: 1,
  color: 'black',
  brand: 'Apple',
  event_at: ago(3 * H),
  location: BASE,
  questions: [],
  ...over,
});
const foundPayload = (over = {}) => ({ event_at: ago(1 * H), ...over }); // itemPayload() defaults: black Apple phone near the market

const idle = () => matching.idle();
const inbox = async (u) => (await get(u, '/api/notifications')).body.notifications;
const matchTypes = async (u) => (await inbox(u)).filter((n) => n.type === 'match.new');
const matchesOf = async (u, lostId) => (await get(u, `/api/items/${lostId}/matches`)).body.matches;
const storedScore = async (lostId, foundId) => Number((await db('matches').where({ lost_item_id: lostId, found_item_id: foundId }).first('score')).score);

async function post2(owner, finder, { lost, found } = {}) {
  const l = await createItem(owner, lostPayload(lost));
  assert.equal(l.status, 201, JSON.stringify(l.body));
  const f = await createItem(finder, foundPayload(found));
  assert.equal(f.status, 201, JSON.stringify(f.body));
  await idle();
  return { lost: l.body.item, found: f.body.item };
}

test.beforeEach(async () => { await idle(); await resetDb(); });
test.after(async () => { await idle(); await db.destroy(); });

// ------------------------------------------------------------------------------------------ finding each other

test('a new found item matches a lost report; the owner sees it and is told, in generic words', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost, found } = await post2(owner, finder);

  const res = await get(owner, `/api/items/${lost.id}/matches`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.headers['cache-control'], 'private, no-store');
  assert.equal(res.body.matches.length, 1);
  const m = res.body.matches[0];
  assert.equal(m.found_item.id, found.id);
  assert.ok(['high', 'medium'].includes(m.confidence), m.confidence);
  assert.ok(m.reasons.includes('category') && m.reasons.includes('nearby'));
  assert.equal(m.is_new, true);
  assert.equal(m.my_claim, null);
  assert.ok(m.found_item.question_count >= 3, 'the suggestion links to the normal public item');

  const notes = await matchTypes(owner);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, 'Possible match for your lost item');
  assert.deepEqual(notes[0].data, { item_id: lost.id, match_id: m.id });
  const text = JSON.stringify(notes);
  for (const s of [found.title, found.public_description, finder.user.alias, 'Apple']) assert.ok(!text.includes(s), `notification leaked ${s}`);
  assert.equal((await matchTypes(finder)).length, 0, 'the finder is not told who might own the item');
});

test('the other order works too: a lost report finds a found item that was already there', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const f = await createItem(finder, foundPayload());
  assert.equal(f.status, 201);
  await idle();
  const l = await createItem(owner, lostPayload());
  assert.equal(l.status, 201);
  await idle();
  const matches = await matchesOf(owner, l.body.item.id);
  assert.deepEqual(matches.map((m) => m.found_item.id), [f.body.item.id]);
  assert.equal((await matchTypes(owner)).length, 1);
});

test('nothing matches that should not: own items, other categories, far away, found before lost, unrelated wording', async () => {
  const owner = await makeUser();
  const other = await makeUser();
  const lostRes = await createItem(owner, lostPayload());
  const lost = lostRes.body.item;

  const noMatch = [
    [owner, foundPayload()], // my own found item
    [other, foundPayload({ category_id: 4 })], // wrong category
    [other, foundPayload({ location: { lat: BASE.lat + 0.2, lng: BASE.lng } })], // ~22 km away
    [other, foundPayload({ event_at: ago(8 * H) })], // found five hours BEFORE it was lost
    [other, foundPayload({ title: 'Silver bicycle key', public_description: 'Three keys on a ring in the grass.' })], // no shared wording
  ];
  for (const [u, over] of noMatch) {
    const r = await createItem(u, over);
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  await idle();
  assert.deepEqual(await matchesOf(owner, lost.id), []);
  assert.equal(await db('matches').count({ n: '*' }).first().then((r) => Number(r.n)), 0);
  assert.equal((await matchTypes(owner)).length, 0);
});

test('running again changes nothing: no duplicate rows, no second notification', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost, found } = await post2(owner, finder);
  const before = await db('matches').count({ n: '*' }).first().then((r) => Number(r.n));
  const r1 = await matching.runForItem(found.id);
  const r2 = await matching.runForItem(lost.id);
  assert.equal(r1.created + r2.created, 0);
  assert.equal(r1.notified + r2.notified, 0);
  assert.equal(await db('matches').count({ n: '*' }).first().then((r) => Number(r.n)), before);
  assert.equal((await matchTypes(owner)).length, 1);
});

test('while one suggestion is unread, further ones join the list without more pings; after reading, a new one pings again', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost } = await post2(owner, finder);
  await createItem(finder, foundPayload({ title: 'Black phone seen near market', public_description: 'Black Apple smartphone left on a wall near the market.' }));
  await idle();
  assert.equal((await matchesOf(owner, lost.id)).length, 2);
  assert.equal((await matchTypes(owner)).length, 1, 'one unread ping per lost item');

  await post(owner, '/api/notifications/read-all');
  await createItem(finder, foundPayload({ title: 'Black phone on the market road', public_description: 'Black Apple smartphone found on the market road.' }));
  await idle();
  assert.equal((await matchesOf(owner, lost.id)).length, 3);
  assert.equal((await matchTypes(owner)).length, 2);
});

// ------------------------------------------------------------------------------------------ owner-only access

test('only the owner of the lost report can see its matches; found items and strangers get 404, anonymous 401', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const stranger = await makeUser();
  const { lost, found } = await post2(owner, finder);

  assert.equal((await get(stranger, `/api/items/${lost.id}/matches`)).status, 404);
  assert.equal((await get(finder, `/api/items/${found.id}/matches`)).status, 404, 'a found item has no matches in this direction');
  assert.equal((await get(owner, `/api/items/${found.id}/matches`)).status, 404);
  assert.equal((await get(owner, '/api/items/00000000-0000-4000-8000-000000000000/matches')).status, 404);
  assert.equal((await request(app).get(`/api/items/${lost.id}/matches`)).status, 401);
  assert.equal((await request(app).get('/api/matches/mine')).status, 401);
  assert.equal((await get(stranger, '/api/matches/mine')).body.matches.length, 0);
});

test('nothing private reaches the owner through a suggestion', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost } = await post2(owner, finder);
  const res = await get(owner, `/api/items/${lost.id}/matches`);
  const text = JSON.stringify(res.body);
  for (const s of ['24.817123', '93.936789', 'PRIVATE-NOTE-XYZ', 'ZQ4721QZ', 'SECRET-A', finder.email, finder.user.id, finder.user.full_name || 'Real Name', 'exact_location', 'private_notes', 'expected_answer', 'user_id', 'embedding']) {
    assert.ok(!text.includes(s), `leaked ${s}`);
  }
  assert.ok(!('score' in res.body.matches[0]) && !JSON.stringify(res.body).includes('"components"'), 'no numeric score or weights');
  // exact coordinates of the lost report are the owner's own; the found item only ever appears with its blurred area
  assert.ok(res.body.matches[0].found_item.location.radius_m >= 1);
});

test('/matches/mine lists matches across my open lost reports with the report title', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost } = await post2(owner, finder);
  const mine = await get(owner, '/api/matches/mine');
  assert.equal(mine.status, 200);
  assert.equal(mine.body.new_count, 1);
  assert.deepEqual(mine.body.matches[0].lost_item, { id: lost.id, title: lost.title });
  // a closed lost report no longer collects matches in the overview
  await post(owner, `/api/items/${lost.id}/close`);
  assert.equal((await get(owner, '/api/matches/mine')).body.matches.length, 0);
});

// ------------------------------------------------------------------------------------------ dismiss / viewed

test('dismissing hides a match for good: re-scoring neither brings it back nor pings again', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const stranger = await makeUser();
  const { lost, found } = await post2(owner, finder);
  const [m] = await matchesOf(owner, lost.id);

  assert.equal((await post(stranger, `/api/matches/${m.id}/dismiss`)).status, 404, 'not yours');
  assert.equal((await post(owner, '/api/matches/999999/dismiss')).status, 404);
  assert.equal((await post(owner, `/api/matches/${m.id}/dismiss`)).status, 200);
  assert.deepEqual(await matchesOf(owner, lost.id), []);

  await post(owner, '/api/notifications/read-all');
  await db('matches').where({ id: m.id }).update({ score: C.MATCH_STORE_MIN }); // make the next run look like "rose above the threshold"
  const r = await matching.runForItem(found.id);
  assert.equal(r.notified, 0);
  assert.deepEqual(await matchesOf(owner, lost.id), []);
  assert.equal((await db('matches').where({ id: m.id }).first('status')).status, 'dismissed');
  assert.equal((await post(owner, `/api/matches/${m.id}/viewed`)).status, 200);
  assert.equal((await db('matches').where({ id: m.id }).first('status')).status, 'dismissed', 'viewing never reopens a dismissed match');
});

test('opening a match marks it viewed (no longer new)', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost } = await post2(owner, finder);
  const [m] = await matchesOf(owner, lost.id);
  assert.equal((await post(owner, `/api/matches/${m.id}/viewed`)).status, 200);
  assert.equal((await matchesOf(owner, lost.id))[0].is_new, false);
});

// ------------------------------------------------------------------------------------------ lifecycle

test('a found item that is no longer public disappears from the list', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost, found } = await post2(owner, finder);
  assert.equal((await matchesOf(owner, lost.id)).length, 1);
  assert.equal((await post(finder, `/api/items/${found.id}/close`)).status, 200);
  assert.deepEqual(await matchesOf(owner, lost.id), []);
});

test('claiming a suggested item shows my claim on the match', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost, found } = await post2(owner, finder);
  const claim = await post(owner, `/api/items/${found.id}/claims`, { answers: await correctAnswers(finder, found.id), lost_item_id: lost.id });
  assert.equal(claim.status, 201, JSON.stringify(claim.body));
  const [m] = await matchesOf(owner, lost.id);
  assert.equal(m.found_item.status, 'claim_pending');
  assert.deepEqual(m.my_claim, { id: claim.body.claim.id, status: 'under_review' });
});

test('an expired found item is not suggested even before the expiry job has run', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost, found } = await post2(owner, finder);
  await db('items').where({ id: found.id }).update({ expires_at: new Date(Date.now() - H) });
  assert.deepEqual(await matchesOf(owner, lost.id), []);
});

// ------------------------------------------------------------------------------------------ photos and documents

const gradient = (direction) => {
  const raw = Buffer.alloc(64 * 64 * 3);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) raw.fill(direction > 0 ? x * 4 : 252 - x * 4, (y * 64 + x) * 3, (y * 64 + x) * 3 + 3);
  return sharp(raw, { raw: { width: 64, height: 64, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
};
const upload = async (u, itemId, buf, isPublic) =>
  request(app).post(`/api/items/${itemId}/images`).set(auth(u)).field('is_public', String(isPublic)).attach('image', buf, { filename: 'p.jpg', contentType: 'image/jpeg' });

test('photos: a public photo that agrees raises the score; a private photo of the found item is never used', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost, found } = await post2(owner, finder);
  const s0 = await storedScore(lost.id, found.id);

  assert.equal((await upload(owner, lost.id, await gradient(1), false)).status, 201); // the owner's own photo
  await idle();
  assert.equal(await storedScore(lost.id, found.id), s0, 'one-sided photos change nothing');

  assert.equal((await upload(finder, found.id, await gradient(1), false)).status, 201); // PRIVATE photo of the found item
  await idle();
  await matching.runForItem(found.id);
  assert.equal(await storedScore(lost.id, found.id), s0, 'a private photo never takes part');
  assert.ok(!(await matchesOf(owner, lost.id))[0].reasons.includes('photo'));

  assert.equal((await upload(finder, found.id, await gradient(1), true)).status, 201); // PUBLIC photo that agrees
  await idle();
  const s1 = await storedScore(lost.id, found.id);
  assert.ok(s1 > s0, `${s1} should exceed ${s0}`);
  assert.ok((await matchesOf(owner, lost.id))[0].reasons.includes('photo'));
});

test('photos: a found item whose public photo clearly differs scores below an otherwise identical one that agrees', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const same = { title: 'Black phone on the market road', public_description: 'Black Apple smartphone found on the market road.' };
  const l = await createItem(owner, lostPayload());
  const fAgree = await createItem(finder, foundPayload(same));
  const fDiffer = await createItem(finder, foundPayload(same));
  await idle();
  await upload(owner, l.body.item.id, await gradient(1), false);
  await upload(finder, fAgree.body.item.id, await gradient(1), true);
  await upload(finder, fDiffer.body.item.id, await gradient(-1), true);
  await idle();
  const a = await storedScore(l.body.item.id, fAgree.body.item.id);
  const d = await storedScore(l.body.item.id, fDiffer.body.item.id);
  assert.ok(a > d, `${a} vs ${d}`);
});

test('identity documents: matching document types are strong evidence, never above "medium"', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const l = await createItem(owner, lostPayload({ category_id: 5, doc_subtype: 'national_id', title: 'Aadhaar card lost', public_description: 'Lost my identity card near the market.', color: undefined, brand: undefined }));
  const f = await createItem(finder, foundPayload({ category_id: 5, doc_subtype: 'national_id', title: 'Identity card found', public_description: 'An identity card found near the market.' }));
  assert.equal(l.status, 201, JSON.stringify(l.body));
  assert.equal(f.status, 201, JSON.stringify(f.body));
  await idle();
  const [m] = await matchesOf(owner, l.body.item.id);
  assert.ok(m, 'a document found right where it was lost reaches its owner');
  assert.equal(m.confidence, 'medium');
  assert.ok(!m.reasons.includes('description') && !m.reasons.includes('color') && !m.reasons.includes('brand') && !m.reasons.includes('photo'));
  assert.equal(m.found_item.title, C.SENSITIVE_TITLE, 'the found document is shown with its generic public text');
  assert.equal(await storedScore(l.body.item.id, f.body.item.id), C.MATCH_SENSITIVE_CAP);
});

test('document matches without a shared subtype are listed but not notified; conflicting subtypes are excluded', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const lost = await createItem(owner, lostPayload({ category_id: 5, doc_subtype: 'passport', title: 'Passport lost', public_description: 'A document lost near the market.' }));
  const foundUnknown = await createItem(finder, foundPayload({ category_id: 5, title: 'Passport found', public_description: 'A document found near the market.' }));
  assert.equal(lost.status, 201, JSON.stringify(lost.body));
  assert.equal(foundUnknown.status, 201, JSON.stringify(foundUnknown.body));
  await idle();
  assert.equal((await matchesOf(owner, lost.body.item.id)).length, 1);
  assert.equal((await matchTypes(owner)).length, 0, 'unknown document types do not generate a notification');

  const foundMismatch = await createItem(finder, foundPayload({ category_id: 5, doc_subtype: 'driving_licence' }));
  assert.equal(foundMismatch.status, 201, JSON.stringify(foundMismatch.body));
  await idle();
  assert.equal((await matchesOf(owner, lost.body.item.id)).length, 1, 'a known conflicting subtype is not a match');
});

// ------------------------------------------------------------------------------------------ switch + jobs

test('MATCHING_ENABLED=false stops new suggestions (the sweep job too), but existing ones stay readable', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost } = await post2(owner, finder);
  env.MATCHING_ENABLED = false;
  try {
    await createItem(finder, foundPayload({ title: 'Black phone on the market road', public_description: 'Black Apple smartphone found on the market road.' }));
    await idle();
    assert.equal((await matchesOf(owner, lost.id)).length, 1, 'no new suggestion was made');
    const sweep = definitions.find((j) => j.name === 'matchSweep');
    assert.equal(await sweep.run(new Date()), 0);
    assert.equal((await matchesOf(owner, lost.id)).length, 1);
  } finally {
    env.MATCHING_ENABLED = true;
  }
});

test('matchSweep repairs missed matches: it re-creates them and tells the owner once', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost, found } = await post2(owner, finder);
  await db('matches').del(); // as if the background run had been lost in a crash
  await db('items').whereIn('id', [lost.id, found.id]).update({ match_checked_at: null });
  await post(owner, '/api/notifications/read-all');
  const r = await matching.sweepRecent();
  assert.ok(r.items >= 2 && r.created >= 1);
  assert.equal(r.notified, 1);
  assert.equal((await matchesOf(owner, lost.id)).length, 1);
  assert.equal((await matchTypes(owner)).length, 2, 'the original (now read) one and the repaired one');
  const again = await matching.sweepRecent();
  assert.deepEqual([again.created, again.notified, again.retried], [0, 0, 0], 'a second sweep finds nothing to do');
});

test('the sweep only processes dirty open items; checked items are left for the rematch job', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost, found } = await post2(owner, finder);
  await db('matches').del();
  await db('items').whereIn('id', [found.id, lost.id]).update({ match_checked_at: new Date(Date.now() - (C.MATCH_REMATCH_QUIET_HOURS + 1) * H) });
  assert.deepEqual(await matching.sweepRecent(), { items: 0, created: 0, notified: 0, retried: 0 });
});

test('matchCleanup removes matches of long-ended items and keeps the rest', async () => {
  const owner = await makeUser();
  const finder = await makeUser();
  const { lost, found } = await post2(owner, finder);
  const found2 = (await createItem(finder, foundPayload({ title: 'Black phone on the market road', public_description: 'Black Apple smartphone found on the market road.' }))).body.item;
  await idle();
  assert.equal(await db('matches').count({ n: '*' }).first().then((r) => Number(r.n)), 2);

  const old = new Date(Date.now() - (C.MATCH_RETENTION_DAYS + 1) * DAY);
  await db('matches').update({ updated_at: old });
  assert.equal(await matching.cleanup(), 0, 'old, but both items are still open: kept');

  await db('items').where({ id: found.id }).update({ status: 'closed' });
  assert.equal(await matching.cleanup(), 1);
  assert.deepEqual((await db('matches').pluck('found_item_id')), [found2.id]);

  await db('matches').update({ updated_at: new Date() });
  await db('items').where({ id: lost.id }).update({ status: 'closed' });
  assert.equal(await matching.cleanup(), 0, 'ended, but recently touched: kept until the retention period passes');
});
