const test = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request } = require('./helpers');

test.after(() => db.destroy());

test('GET /health reports DB connection and MySQL 8', async () => {
  for (const url of ['/health', '/api/health']) {
    const res = await request(app).get(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.dbConnected, true);
    assert.equal(res.body.mysqlOk, true);
  }
});

test('unknown route returns JSON 404', async () => {
  const res = await request(app).get('/api/nope');
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'NOT_FOUND');
});

test('schema has all section-5 tables', async () => {
  const [rows] = await db.raw('SHOW TABLES');
  const names = rows.map((r) => Object.values(r)[0]);
  for (const t of ['users','categories','items','item_images','verification_questions','claims','claim_answers',
    'conversations','messages','handovers','matches','notifications','item_status_history','reports','audit_logs',
    'refresh_tokens','email_tokens']) assert.ok(names.includes(t), `missing table ${t}`);
});
