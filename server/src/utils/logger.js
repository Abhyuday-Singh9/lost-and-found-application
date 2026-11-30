const pino = require('pino');
const { env } = require('../config/env');

// Never log secrets / PII: redact auth headers, cookies and common sensitive body keys.
module.exports = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.password',
      '*.token',
      '*.answer',
      '*.answers',
      '*.body',
      '*.expected_answer',
      '*.private_notes',
    ],
    censor: '[redacted]',
  },
});
