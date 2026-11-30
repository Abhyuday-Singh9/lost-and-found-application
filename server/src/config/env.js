const dotenv = require('dotenv');
const path = require('node:path');
const { z } = require('zod');

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

// Deterministic, non-secret defaults ONLY for the automated test run.
if (process.env.NODE_ENV === 'test') {
  process.env.JWT_SECRET ||= 'test-jwt-secret-0123456789abcdef0123456789abcdef';
  process.env.ENCRYPTION_KEY ||= '0123456789abcdef'.repeat(4);
  process.env.RATE_LIMIT_ENABLED ||= 'false';
  process.env.JOBS_ENABLED ||= 'false'; // tests call the job functions directly; no background timers
  process.env.MATCHING_ENABLED ||= 'false'; // matching tests switch it on themselves; older tests must not see extra notifications
}

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  TRUST_PROXY: z.coerce.number().int().default(0),

  DB_HOST: z.string().default('localhost'),
  DB_PORT: z.coerce.number().int().default(3306),
  DB_NAME: z.string().default('lostfound'),
  DB_NAME_TEST: z.string().optional(),
  DB_USER: z.string().default('lostfound_user'),
  DB_PASSWORD: z.string().default(''),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be exactly 64 hex characters'),

  EMAIL_FROM: z.string().default('Lost & Found <noreply@example.com>'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),

  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),

  UPLOAD_DIR: z.string().optional(),
  RATE_LIMIT_ENABLED: bool.default('true'),
  JOBS_ENABLED: bool.default('true'), // false = this process runs no scheduled jobs (use `npm run jobs` from cron instead)
  MATCHING_ENABLED: bool.default('true'), // false = no new match suggestions (after a new item/photo and in the sweep); existing ones stay visible
  LOG_LEVEL: z.string().default('info'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('\nInvalid environment configuration (check your .env, see .env.example):');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

const raw = parsed.data;
if (raw.NODE_ENV === 'production' && (!raw.TURNSTILE_SITE_KEY || !raw.TURNSTILE_SECRET_KEY)) {
  console.error('\nInvalid environment configuration: TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are required in production.');
  process.exit(1);
}
const env = {
  ...raw,
  DB_NAME_EFFECTIVE:
    raw.NODE_ENV === 'test' ? raw.DB_NAME_TEST || `${raw.DB_NAME}_test` : raw.DB_NAME,
  CORS_ORIGIN_LIST: raw.CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  UPLOAD_ROOT: path.resolve(raw.UPLOAD_DIR || path.join(__dirname, '../../uploads')),
};

module.exports = { env };
