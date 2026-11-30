// Phase 8 completion: item edit/withdraw/owner-view, /me aliases, and the extra jobs of guide 12.3
// (expiry reminders, storage cleanup, auto-moderation, daily rematch). Needs MySQL (npm test).
process.env.MATCHING_ENABLED = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { app, db, request, resetDb, makeUser, auth, createItem, jpegWithExif } = require('./helpers');
const { get } = require('./chatHelpers');
const C = require('../src/config/constants');
const matching = require('../src/services/matchingService');
const maint = require('../src/services/itemMaintenanceService');
const { dirs } = require('../src/services/imageService');

const H = 3600 * 1000;
const DAY = 24 * H;
const patch = (u, id, body) => request(app).patch(`/api/items/${id}`).set(auth(u)).send(body);
const status = async (id) => (await db('items').where({ id }).first('status')).status;
const lostPayload = (over = {}) => ({
  type: 'lost', title: 'Blue umbrella lost', public_description: 'Large blue umbrella with a wooden handle.', category_id: 10,
  event_at: new Date(Date.now() - 2 * H).toISOString(), location: { lat: 24.8171, lng: 93.9368 }, questions: [], ...over,
});
const upload = async (u, id, isPublic = true) =>
  request(app).post(`/api/items/${id}/images`).set(auth(u)).field('is_public', String(isPublic)).attach('image', await jpegWithExif(), { filename: 'p.jpg', contentType: 'image/jpeg' });

test.before(resetDb);
test.after(async () => { await matching.idle(); await db.destroy(); });

// ------------------------------------------------------------------------------------------ edit / withdraw / owner-view

