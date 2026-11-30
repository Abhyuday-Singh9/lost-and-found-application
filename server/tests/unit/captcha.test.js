const test = require('node:test');
const assert = require('node:assert/strict');
const { verifyCaptcha } = require('../../src/services/captchaService');

const config = { NODE_ENV: 'production', TURNSTILE_SECRET_KEY: 'test-secret' };
const success = { ok: true, json: async () => ({ success: true }) };

test('requires a token when Turnstile verification is configured', async () => {
  await assert.rejects(() => verifyCaptcha('', '127.0.0.1', { config, fetcher: async () => success }), {
    code: 'CAPTCHA_REQUIRED',
  });
});

test('sends token and client IP to Turnstile and accepts only success', async () => {
  let request;
  await verifyCaptcha('challenge-token', '127.0.0.1', {
    config,
    fetcher: async (url, options) => {
      request = { url, options };
      return success;
    },
  });
  assert.equal(request.url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.equal(request.options.body.get('secret'), config.TURNSTILE_SECRET_KEY);
  assert.equal(request.options.body.get('response'), 'challenge-token');
  assert.equal(request.options.body.get('remoteip'), '127.0.0.1');

  await assert.rejects(
    () => verifyCaptcha('bad-token', null, { config, fetcher: async () => ({ ok: true, json: async () => ({ success: false }) }) }),
    { code: 'CAPTCHA_INVALID' },
  );
});

test('fails closed when the provider is unavailable or malformed', async () => {
  await assert.rejects(
    () => verifyCaptcha('token', null, { config, fetcher: async () => { throw new Error('offline'); } }),
    { code: 'CAPTCHA_UNAVAILABLE' },
  );
  await assert.rejects(
    () => verifyCaptcha('token', null, { config, fetcher: async () => ({ ok: false }) }),
    { code: 'CAPTCHA_UNAVAILABLE' },
  );
});
