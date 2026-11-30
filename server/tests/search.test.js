const test = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, resetDb, makeUser, auth, createItem, itemPayload } = require('./helpers');
const itemsRepo = require('../src/repositories/itemsRepository');
const { haversineM } = require('../src/utils/fuzz');

const CENTER = { lat: 24.817, lng: 93.9368 }; // Imphal
const at = (dLatKm) => ({ lat: CENTER.lat + dLatKm / 111.32, lng: CENTER.lng });
let user;
const ids = {};

test.before(async () => {
  await resetDb();
  user = await makeUser();
  const mk = async (name, over) => (ids[name] = (await createItem(user, over)).body.item.id);
  await mk('phoneNear', { title: 'Black iPhone near market', brand: 'Apple', color: 'black', location: at(1) });
  await mk('walletMid', { title: 'Brown leather wallet', category_id: 2, brand: 'Fossil', color: 'brown', location: at(8) });
  await mk('keysFar', { title: 'Bunch of house keys', category_id: 3, color: 'silver', location: at(60) });
  await mk('lostBag', { type: 'lost', questions: [], title: 'Lost blue backpack at stadium', category_id: 4, color: 'blue', location: at(3) });
});
test.after(() => db.destroy());

const get = (qs) => request(app).get(`/api/items?${qs}`);
const idsOf = (res) => res.body.items.map((i) => i.id);

test('default listing: newest first, paginated envelope', async () => {
  const res = await get('');
  assert.equal(res.status, 200);
  assert.equal(res.body.total, 4);
  assert.equal(res.body.page, 1);
  assert.equal(res.body.has_more, false);
  const times = res.body.items.map((i) => new Date(i.created_at).getTime());
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
});

test('pagination', async () => {
  const p1 = await get('limit=3&page=1');
  const p2 = await get('limit=3&page=2');
  assert.equal(p1.body.items.length, 3);
  assert.equal(p1.body.has_more, true);
  assert.equal(p2.body.items.length, 1);
  assert.equal(new Set([...idsOf(p1), ...idsOf(p2)]).size, 4);
});

test('radius filter uses fuzzed coords and honours the radius (+/- fuzz)', async () => {
  const r5 = idsOf(await get(`lat=${CENTER.lat}&lng=${CENTER.lng}&radius_km=5`));
  assert.ok(r5.includes(ids.phoneNear) && r5.includes(ids.lostBag));
  assert.ok(!r5.includes(ids.keysFar) && !r5.includes(ids.walletMid));
  const r15 = idsOf(await get(`lat=${CENTER.lat}&lng=${CENTER.lng}&radius_km=15`));
  assert.ok(r15.includes(ids.walletMid) && !r15.includes(ids.keysFar));
  const r100 = idsOf(await get(`lat=${CENTER.lat}&lng=${CENTER.lng}&radius_km=100`));
  assert.ok(r100.includes(ids.keysFar));
});

test('sort=nearest orders by distance and returns distance_km', async () => {
  const res = await get(`lat=${CENTER.lat}&lng=${CENTER.lng}&sort=nearest`);
  const d = res.body.items.map((i) => i.distance_km);
  assert.ok(d.every((x) => typeof x === 'number'));
  assert.deepEqual(d, [...d].sort((a, b) => a - b));
  assert.equal(res.body.items[0].id, ids.phoneNear);
  const check = haversineM(CENTER.lat, CENTER.lng, res.body.items[0].location.lat, res.body.items[0].location.lng) / 1000;
  assert.ok(Math.abs(check - d[0]) < 0.02);
});

test('GPS-denied fallback: nearest without coordinates is a clear 400; newest still works', async () => {
  const bad = await get('sort=nearest');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
  assert.equal((await get('sort=newest')).status, 200);
});

test('full-text search (+ relevance sort) and short-query LIKE fallback', async () => {
  const res = await get('q=wallet&sort=relevance');
  assert.deepEqual(idsOf(res), [ids.walletMid]);
  assert.deepEqual(idsOf(await get('q=backpack')), [ids.lostBag]);
  assert.ok(idsOf(await get('q=ke')).includes(ids.keysFar)); // < 3 chars => LIKE
  assert.equal((await get('q=%25')).body.total, 0); // wildcard is escaped, not a match-all
  assert.equal((await get('sort=relevance')).status, 400);
});

