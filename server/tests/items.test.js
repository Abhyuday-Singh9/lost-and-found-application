const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { app, db, request, resetDb, makeUser, auth, createItem, itemPayload, jpegWithExif } = require('./helpers');
const { haversineM } = require('../src/utils/fuzz');
const { env } = require('../src/config/env');
const { dirs } = require('../src/services/imageService');

test.before(resetDb);
test.after(() => db.destroy());

test('create found item: fuzzed location, server-set expiry, status history, encrypted at rest', async () => {
  const u = await makeUser();
  const res = await createItem(u);
  assert.equal(res.status, 201);
  const item = res.body.item;
  assert.equal(item.status, 'active');
  assert.equal(item.owner_view, true);
  assert.equal(item.private_notes, 'PRIVATE-NOTE-XYZ cracked camera lens');
  assert.equal(item.exact_location.lat, 24.817123);

  const d = haversineM(24.817123, 93.936789, item.location.lat, item.location.lng);
  assert.ok(d <= 301, `public point ${d} m away`);
  assert.ok(d > 0, 'public point must differ from exact');

  const days = (new Date(item.expires_at) - Date.now()) / 86400000;
  assert.ok(days > 59 && days < 61);

  const hist = await db('item_status_history').where({ item_id: item.id });
  assert.equal(hist.length, 1);
  assert.equal(hist[0].to_status, 'active');

  const raw = await db('items').where({ id: item.id }).first();
  assert.ok(!raw.private_notes_enc.toString('utf8').includes('PRIVATE-NOTE'));
  const q = await db('verification_questions').where({ item_id: item.id });
  assert.equal(q.length, 3);
  for (const row of q) assert.ok(!String(row.expected_answer_enc.toString('utf8')).includes('ZQ4721QZ'));
});

test('public location is stable (generated once, not re-randomised per request)', async () => {
  const u = await makeUser();
  const { body } = await createItem(u);
  const a = await request(app).get(`/api/items/${body.item.id}`);
  const b = await request(app).get(`/api/items/${body.item.id}`);
  assert.deepEqual(a.body.item.location, b.body.item.location);
  assert.deepEqual(a.body.item.location, body.item.location);
});

test('validation: found needs 3-5 questions, lost cannot have them, unknown keys rejected', async () => {
  const u = await makeUser();
  assert.equal((await createItem(u, { questions: [] })).status, 400);
  assert.equal((await createItem(u, { questions: itemPayload().questions.slice(0, 2) })).status, 400);
  assert.equal((await createItem(u, { type: 'lost' })).status, 400);
  assert.equal((await createItem(u, { is_sensitive: false })).status, 400);
  assert.equal((await createItem(u, { status: 'returned' })).status, 400);
  assert.equal((await createItem(u, { user_id: 'x' })).status, 400);
  assert.equal((await createItem(u, { location: { lat: 95, lng: 10 } })).status, 400);
  assert.equal((await createItem(u, { event_at: new Date(Date.now() + 5 * 86400000).toISOString() })).status, 400);
  const badChoice = itemPayload().questions.slice();
  badChoice[1] = { ...badChoice[1], expected_answer: 'green' };
  assert.equal((await createItem(u, { questions: badChoice })).status, 400);
  const lost = await createItem(u, { type: 'lost', questions: [] });
  assert.equal(lost.status, 201);
  const days = (new Date(lost.body.item.expires_at) - Date.now()) / 86400000;
  assert.ok(days > 89 && days < 91);
});

test('sensitive category is forced server-side: generic public text, no photos', async () => {
  const u = await makeUser();
  const res = await createItem(u, { category_id: 5, title: 'Aadhaar card of Ravi Kumar', public_description: 'Aadhaar number 1234 5678 9012 found' });
  assert.equal(res.status, 201);
  const anon = await request(app).get(`/api/items/${res.body.item.id}`);
  assert.equal(anon.body.item.is_sensitive, true);
  assert.equal(anon.body.item.title, 'Identity document');
  assert.ok(!JSON.stringify(anon.body).includes('Ravi'));
  assert.ok(!JSON.stringify(anon.body).includes('1234'));
  assert.match(res.body.item.private_notes, /Ravi Kumar/); // owner can still read the original

  const img = await request(app).post(`/api/items/${res.body.item.id}/images`).set(auth(u))
    .field('is_public', 'true').attach('image', await jpegWithExif(), { filename: 'a.jpg', contentType: 'image/jpeg' });
  assert.equal(img.status, 201);
  assert.equal(img.body.image.is_public, false);
});

