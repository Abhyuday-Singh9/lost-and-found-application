const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');

test('unknown routes use the standard JSON error shape', async () => {
  const res = await request(app).get('/api/not-a-route');
  assert.equal(res.status, 404);
  assert.equal(typeof res.body.error.code, 'string');
  assert.equal(typeof res.body.error.message, 'string');
});

test('malformed JSON returns a sanitized 4xx error', async () => {
  const res = await request(app)
    .post('/api/not-a-route')
    .set('Content-Type', 'application/json')
    .send('{invalid');

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'INVALID_JSON');
  assert.equal(typeof res.body.error.message, 'string');
  assert.doesNotMatch(JSON.stringify(res.body), /stack|sql|node_modules|\\.js:\\d+/i);
});

test('security headers are set and disallowed origins are not reflected', async () => {
  const res = await request(app).get('/api/not-a-route').set('Origin', 'https://not-allowed.example');
  assert.ok(res.headers['content-security-policy']);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-powered-by'], undefined);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});
