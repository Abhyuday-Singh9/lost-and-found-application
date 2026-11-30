// Section 16 privacy tests: scan EVERY public response (anonymous AND other logged-in user)
// for forbidden keys and for the secret values we planted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, resetDb, makeUser, auth, createItem, itemPayload } = require('./helpers');

const FORBIDDEN_KEYS = new Set([
  'email', 'phone', 'full_name', 'password_hash', 'user_id', 'exact_lat', 'exact_lng', 'exact_location',
  'location_exact', 'private_notes', 'private_notes_enc', 'expected_answer', 'expected_answer_enc', 'path_private',
  'private_url', 'questions', 'embedding', 'refresh_token', 'token_hash',
]);

function walk(value, visit, keyPath = '') {
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, visit, `${keyPath}[${i}]`));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      visit(k, v, `${keyPath}.${k}`);
      walk(v, visit, `${keyPath}.${k}`);
    }
  }
}

test.before(resetDb);
test.after(() => db.destroy());

test('no public endpoint leaks private keys or planted secrets', async () => {
  const finder = await makeUser({ full_name: 'Leaky McLeakface' });
  const viewer = await makeUser();
  const exact = { lat: 24.817123, lng: 93.936789 };
  const created = [];
  created.push((await createItem(finder, { location: exact })).body.item);
  created.push((await createItem(finder, { type: 'lost', questions: [], location: exact })).body.item);
  created.push((await createItem(finder, { category_id: 5, location: exact })).body.item);

  const secrets = [
    finder.email, 'Leaky', 'PRIVATE-NOTE-XYZ', 'SECRET-A', 'ZQ4721QZ', '24.817123', '93.936789',
    'password', 'argon2', finder.user.id,
  ];
  const urls = [
    '/api/items',
    '/api/items?q=phone',
    '/api/items?lat=24.817&lng=93.936&radius_km=5&sort=nearest',
    '/api/items/map?bbox=93.8,24.7,94.1,24.9',
    '/api/categories',
    ...created.map((i) => `/api/items/${i.id}`),
  ];

  for (const viewerHeaders of [{}, auth(viewer)]) {
    for (const url of urls) {
      const res = await request(app).get(url).set(viewerHeaders);
      assert.equal(res.status, 200, url);
      walk(res.body, (key) => assert.ok(!FORBIDDEN_KEYS.has(key), `${url} leaked key "${key}"`));
      const text = JSON.stringify(res.body);
      for (const s of secrets) assert.ok(!text.includes(s), `${url} leaked value "${s}"`);
    }
  }
  // sanity: the scan is not vacuous
  const list = await request(app).get('/api/items');
  assert.ok(list.body.items.length >= 3);
});

test('public coordinates never equal the exact ones', async () => {
  const u = await makeUser();
  const exact = itemPayload().location;
  for (let i = 0; i < 5; i++) {
    const { body } = await createItem(u, { location: exact });
    assert.notDeepEqual(body.item.location, { lat: exact.lat, lng: exact.lng, radius_m: 300 });
    assert.ok(body.item.location.lat !== exact.lat || body.item.location.lng !== exact.lng);
  }
});

test('auth responses expose only the caller\'s own data', async () => {
  const a = await makeUser();
  const res = await request(app).get('/api/auth/me').set(auth(a));
  assert.equal(res.body.user.email, a.email);
  assert.ok(!('password_hash' in res.body.user));
  const pub = await request(app).get('/api/items');
  assert.ok(!JSON.stringify(pub.body).includes(a.email));
});