test('filters: type, category, color, brand, dates, status', async () => {
  assert.deepEqual(idsOf(await get('type=lost')), [ids.lostBag]);
  assert.deepEqual(idsOf(await get('category=2')), [ids.walletMid]);
  assert.deepEqual(idsOf(await get('color=BLACK')), [ids.phoneNear]); // case-insensitive
  assert.deepEqual(idsOf(await get('brand=fossil')), [ids.walletMid]);
  assert.equal((await get('date_from=2999-01-01')).body.total, 0);
  assert.equal((await get('date_to=2999-01-01')).body.total, 4);
  assert.equal((await get('status=claim_pending')).body.total, 0);
  await db('items').where({ id: ids.keysFar }).update({ status: 'claim_pending' });
  assert.deepEqual(idsOf(await get('status=claim_pending')), [ids.keysFar]);
  assert.equal((await get('')).body.total, 4); // active + claim_pending are both public
  await db('items').where({ id: ids.keysFar }).update({ status: 'active' });
});

test('invalid params -> 400 with VALIDATION_ERROR, never 500', async () => {
  for (const qs of ['lat=abc&lng=1', 'lat=10', 'radius_km=5', 'lat=1&lng=1&radius_km=9999', 'page=0', 'limit=500', 'type=other', 'lat=95&lng=0']) {
    const res = await get(qs);
    assert.equal(res.status, 400, qs);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR', qs);
  }
  assert.equal((await get('lat=0&lng=0&radius_km=5')).status, 200); // 0,0 is a valid place
});

test('map endpoint: bbox, filters, validation, truncation flag, no private data', async () => {
  const bbox = `${CENTER.lng - 0.3},${CENTER.lat - 0.3},${CENTER.lng + 0.3},${CENTER.lat + 0.3}`;
  const res = await request(app).get(`/api/items/map?bbox=${bbox}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.truncated, false);
  const got = res.body.points.map((p) => p.id);
  assert.ok(got.includes(ids.phoneNear) && got.includes(ids.walletMid) && !got.includes(ids.keysFar));
  assert.deepEqual(Object.keys(res.body.points[0]).sort(), ['category_id', 'event_at', 'id', 'lat', 'lng', 'radius_m', 'title', 'type']);
  const cat = await request(app).get(`/api/items/map?bbox=${bbox}&category=2`);
  assert.deepEqual(cat.body.points.map((p) => p.id), [ids.walletMid]);
  const typed = await request(app).get(`/api/items/map?bbox=${bbox}&type=lost`);
  assert.deepEqual(typed.body.points.map((p) => p.id), [ids.lostBag]);
  for (const b of ['', 'a,b,c,d', '1,2,3', '10,10,5,5', '0,0,500,10']) {
    assert.equal((await request(app).get(`/api/items/map?bbox=${b}`)).status, 400, b);
  }
});

test('works for anonymous AND logged-in callers; invalid token is 401', async () => {
  assert.equal((await get('')).status, 200);
  assert.equal((await request(app).get('/api/items').set(auth(user))).status, 200);
  assert.equal((await request(app).get('/api/items').set('Authorization', 'Bearer junk')).status, 401);
});

test('EXPLAIN: search can use the intended indexes (no N+1: photos/questions fetched in batch)', async () => {
  const keys = (rows) => rows.map((r) => `${r.key || ''}|${r.possible_keys || ''}`).join(' ');
  const geo = await itemsRepo.explainSearch({ statuses: ['active'], lat: CENTER.lat, lng: CENTER.lng, radius_km: 5, page: 1, limit: 20 });
  assert.match(keys(geo), /idx_items_geo/);
  const text = await itemsRepo.explainSearch({ statuses: ['active'], q: 'wallet', page: 1, limit: 20 });
  assert.match(keys(text), /ft_items_text/);
  const browse = await itemsRepo.explainSearch({ statuses: ['active'], type: 'found', category: 2, page: 1, limit: 20 });
  assert.match(keys(browse), /idx_items_browse/);
});
