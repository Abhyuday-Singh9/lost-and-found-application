const crypto = require('node:crypto');

// No 0/O/1/I to avoid ambiguity.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateAlias(prefix = 'Finder') {
  const bytes = crypto.randomBytes(4);
  let suffix = '';
  for (const b of bytes) suffix += ALPHABET[b % ALPHABET.length];
  return `${prefix}-${suffix}`;
}

module.exports = { generateAlias };
