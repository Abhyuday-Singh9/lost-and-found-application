// Detects (and optionally masks) contact details typed into chat. Pure functions, no DB/env.
// Guide 3.3: contact details are never exchanged by the system. This is a best-effort filter: it catches the
// common forms (plain, spaced, "(at)/(dot)"), not every obfuscation a determined user can invent.

// Invisible characters are removed first so "9\u200B8765..." cannot slip past the patterns.
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const TAGS = /<\/?[a-z!][^>]*>/gi;

function sanitizeBody(raw) {
  return String(raw ?? '')
    .replace(INVISIBLE, '')
    .replace(TAGS, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const EMAIL =
  /[\w.+-]+\s*(?:@|\(\s*at\s*\)|\[\s*at\s*\])\s*[\w-]+(?:(?:\s*(?:\.|\(\s*dot\s*\)|\[\s*dot\s*\])\s*|\s+dot\s+)[\w-]+)+/gi;
const URL_FULL = /\b(?:https?:\/\/|www\.)[^\s<>]+/gi;
const URL_BARE = /\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|in|org|net|io|me|co|app|link|info|biz|xyz|ly|gl)\b(?:\/[^\s<>]*)?/gi;
// A run of digits with common separators; accepted as a phone number only when it holds >= 9 digits
// (so dates such as 12-03-2025 and short codes are left alone, 10-digit mobile numbers are caught).
const PHONE_RUN = /(?<![\w@])\+?\d[\d\s().-]{6,}\d(?!\w)/g;
const MIN_PHONE_DIGITS = 9;

const PLACEHOLDER = { email: '[email hidden]', url: '[link hidden]', phone: '[phone hidden]' };

/** Returns { text, found } where `found` lists kinds ('email' | 'url' | 'phone'); text is masked only if mask=true. */
function maskContactInfo(input, { mask = true } = {}) {
  let text = String(input ?? '');
  const found = new Set();
  const apply = (re, kind, accept = () => true) => {
    text = text.replace(re, (m) => {
      if (!accept(m)) return m;
      found.add(kind);
      return mask ? PLACEHOLDER[kind] : m;
    });
  };
  apply(EMAIL, 'email');
  apply(URL_FULL, 'url');
  apply(URL_BARE, 'url');
  apply(PHONE_RUN, 'phone', (m) => m.replace(/\D/g, '').length >= MIN_PHONE_DIGITS);
  return { text, found: [...found] };
}

module.exports = { sanitizeBody, maskContactInfo, PLACEHOLDER };