test('draft/removed/expired items are hidden from non-owners', async () => {
  const owner = await makeUser();
  const other = await makeUser();
  const { body } = await createItem(owner);
  await db('items').where({ id: body.item.id }).update({ status: 'removed' });
  assert.equal((await request(app).get(`/api/items/${body.item.id}`)).status, 404);
  assert.equal((await request(app).get(`/api/items/${body.item.id}`).set(auth(other))).status, 404);
  assert.equal((await request(app).get(`/api/items/${body.item.id}`).set(auth(owner))).status, 200);
  assert.equal((await request(app).get('/api/items/not-a-uuid')).status, 400);
});

test('owner vs stranger: stranger never gets the owner view', async () => {
  const owner = await makeUser();
  const stranger = await makeUser();
  const { body } = await createItem(owner);
  const res = await request(app).get(`/api/items/${body.item.id}`).set(auth(stranger));
  assert.equal(res.body.item.owner_view, undefined);
  assert.equal(res.body.item.private_notes, undefined);
  assert.equal(res.body.item.questions, undefined);
  assert.equal(res.body.item.question_count, 3);
});

test('image upload: EXIF stripped, resized, WebP, private served only to owner', async () => {
  const owner = await makeUser();
  const stranger = await makeUser();
  const { body } = await createItem(owner);
  const id = body.item.id;
  const input = await jpegWithExif();
  assert.ok((await sharp(input).metadata()).exif, 'fixture must contain EXIF');

  const up = await request(app).post(`/api/items/${id}/images`).set(auth(owner))
    .attach('image', input, { filename: 'p.jpg', contentType: 'image/jpeg' });
  assert.equal(up.status, 201);
  const row = await db('item_images').where({ id: up.body.image.id }).first();
  assert.match(row.phash, /^[0-9a-f]{16}$/);
  for (const dir of ['private', 'public']) {
    const file = path.join(dirs[dir], row[dir === 'private' ? 'path_private' : 'path_public']);
    const meta = await sharp(fs.readFileSync(file)).metadata();
    assert.equal(meta.format, 'webp');
    assert.ok(!meta.exif, `${dir} copy still has EXIF`);
    assert.ok(meta.width <= 1280 && meta.height <= 1280);
  }
  const detail = await request(app).get(`/api/items/${id}`);
  assert.equal(detail.body.item.photos.length, 1);
  const pub = await request(app).get(detail.body.item.photos[0].url);
  assert.equal(pub.status, 200);
  assert.equal(pub.headers['x-content-type-options'], 'nosniff');

  const priv = `/api/items/${id}/images/${up.body.image.id}/private`;
  assert.equal((await request(app).get(priv)).status, 401);
  assert.equal((await request(app).get(priv).set(auth(stranger))).status, 403);
  assert.equal((await request(app).get(priv).set(auth(owner))).status, 200);
  assert.equal((await request(app).get(`/api/uploads/private/${row.path_private}`)).status, 404);
});

