// In-memory sliding-window limiter, usable from both REST and socket handlers (express-rate-limit only sees HTTP).
// Single-process by design (matches the single-node deployment); swap for Redis if you ever scale out.
class SlidingWindow {
  constructor({ limit, windowMs }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  /** Records a hit. Returns { ok: true } or { ok: false, retryAfterMs }. */
  hit(key, now = Date.now()) {
    const recent = (this.hits.get(key) || []).filter((t) => t > now - this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return { ok: false, retryAfterMs: Math.max(0, recent[0] + this.windowMs - now) };
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 20000) this.prune(now);
    return { ok: true };
  }

  prune(now = Date.now()) {
    for (const [k, arr] of this.hits) if (!arr.some((t) => t > now - this.windowMs)) this.hits.delete(k);
  }

  reset() {
    this.hits.clear();
  }
}

module.exports = { SlidingWindow };
