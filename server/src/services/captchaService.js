const { env } = require('../config/env');
const { AppError, badRequest } = require('../utils/errors');

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

async function verifyCaptcha(token, ip, { fetcher = fetch, config = env } = {}) {
  if (!config.TURNSTILE_SECRET_KEY) {
    if (config.NODE_ENV === 'production') {
      throw new AppError(503, 'CAPTCHA_UNAVAILABLE', 'CAPTCHA verification is not configured.');
    }
    return;
  }
  if (typeof token !== 'string' || token.length < 1 || token.length > 2048) {
    throw badRequest('Complete the CAPTCHA challenge.', 'CAPTCHA_REQUIRED');
  }

  const body = new URLSearchParams({ secret: config.TURNSTILE_SECRET_KEY, response: token });
  if (ip) body.set('remoteip', ip);

  let response;
  try {
    response = await fetcher(VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new AppError(503, 'CAPTCHA_UNAVAILABLE', 'CAPTCHA verification is temporarily unavailable.');
  }
  if (!response.ok) {
    throw new AppError(503, 'CAPTCHA_UNAVAILABLE', 'CAPTCHA verification is temporarily unavailable.');
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new AppError(503, 'CAPTCHA_UNAVAILABLE', 'CAPTCHA verification is temporarily unavailable.');
  }
  if (!result || typeof result !== 'object' || typeof result.success !== 'boolean') {
    throw new AppError(503, 'CAPTCHA_UNAVAILABLE', 'CAPTCHA verification is temporarily unavailable.');
  }
  if (result.success !== true) {
    throw badRequest('CAPTCHA verification failed. Please try again.', 'CAPTCHA_INVALID');
  }
}

module.exports = { verifyCaptcha };
