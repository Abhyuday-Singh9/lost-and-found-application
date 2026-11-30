const request = require('supertest');
const sharp = require('sharp');
const app = require('../src/app');
const { db } = require('../src/db/knex');
const { outbox } = require('../src/services/mailService');

const TABLES = [
  'audit_logs', 'reports', 'item_status_history', 'notification_preferences', 'notifications', 'matches', 'handovers', 'messages',
  'conversations', 'claim_answers', 'claims', 'verification_questions', 'item_images', 'items',
  'email_tokens', 'refresh_tokens', 'users',
];

async function resetDb() {
  await db.transaction(async (trx) => {
    await trx.raw('SET FOREIGN_KEY_CHECKS = 0');
    for (const t of TABLES) await trx.raw('TRUNCATE TABLE ??', [t]);
    await trx.raw('SET FOREIGN_KEY_CHECKS = 1');
  });
  outbox.length = 0;
}

const PASSWORD = 'StrongPass123!';
let counter = 0;
const uniqueEmail = (p = 'user') => `${p}-${Date.now()}-${++counter}@example.com`;

function tokenFromMail(to) {
  const mail = [...outbox].reverse().find((m) => m.to === to);
  if (!mail) throw new Error(`No mail sent to ${to}`);
  return /token=([a-f0-9]{64})/.exec(mail.text)[1];
}

/** Registers, verifies via the real email flow, logs in. Returns { email, token, user, agent }. */
async function makeUser({ verify = true, full_name = 'Real Name' } = {}) {
  const email = uniqueEmail();
  const reg = await request(app).post('/api/auth/register').send({ email, password: PASSWORD, full_name });
  if (reg.status !== 201) throw new Error(`register failed ${JSON.stringify(reg.body)}`);
  if (verify) {
    const v = await request(app).post('/api/auth/verify-email').send({ token: tokenFromMail(email) });
    if (v.status !== 200) throw new Error(`verify failed ${JSON.stringify(v.body)}`);
  }
  const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  return { email, token: login.body.accessToken, user: login.body.user, cookies: login.headers['set-cookie'] };
}

const auth = (u) => ({ Authorization: `Bearer ${u.token}` });

const FOUND_QUESTIONS = [
  { question: 'What is the lock-screen wallpaper?', answer_type: 'free_text', expected_answer: 'blue mountains SECRET-A' },
  { question: 'Which side is the charging port on?', answer_type: 'choice', expected_answer: 'left side', choices: ['left side', 'right side', 'top edge'] },
  { question: 'Last 4 digits of the IMEI?', answer_type: 'exact', expected_answer: 'ZQ4721QZ' },
];

function itemPayload(over = {}) {
  return {
    type: 'found',
    title: 'Black phone found near market',
    public_description: 'A black smartphone found on a bench near the market.',
    private_notes: 'PRIVATE-NOTE-XYZ cracked camera lens',
    category_id: 1,
    color: 'black',
    brand: 'Apple',
    event_at: new Date(Date.now() - 3600 * 1000).toISOString(),
    location: { lat: 24.817123, lng: 93.936789 },
    address_hint: 'Near Paona Bazar, Imphal',
    questions: FOUND_QUESTIONS,
    ...over,
  };
}

const createItem = (u, over) => request(app).post('/api/items').set(auth(u)).send(itemPayload(over));

async function jpegWithExif() {
  return sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#cc3322' } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Copyright: 'SECRET-EXIF-OWNER', Make: 'LeakCam' } } })
    .toBuffer();
}

module.exports = { app, db, request, resetDb, makeUser, auth, itemPayload, createItem, tokenFromMail, jpegWithExif, PASSWORD, FOUND_QUESTIONS, outbox };
