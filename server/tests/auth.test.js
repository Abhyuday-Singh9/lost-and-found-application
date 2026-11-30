const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { app, db, request, resetDb, makeUser, auth, createItem, tokenFromMail, PASSWORD } = require('./helpers');
const { env } = require('../src/config/env');

test.before(resetDb);
test.after(() => db.destroy());

const cookieOf = (res) => res.headers['set-cookie'].find((c) => c.startsWith('refresh_token='));
const cookieValue = (c) => c.split(';')[0];

test('register validates input and returns 400 (not 500)', async () => {
  const res = await request(app).post('/api/auth/register').send({ email: 'bad', password: '123' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
});

test('register: alias only, no hash leaked, duplicate email -> 409', async () => {
  const email = `dup-${Date.now()}@example.com`;
  const res = await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
  assert.equal(res.status, 201);
  assert.match(res.body.user.alias, /^Finder-[A-Z2-9]{4}$/);
  assert.ok(!JSON.stringify(res.body).includes('password'));
  assert.equal(res.body.user.email_verified, false);
  const again = await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
  assert.equal(again.status, 409);
});

test('email verification flow; unverified users cannot post', async () => {
  const u = await makeUser({ verify: false });
  const blocked = await createItem(u);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error.code, 'EMAIL_NOT_VERIFIED');

  const ok = await request(app).post('/api/auth/verify-email').send({ token: tokenFromMail(u.email) });
  assert.equal(ok.status, 200);
  const replay = await request(app).post('/api/auth/verify-email').send({ token: tokenFromMail(u.email) });
  assert.equal(replay.status, 400); // single use
  const me = await request(app).get('/api/auth/me').set(auth(u));
  assert.equal(me.body.user.email_verified, true);
});

test('login: wrong password and unknown email give the same 401', async () => {
  const u = await makeUser();
  const a = await request(app).post('/api/auth/login').send({ email: u.email, password: 'wrong-password' });
  const b = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password' });
  assert.equal(a.status, 401);
  assert.deepEqual(a.body, b.body);
});

test('protected routes: no token / bad token / expired token -> 401', async () => {
  assert.equal((await request(app).get('/api/auth/me')).status, 401);
  assert.equal((await request(app).get('/api/auth/me').set('Authorization', 'Bearer junk')).status, 401);
  const u = await makeUser();
  const expired = jwt.sign({ sub: u.user.id }, env.JWT_SECRET, { expiresIn: -10 });
  assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`)).status, 401);
  const cookieOnly = await request(app).get('/api/auth/me').set('Cookie', [`accessToken=${u.token}`]);
  assert.equal(cookieOnly.status, 401); // access tokens are never read from cookies
});

test('refresh rotates; reusing an old token revokes the whole family', async () => {
  const u = await makeUser();
  const c1 = cookieValue(u.cookies.find((c) => c.startsWith('refresh_token=')));
  const r1 = await request(app).post('/api/auth/refresh').set('Cookie', [c1]);
  assert.equal(r1.status, 200);
  const c2 = cookieValue(cookieOf(r1));
  assert.notEqual(c1, c2);

  const reuse = await request(app).post('/api/auth/refresh').set('Cookie', [c1]);
  assert.equal(reuse.status, 401);
  assert.equal(reuse.body.error.code, 'REFRESH_REUSED');
  const afterReuse = await request(app).post('/api/auth/refresh').set('Cookie', [c2]);
  assert.equal(afterReuse.status, 401); // family killed, even the newest token
});

test('logout revokes the session and clears the cookie', async () => {
  const u = await makeUser();
  const c = cookieValue(u.cookies.find((x) => x.startsWith('refresh_token=')));
  assert.equal((await request(app).post('/api/auth/logout').set('Cookie', [c])).status, 204);
  assert.equal((await request(app).post('/api/auth/refresh').set('Cookie', [c])).status, 401);
});

test('banned user is blocked immediately even with a valid access token', async () => {
  const u = await makeUser();
  assert.equal((await request(app).get('/api/auth/me').set(auth(u))).status, 200);
  await db('users').where({ id: u.user.id }).update({ status: 'banned' });
  const res = await request(app).get('/api/auth/me').set(auth(u));
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'ACCOUNT_RESTRICTED');
  const login = await request(app).post('/api/auth/login').send({ email: u.email, password: PASSWORD });
  assert.equal(login.status, 403);
});

test('password reset: generic response, single use, old sessions revoked', async () => {
  const u = await makeUser();
  const c = cookieValue(u.cookies.find((x) => x.startsWith('refresh_token=')));
  const unknown = await request(app).post('/api/auth/forgot-password').send({ email: 'ghost@example.com' });
  const known = await request(app).post('/api/auth/forgot-password').send({ email: u.email });
  assert.equal(unknown.status, 202);
  assert.deepEqual(unknown.body, known.body);

  const token = tokenFromMail(u.email);
  const reset = await request(app).post('/api/auth/reset-password').send({ token, password: 'BrandNewPass456!' });
  assert.equal(reset.status, 200);
  assert.equal((await request(app).post('/api/auth/reset-password').send({ token, password: 'AnotherPass789!' })).status, 400);
  assert.equal((await request(app).post('/api/auth/refresh').set('Cookie', [c])).status, 401);
  assert.equal((await request(app).post('/api/auth/login').send({ email: u.email, password: PASSWORD })).status, 401);
  assert.equal((await request(app).post('/api/auth/login').send({ email: u.email, password: 'BrandNewPass456!' })).status, 200);
});

test('account deletion requires password confirmation, anonymizes the user and withdraws active items', async () => {
  const u = await makeUser();
  const item = await createItem(u);
  assert.equal(item.status, 201);

  const wrongPassword = await request(app)
    .delete('/api/me')
    .set(auth(u))
    .send({ password: 'wrong-password' });
  assert.equal(wrongPassword.status, 401);
  assert.equal((await db('users').where({ id: u.user.id }).first('status')).status, 'active');

  const deleted = await request(app).delete('/api/me').set(auth(u)).send({ password: PASSWORD });
  assert.equal(deleted.status, 204);
  const user = await db('users').where({ id: u.user.id }).first('email', 'alias', 'full_name', 'status');
  assert.equal(user.status, 'deleted');
  assert.equal(user.full_name, null);
  assert.ok(user.email.startsWith('deleted+'));
  assert.ok(user.email.endsWith('@example.invalid'));
  assert.match(user.alias, /^Deleted-/);
  assert.equal((await db('items').where({ id: item.body.item.id }).first('status')).status, 'removed');
  assert.equal((await request(app).get('/api/auth/me').set(auth(u))).status, 401);
  const refreshCookie = u.cookies.find((cookie) => cookie.startsWith('refresh_token=')).split(';')[0];
  assert.equal((await request(app).post('/api/auth/refresh').set('Cookie', [refreshCookie])).status, 401);
  assert.equal((await db('audit_logs').where({ actor_id: u.user.id, action: 'account.deleted' }).count('* as n').first()).n, 1);
});

test('role guard: admin-only helper rejects normal users', async () => {
  const { requireRole } = require('../src/middleware/auth');
  let code;
  requireRole('admin')({ user: { role: 'user' } }, null, (e) => (code = e && e.status));
  assert.equal(code, 403);
  requireRole('admin')({ user: { role: 'admin' } }, null, (e) => (code = e === undefined ? 'ok' : e.status));
  assert.equal(code, 'ok');
});
