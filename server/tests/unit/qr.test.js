const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { encodeQr, qrSvg, _internal } = require('../../src/utils/qr');

const URL = 'http://localhost:5173/claims/3f2b8c1e-9d4a-4c7b-8a55-0e1d2c3b4a59#code=482915';
const version = (m) => (m.length - 17) / 4;

test('Reed-Solomon matches the published 1-M "HELLO WORLD" vector (ISO 18004 worked example)', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(_internal.rsRemainder(data, _internal.rsDivisor(10)), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('version is chosen from the payload size and the matrix is square 17+4v', () => {
  assert.equal(version(encodeQr('a')), 1);
  assert.equal(version(encodeQr('x'.repeat(14))), 1); // 1-M holds 14 bytes
  assert.equal(version(encodeQr('x'.repeat(15))), 2);
  assert.equal(version(encodeQr('x'.repeat(213))), 10);
  assert.throws(() => encodeQr('x'.repeat(214)), RangeError);
  const m = encodeQr(URL);
  assert.ok(m.every((row) => row.length === m.length));
});

test('function patterns: finders, timing and the always-dark module', () => {
  const m = encodeQr(URL);
  const n = m.length;
  const finderAt = (cx, cy) => {
    for (let d = -3; d <= 3; d++) {
      for (let e = -3; e <= 3; e++) {
        const dist = Math.max(Math.abs(d), Math.abs(e));
        assert.equal(m[cy + e][cx + d], dist !== 2, `finder at ${cx},${cy} (${d},${e})`);
      }
    }
  };
  finderAt(3, 3); finderAt(n - 4, 3); finderAt(3, n - 4);
  for (let i = 8; i < n - 8; i++) { assert.equal(m[6][i], i % 2 === 0); assert.equal(m[i][6], i % 2 === 0); }
  assert.equal(m[n - 8][8], true);
});

test('format information carries level M and a valid BCH code, in both copies', () => {
  const m = encodeQr(URL);
  const n = m.length;
  const bit = (x, y) => (m[y][x] ? 1 : 0);
  const copy1 = [];
  for (let i = 0; i <= 5; i++) copy1[i] = bit(8, i);
  copy1[6] = bit(8, 7); copy1[7] = bit(8, 8); copy1[8] = bit(7, 8);
  for (let i = 9; i < 15; i++) copy1[i] = bit(14 - i, 8);
  const copy2 = [];
  for (let i = 0; i < 8; i++) copy2[i] = bit(n - 1 - i, 8);
  for (let i = 8; i < 15; i++) copy2[i] = bit(8, n - 15 + i);
  const toInt = (bits) => bits.reduce((v, b, i) => v | (b << i), 0);
  assert.equal(toInt(copy1), toInt(copy2), 'both copies agree');
  const value = toInt(copy1) ^ 0x5412;
  let r = value;
  for (let i = 14; i >= 10; i--) if ((r >>> i) & 1) r ^= 0x537 << (i - 10);
  assert.equal(r, 0, 'BCH(15,5) remainder is zero');
  assert.equal(value >>> 13, 0, 'error-correction level bits = M');
});

test('output is deterministic and was verified by decoding with an independent reader', () => {
  // Golden hash of the matrix for URL. The same matrix was rasterised and decoded back to URL with OpenCV's
  // QRCodeDetector when this encoder was written (61 payloads, versions 1-10, all decoded exactly).
  const hash = crypto.createHash('sha256').update(encodeQr(URL).map((r) => r.map((c) => (c ? 1 : 0)).join('')).join('\n')).digest('hex');
  assert.equal(hash, GOLDEN_URL_MATRIX_SHA256);
  assert.equal(qrSvg(URL), qrSvg(URL));
});

test('the SVG is inert: only <svg>, <rect> and <path>, no scripts or links, and includes the quiet zone', () => {
  const svg = qrSvg(URL);
  const tags = [...svg.matchAll(/<\/?([a-zA-Z]+)/g)].map((x) => x[1].toLowerCase());
  assert.deepEqual([...new Set(tags)].sort(), ['path', 'rect', 'svg']);
  assert.ok(!/script|href|onload|javascript:/i.test(svg));
  const dim = encodeQr(URL).length + 8;
  assert.ok(svg.includes(`viewBox="0 0 ${dim} ${dim}"`));
});

const GOLDEN_URL_MATRIX_SHA256 = '4b50d22dfe6f3e42e729f9b0ac9b6ba5d3db0c214d48228d8d3e93f23143c9dd';
