// Pure client-IP parsing, split out of rateLimit.ts so it can be unit-tested
// without tripping the `server-only` marker (which throws outside a server
// bundle). rateLimit.ts re-exports `clientIp` so callers keep one import site.
//
// Trust model: CloudFront sets `cloudfront-viewer-address` to the address it
// actually observed at the edge, in `ip:port` form (IPv6 as `[addr]:port`). The
// CDN appends it after terminating the connection, so a client cannot forge it.
// `x-forwarded-for` is a comma-separated chain whose FIRST hop is whatever the
// caller claimed; only the LAST hop was appended by the proxy we trust. So we
// prefer the viewer header, fall back to the LAST XFF hop, and never read the
// first one.

const VIEWER_HEADER = 'cloudfront-viewer-address';

/** Strip a trailing `:port` from `ip:port` / `[ipv6]:port`, leaving bare IPs intact. */
export function stripPort(address: string): string {
  const a = address.trim();
  if (a.startsWith('[')) {
    const end = a.indexOf(']');
    if (end !== -1) return a.slice(1, end);
  }
  const firstColon = a.indexOf(':');
  const lastColon = a.lastIndexOf(':');
  // Exactly one colon => IPv4:port. Zero or 2+ colons => bare IPv4 or bare IPv6.
  if (firstColon !== -1 && firstColon === lastColon) return a.slice(0, firstColon);
  return a;
}

/**
 * The caller's IP for rate-limit keying. Prefers the CloudFront viewer address
 * (port stripped), then the LAST x-forwarded-for hop, else 'unknown'. The first
 * XFF hop is attacker-controlled and is deliberately ignored.
 */
export function clientIp(request: Request): string {
  const viewer = request.headers.get(VIEWER_HEADER);
  if (viewer && viewer.trim()) {
    const ip = stripPort(viewer);
    if (ip) return ip;
  }

  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const hops = forwarded
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean);
    const last = hops[hops.length - 1];
    if (last) {
      const ip = stripPort(last);
      if (ip) return ip;
    }
  }

  return 'unknown';
}
