'use client';

import { createClient } from '@aws-amplifygen3/backend-client-js';

let client: ReturnType<typeof createClient> | undefined;

/**
 * The browser backend client. It holds only the publishable key — a
 * credential whose entire privilege is "ask Postgres as anon (or as the
 * signed-in user)". Every answer it can ever get already passed row-level
 * security, which is the whole point of the architecture.
 */
export function backend() {
  if (!client) {
    // before the first deploy there is no backend env at all; construct with a
    // dead endpoint so data hooks fail soft into each page's empty state
    // instead of taking down the whole render tree.
    client = createClient(
      process.env.AMPLIFY_BACKEND_URL || 'http://backend-not-configured.invalid',
      process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY || 'unconfigured',
      // the session lives in a cookie on this app's host, so server routes can
      // read it too — one sign-in serves both browser Data API calls (JWT in
      // memory) and server-side resolveActor (forwarded cookie).
      { auth: { sessionStore: 'cookie' } },
    );
  }
  return client;
}

export function fmtMoney(n: number | null | undefined): string {
  if (n == null) return '—';
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export function fmtDate(d: string | null | undefined): string {
  if (!d) return '—';
  const date = new Date(d.length === 10 ? `${d}T12:00:00Z` : d);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