test('PATCH /items/:id: owner edits descriptive fields; location is re-blurred; nothing private leaks; others are refused', async () => {
  await resetDb();
  const owner = await makeUser();
  const other = await makeUser();
  const item = (await createItem(owner, lostPayload())).body.item;
  const before = await db('items').where({ id: item.id }).first('public_lat', 'public_lng', 'exact_lat');

  const ok = await patch(owner, item.id, { title: 'Navy umbrella lost', color: 'navy', private_notes: 'PRIV-EDIT-1 initials AB on handle' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.item.title, 'Navy umbrella lost');
  const same = await db('items').where({ id: item.id }).first('public_lat', 'public_lng');
  assert.equal(Number(same.public_lat), Number(before.public_lat), 'unchanged location is NOT re-randomised');

  const moved = await patch(owner, item.id, { location: { lat: 24.9, lng: 94.0 } });
  assert.equal(moved.status, 200);
  const row = await db('items').where({ id: item.id }).first('public_lat', 'public_lng', 'exact_lat', 'exact_lng');
  assert.equal(Number(row.exact_lat), 24.9);
  assert.notEqual(Number(row.public_lat), 24.9, 'public coordinates are blurred');

  const pub = await request(app).get(`/api/items/${item.id}`);
  assert.ok(!JSON.stringify(pub.body).includes('PRIV-EDIT-1'));
  assert.ok(!('exact_lat' in pub.body.item));

  assert.equal((await patch(other, item.id, { title: 'Hijacked title' })).status, 403);
  assert.equal((await request(app).patch(`/api/items/${item.id}`).send({ title: 'Anon title' })).status, 401);
  for (const bad of [{}, { status: 'closed' }, { user_id: other.user.id }, { type: 'found' }, { category_id: 2 }, { questions: [] }, { title: 'x' }, { event_at: new Date(Date.now() + 5 * DAY).toISOString() }, { location: { lat: 99, lng: 0 } }]) {
    assert.equal((await patch(owner, item.id, bad)).status, 400, JSON.stringify(bad));
  }
  const audit = await db('audit_logs').where({ action: 'item.updated', entity_id: item.id });
  assert.ok(audit.length >= 2);
  assert.ok(!JSON.stringify(audit).includes('Navy'), 'audit keeps field names, not values');
});

test('PATCH: not editable once a claim is in progress; found text may not reveal a verification answer; sensitive public text is locked', async () => {
  await resetDb();
  const finder = await makeUser();
  const found = (await createItem(finder)).body.item;
  const leak = await patch(finder, found.id, { public_description: 'Black phone, the IMEI ends ZQ4721QZ and it was on a bench.' });
  assert.equal(leak.status, 400);
  assert.equal(leak.body.error.code, 'REVEALS_ANSWER');
  assert.equal((await patch(finder, found.id, { holding_type: 'at_police' })).status, 200);

  await db('items').where({ id: found.id }).update({ status: 'claim_pending' });
  const busy = await patch(finder, found.id, { title: 'A different title' });
  assert.equal(busy.status, 409);
  assert.equal(busy.body.error.code, 'ITEM_NOT_EDITABLE');

  const doc = (await createItem(finder, { category_id: 5, title: 'Passport found', public_description: 'A passport found at the bus stop.' })).body.item;
  if (doc.is_sensitive) {
    assert.equal((await patch(finder, doc.id, { title: 'Passport of John' })).status, 400);
    assert.equal((await patch(finder, doc.id, { address_hint: 'Near the bus stop' })).status, 200);
  }
  const lost = (await createItem(finder, lostPayload())).body.item;
  assert.equal((await patch(finder, lost.id, { holding_type: 'at_police' })).status, 400, 'holding_type is for found items only');
});

test('PATCH triggers matching: editing a lost report so it fits a found item creates the match', async () => {
  await resetDb();
  const owner = await makeUser();
  const finder = await makeUser();
  const lost = (await createItem(owner, lostPayload({ category_id: 1, title: 'Red bicycle bell lost', public_description: 'A small bell for a bicycle, silver.', color: 'silver', brand: undefined }))).body.item;
  await createItem(finder); // black Apple phone, same category, same place
  await matching.idle();
  assert.equal((await get(owner, `/api/items/${lost.id}/matches`)).body.matches.length, 0);
  const r = await patch(owner, lost.id, { title: 'Black phone lost near market', public_description: 'Black Apple smartphone with a cracked corner, lost near the market.', color: 'black', brand: 'Apple' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await matching.idle();
  assert.equal((await get(owner, `/api/items/${lost.id}/matches`)).body.matches.length, 1);
});

test('DELETE /items/:id withdraws an open report; not others; not while a claim is in progress', async () => {
  await resetDb();
  const owner = await makeUser();
  const other = await makeUser();
  const a = (await createItem(owner, lostPayload())).body.item;
  assert.equal((await request(app).delete(`/api/items/${a.id}`).set(auth(other))).status, 403);
  const del = await request(app).delete(`/api/items/${a.id}`).set(auth(owner));
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(await status(a.id), 'closed');
  assert.equal((await request(app).get(`/api/items/${a.id}`)).status, 404, 'no longer public');
  const hist = await db('item_status_history').where({ item_id: a.id }).orderBy('id');
  assert.equal(hist[hist.length - 1].note, 'Withdrawn by owner');
  const b = (await createItem(owner, lostPayload())).body.item;
  await db('items').where({ id: b.id }).update({ status: 'verified' });
  assert.equal((await request(app).delete(`/api/items/${b.id}`).set(auth(owner))).status, 409);
});

test('GET /items/:id/owner-view: owner only (404 for everyone else) and /me aliases', async () => {
  await resetDb();
  const owner = await makeUser();
  const other = await makeUser();
  const item = (await createItem(owner)).body.item;
  const ov = await get(owner, `/api/items/${item.id}/owner-view`);
  assert.equal(ov.status, 200);
  assert.ok(ov.body.item.private_notes, 'owner sees the private notes');
  assert.equal((await get(other, `/api/items/${item.id}/owner-view`)).status, 404);
  assert.equal((await request(app).get(`/api/items/${item.id}/owner-view`)).status, 401);

  const me = await get(owner, '/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.id, owner.user.id);
  assert.equal((await get(owner, '/api/me/items')).body.items.length, 1);
  assert.equal((await get(other, '/api/me/items')).body.items.length, 0);
  assert.equal((await get(owner, '/api/me/claims')).status, 200);
  assert.equal((await get(owner, '/api/me/notifications')).status, 200);
  assert.equal((await request(app).get('/api/me')).status, 401);
});

// ------------------------------------------------------------------------------------------ extra jobs

test('sendExpiryReminders: one generic reminder per open report inside the 3-day window', async () => {
  await resetDb();
  const owner = await makeUser();
  const soon = (await createItem(owner, lostPayload())).body.item;
  const later = (await createItem(owner, lostPayload())).body.item;
  const claimed = (await createItem(owner, lostPayload())).body.item;
  await db('items').where({ id: soon.id }).update({ expires_at: new Date(Date.now() + 2 * DAY) });
  await db('items').where({ id: claimed.id }).update({ expires_at: new Date(Date.now() + 1 * DAY), status: 'claim_pending' });
  await db('items').where({ id: later.id }).update({ expires_at: new Date(Date.now() + 10 * DAY) });

  assert.equal(await maint.sendExpiryReminders(), 1);
  assert.equal(await maint.sendExpiryReminders(), 0, 'only once per report');
  const notes = (await get(owner, '/api/notifications')).body.notifications.filter((n) => n.type === 'item.expiring');
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0].data, { item_id: soon.id });
  assert.ok(!JSON.stringify(notes).includes('umbrella'), 'generic wording');
});

test('cleanupStorage: removes unreferenced old upload files and old notifications, keeps everything in use', async () => {
  await resetDb();
  const owner = await makeUser();
  const item = (await createItem(owner)).body.item;
  assert.equal((await upload(owner, item.id, true)).status, 201);
  const img = await db('item_images').where({ item_id: item.id }).first();

  await fs.mkdir(dirs.public, { recursive: true });
  await fs.mkdir(dirs.private, { recursive: true });
  const oldOrphan = path.join(dirs.public, 'orphan-old.webp');
  const newOrphan = path.join(dirs.private, 'orphan-new.webp');
  await fs.writeFile(oldOrphan, 'x');
  await fs.writeFile(newOrphan, 'x');
  const old = new Date(Date.now() - 3 * DAY);
  await fs.utimes(oldOrphan, old, old);

  const nid = (type, createdAt, readAt) => db('notifications').insert({ user_id: owner.user.id, type, title: 't', body: 'b', created_at: createdAt, read_at: readAt });
  await nid('old.read', new Date(Date.now() - 40 * DAY), new Date());
  await nid('old.unread', new Date(Date.now() - 40 * DAY), null);
  await nid('ancient.unread', new Date(Date.now() - 200 * DAY), null);
  await nid('fresh.read', new Date(), new Date());

  const r = await maint.cleanupStorage();
  assert.deepEqual(r, { files: 1, notifications: 2 });
  await assert.rejects(fs.stat(oldOrphan));
  await fs.stat(newOrphan); // too young: could be an upload in flight
  await fs.stat(path.join(dirs.public, img.path_public));
  await fs.stat(path.join(dirs.private, img.path_private));
  const left = (await db('notifications').where({ user_id: owner.user.id })).map((n) => n.type).sort();
  assert.ok(left.includes('old.unread') && left.includes('fresh.read') && !left.includes('old.read') && !left.includes('ancient.unread'));
  await fs.unlink(newOrphan);
});

test('autoModerate: flags banned words, contact details and duplicate images once; clean reports are left alone', async () => {
  await resetDb();
  const a = await makeUser();
  const b = await makeUser();
  const clean = (await createItem(a, lostPayload())).body.item;
  const spam = (await createItem(a, lostPayload({ title: 'Cheap viagra and casino offers', public_description: 'Lost something, please call me on 9876543210 now.' }))).body.item;
  const first = (await createItem(a)).body.item;
  const copy = (await createItem(b)).body.item;
  assert.equal((await upload(a, first.id, true)).status, 201);
  assert.equal((await upload(b, copy.id, true)).status, 201);

  const r1 = await maint.autoModerate();
  assert.equal(r1.scanned, 4);
  const flags = await db('audit_logs').where({ action: 'item.flagged' });
  const by = Object.fromEntries(flags.map((f) => [f.entity_id, (typeof f.meta_json === 'string' ? JSON.parse(f.meta_json) : f.meta_json).reasons]));
  assert.ok(!by[clean.id], 'clean report not flagged');
  assert.ok(by[spam.id].includes('banned_keyword') && by[spam.id].includes('contact_details_in_public_text'));
  assert.ok(by[first.id].includes('duplicate_image_other_user') && by[copy.id].includes('duplicate_image_other_user'));
  assert.ok(!JSON.stringify(flags).includes('9876543210'), 'the text itself is never copied into the audit row');
  assert.equal((await maint.autoModerate()).flagged, 0, 'each report is flagged once');
  assert.deepEqual(['umbrella', 'x'].map((t) => maint.textReasons({ title: t, public_description: 'A fine description here.' }).length), [0, 0]);
});

test('rematchQuiet: an open pair with no match activity is picked up by the daily job; idempotent', async () => {
  await resetDb();
  const owner = await makeUser();
  const finder = await makeUser();
  const lost = (await createItem(owner, lostPayload({ category_id: 1, title: 'Black phone lost near market', public_description: 'Black Apple smartphone with a cracked corner, lost near the market.', color: 'black', brand: 'Apple' }))).body.item;
  const found = (await createItem(finder)).body.item;
  await matching.idle();
  await db('matches').del(); // simulate a missed run
  await db('items').whereIn('id', [lost.id, found.id]).update({
    match_checked_at: new Date(Date.now() - (C.MATCH_REMATCH_QUIET_HOURS + 1) * 3600 * 1000),
  });
  assert.equal((await matching.rematchQuiet()).items >= 2, true);
  assert.equal((await db('matches').where({ lost_item_id: lost.id, found_item_id: found.id })).length, 1);
  const again = await matching.rematchQuiet();
  assert.equal(again.items, 0, 'items that now have recent match activity are skipped');
});
