import 'server-only';

/**
 * A lightweight in-process sliding-window rate limiter. This is per-instance
 * only, not a distributed quota: its job is to blunt a single abusive caller —
 * a loop hammering presign / upload to burn through Bedrock budget, or a script
 * spraying the copilot — before it reaches the paid path. The hard wall stays
 * in Postgres (the cost_usage ceilings), which every caller shares.
 */

const windows = new Map<string, number[]>();

const SWEEP_THRESHOLD = 5000;

/** First hop of x-forwarded-for, or 'unknown' when the header is absent. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const first = forwarded?.split(',')[0]?.trim();
  return first || 'unknown';
}

/**
 * Consume one hit against `key`. Returns ok=false once `limit` hits have landed
 * inside `windowMs`, along with the milliseconds until the oldest hit ages out.
 */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): { ok: boolean; retryAfterMs: number } {
  const now = Date.now();
  const hits = (windows.get(key) ?? []).filter((t) => now - t < windowMs);

  if (hits.length >= limit) {
    windows.set(key, hits);
    return { ok: false, retryAfterMs: windowMs - (now - hits[0]) };
  }

  hits.push(now);
  windows.set(key, hits);

  // opportunistic sweep so a long-lived instance cannot accumulate keys forever
  if (windows.size > SWEEP_THRESHOLD) {
    for (const [k, v] of windows) {
      if (!v.some((t) => now - t < windowMs)) windows.delete(k);
    }
  }

  return { ok: true, retryAfterMs: 0 };
}