test('image upload: non-owner 403, fake image 400, too many 400, too big 413', async () => {
  const owner = await makeUser();
  const other = await makeUser();
  const { body } = await createItem(owner);
  const id = body.item.id;
  const good = await jpegWithExif();
  assert.equal((await request(app).post(`/api/items/${id}/images`).set(auth(other))
    .attach('image', good, { filename: 'a.jpg', contentType: 'image/jpeg' })).status, 403);
  const fake = await request(app).post(`/api/items/${id}/images`).set(auth(owner))
    .attach('image', Buffer.from('<?php echo 1; ?>'), { filename: 'a.jpg', contentType: 'image/jpeg' });
  assert.equal(fake.status, 400);
  const wrongType = await request(app).post(`/api/items/${id}/images`).set(auth(owner))
    .attach('image', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' });
  assert.equal(wrongType.status, 400);
  const big = Buffer.concat([good, Buffer.alloc(5.5 * 1024 * 1024)]);
  assert.equal((await request(app).post(`/api/items/${id}/images`).set(auth(owner))
    .attach('image', big, { filename: 'a.jpg', contentType: 'image/jpeg' })).status, 413);
  for (let i = 0; i < 5; i++) {
    assert.equal((await request(app).post(`/api/items/${id}/images`).set(auth(owner))
      .attach('image', good, { filename: 'a.jpg', contentType: 'image/jpeg' })).status, 201);
  }
  assert.equal((await request(app).post(`/api/items/${id}/images`).set(auth(owner))
    .attach('image', good, { filename: 'a.jpg', contentType: 'image/jpeg' })).status, 400);
});

test('close: owner only, goes through the state machine, illegal repeat -> 409', async () => {
  const owner = await makeUser();
  const other = await makeUser();
  const { body } = await createItem(owner);
  assert.equal((await request(app).post(`/api/items/${body.item.id}/close`).set(auth(other))).status, 403);
  const ok = await request(app).post(`/api/items/${body.item.id}/close`).set(auth(owner));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.item.status, 'closed');
  assert.equal((await request(app).post(`/api/items/${body.item.id}/close`).set(auth(owner))).status, 409);
  const hist = await db('item_status_history').where({ item_id: body.item.id }).orderBy('id');
  assert.deepEqual(hist.map((h) => h.to_status), ['active', 'closed']);
});

test('removal requires a moderator', async () => {
  const { transitionItem } = require('../src/services/itemStatus');
  const owner = await makeUser();
  const { body } = await createItem(owner);
  await assert.rejects(() => db.transaction((t) => transitionItem(t, body.item.id, 'removed', { id: owner.user.id, role: 'user' })), { status: 403 });
  await db.transaction((t) => transitionItem(t, body.item.id, 'removed', { id: owner.user.id, role: 'moderator' }));
  assert.equal((await db('items').where({ id: body.item.id }).first()).status, 'removed');
});

test('GET /items/mine lists only my items, all statuses', async () => {
  const a = await makeUser();
  const b = await makeUser();
  const x = await createItem(a);
  await createItem(b);
  await request(app).post(`/api/items/${x.body.item.id}/close`).set(auth(a));
  const res = await request(app).get('/api/items/mine').set(auth(a));
  assert.equal(res.body.items.length, 1);
  assert.equal(res.body.items[0].status, 'closed');
  assert.equal((await request(app).get('/api/items/mine')).status, 401);
  assert.ok(env.UPLOAD_ROOT);
});

test('question quality: yes/no, self-answering, duplicates, <3 choices and answers leaked in public text are rejected', async () => {
  const u = await makeUser();
  const q = (over) => itemPayload().questions.map((x, i) => (i === 0 ? { ...x, ...over } : x));
  const bad = [
    q({ question: 'Is the wallpaper blue?' }),
    q({ question: 'Wallpaper?' }),
    q({ expected_answer: 'yes' }),
    q({ question: 'The blue mountains wallpaper is what?', expected_answer: 'blue mountains' }),
    itemPayload().questions.map((x, i) => (i === 2 ? { ...itemPayload().questions[0] } : x)), // duplicate question
    itemPayload().questions.map((x, i) => (i === 1 ? { ...x, choices: ['blue', 'black'] } : x)), // only 2 choices
    [
      { question: 'Which pocket held the key?', answer_type: 'choice', expected_answer: 'outer pocket', choices: ['outer pocket', 'inner pocket', 'side pocket'] },
      { question: 'What tag was attached to it?', answer_type: 'choice', expected_answer: 'red tag', choices: ['red tag', 'blue tag', 'green tag'] },
      { question: 'What was kept inside?', answer_type: 'choice', expected_answer: 'old receipt', choices: ['old receipt', 'bus ticket', 'shopping list'] },
    ],
  ];
  for (const questions of bad) {
    const res = await createItem(u, { questions });
    assert.equal(res.status, 400, JSON.stringify(questions[0]));
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  }
  const leaked = await createItem(u, { public_description: 'A black phone with a ZQ4721QZ engraved on the back, found near the market.' });
  assert.equal(leaked.status, 400);
  assert.match(JSON.stringify(leaked.body), /reveals this answer/);
  assert.equal((await createItem(u)).status, 201); // the normal payload is still fine
});
