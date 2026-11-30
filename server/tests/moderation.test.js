const test = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, resetDb, makeUser, auth, createItem } = require('./helpers');

test.before(resetDb);
test.after(() => db.destroy());

test('reports are validated and moderation actions require a moderator role', async () => {
  const owner = await makeUser();
  const reporter = await makeUser();
  const moderator = await makeUser();
  await db('users').where({ id: moderator.user.id }).update({ role: 'moderator' });
  const item = await createItem(owner);
  assert.equal(item.status, 201);

  const created = await request(app)
    .post('/api/reports')
    .set(auth(reporter))
    .send({ target_type: 'item', target_id: item.body.item.id, reason: 'This listing is misleading.' });
  assert.equal(created.status, 201);
  assert.equal(created.body.report.status, 'open');

  assert.equal((await request(app).get('/api/moderation/reports').set(auth(reporter))).status, 403);
  const list = await request(app).get('/api/moderation/reports').set(auth(moderator));
  assert.equal(list.status, 200);
  assert.equal(list.body.reports.length, 1);

  const changed = await request(app)
    .patch(`/api/moderation/reports/${created.body.report.id}`)
    .set(auth(moderator))
    .send({ status: 'actioned' });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.report.status, 'actioned');

  const removed = await request(app)
    .post(`/api/moderation/items/${item.body.item.id}/remove`)
    .set(auth(moderator));
  assert.equal(removed.status, 200);
  assert.equal(removed.body.item.status, 'removed');
  assert.equal((await db('item_status_history').where({ item_id: item.body.item.id, to_status: 'removed' }).count('* as n').first()).n, 1);
});
