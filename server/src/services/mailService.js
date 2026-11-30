const fs = require('node:fs');
const path = require('node:path');
const nodemailer = require('nodemailer');
const { env } = require('../config/env');
const logger = require('../utils/logger');

// In tests the outbox lets assertions read verification/reset links.
const outbox = [];
let transport = null;

function getTransport() {
  if (!transport && env.SMTP_HOST) {
    transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

async function send({ to, subject, text }) {
  if (env.NODE_ENV === 'test') {
    outbox.push({ to, subject, text });
    return;
  }
  const t = getTransport();
  if (t) {
    await t.sendMail({ from: env.EMAIL_FROM, to, subject, text });
    return;
  }
  // Dev fallback: write to server/.dev-mail/ (never to the log, links contain secrets).
  const dir = path.resolve(__dirname, '../../.dev-mail');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${Math.random().toString(16).slice(2, 8)}.txt`);
  fs.writeFileSync(file, `To: ${to}\nSubject: ${subject}\n\n${text}\n`);
  logger.info({ file }, 'SMTP not configured: email written to file');
}

const sendVerification = (to, token) =>
  send({
    to,
    subject: 'Verify your email - Lost & Found',
    text: `Welcome! Confirm your email within 24 hours:\n\n${env.WEB_ORIGIN}/verify-email?token=${token}\n`,
  });

const sendPasswordReset = (to, token) =>
  send({
    to,
    subject: 'Reset your password - Lost & Found',
    text: `Reset your password within 1 hour:\n\n${env.WEB_ORIGIN}/reset-password?token=${token}\n\nIf you did not ask for this, ignore this email.\n`,
  });

module.exports = { send, sendVerification, sendPasswordReset, outbox };
