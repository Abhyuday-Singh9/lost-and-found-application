// Client-side hint only (the server is the authority and masks contact details itself).
const EMAIL =
  /[\w.+-]+\s*(?:@|\(\s*at\s*\)|\[\s*at\s*\])\s*[\w-]+(?:(?:\s*(?:\.|\(\s*dot\s*\)|\[\s*dot\s*\])\s*|\s+dot\s+)[\w-]+)+/i;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|org|net|io|me|co|app|link|info|biz|xyz|ly|gl)\b/i;
const PHONE_RUN = /\+?\d[\d\s().-]{6,}\d/g;

export function looksLikeContactInfo(text) {
  if (EMAIL.test(text) || URL_RE.test(text)) return true;
  return (text.match(PHONE_RUN) || []).some((m) => m.replace(/\D/g, '').length >= 9);
}
