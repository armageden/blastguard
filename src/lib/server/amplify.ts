import 'server-only';
import { createClient, createClientFromEnv } from '@aws-amplifygen3/backend-client-js';
import { createServerAuth } from '@aws-amplifygen3/auth-js/server';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';

export const backendUrl = () => process.env.AMPLIFY_BACKEND_URL ?? '';
export const publishableKey = () => process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? '';

/**
 * service_role client — bypasses RLS. Server-only, never imported by client
 * components. Used for reconciliation, extraction, cost metering and audit
 * writes, never for answering a user's data question.
 */
export function serviceClient() {
  return createClient(backendUrl(), { awsCredentialsProvider: fromNodeProviderChain() });
}

/** anon client — the exact privilege level a signed-out visitor has. */
export function anonClient() {
  return createClient(backendUrl(), publishableKey());
}

/**
 * A client bound to one signed-in user's JWT. Every query it makes is scoped
 * by that user's row-level security policies — this is the client the copilot
 * is forced to use.
 */
export function userClient(jwt: string) {
  return createClient(backendUrl(), publishableKey(), {
    webTokenProvider: () => jwt,
  });
}

export type Actor =
  | { kind: 'user'; userId: string; email: string; jwt: string }
  | { kind: 'anon' };

/**
 * Resolve who is making a request. Reads the session cookie forwarded with
 * the request and mints a fresh JWT from it. Returns the JWT because the
 * copilot must execute its SQL as this user — not as service_role.
 */
export async function resolveActor(request: Request): Promise<Actor> {
  try {
    const auth = createServerAuth({
      baseUrl: `${backendUrl()}/auth`,
      publishableKey: publishableKey(),
      headers: request.headers,
    });
    const { data, error } = await auth.getSession();
    if (error || !data.session) return { kind: 'anon' };
    return {
      kind: 'user',
      userId: data.session.user.id,
      email: data.session.user.email ?? '',
      jwt: data.session.access_token,
    };
  } catch {
    return { kind: 'anon' };
  }
}

/** Server-side sign-in: post to the backend and lift its session cookie. */
export async function signInOnServer(email: string, password: string) {
  const answer = await fetch(`${backendUrl()}/auth/sign-in/email`, {
    method: 'POST',
    headers: {
      apikey: publishableKey(),
      'content-type': 'application/json',
      origin: new URL(backendUrl()).origin,
    },
    body: JSON.stringify({ email, password }),
    cache: 'no-store',
  });
  if (!answer.ok) {
    const body = await answer.json().catch(() => ({}));
    return { error: String(body.code ?? body.message ?? answer.status) };
  }
  for (const line of answer.headers.getSetCookie()) {
    const [pair, ...attributes] = line.split(';');
    const name = pair.slice(0, pair.indexOf('=')).trim();
    const value = pair.slice(pair.indexOf('=') + 1);
    if (!name.endsWith('amplifygen3.session_token') || !value) continue;
    const maxAge = attributes.find((a) => a.trim().toLowerCase().startsWith('max-age='))?.split('=')[1];
    return {
      cookie: {
        name,
        value: decodeURIComponent(value),
        options: {
          httpOnly: true,
          secure: name.startsWith('__'),
          sameSite: 'lax' as const,
          path: '/',
          maxAge: Number(maxAge) || undefined,
        },
      },
    };
  }
  return { error: 'NO_SESSION_COOKIE' };
}

export async function signUpOnServer(email: string, password: string, name: string) {
  const answer = await fetch(`${backendUrl()}/auth/sign-up/email`, {
    method: 'POST',
    headers: {
      apikey: publishableKey(),
      'content-type': 'application/json',
      origin: new URL(backendUrl()).origin,
    },
    body: JSON.stringify({ email, password, name }),
    cache: 'no-store',
  });
  if (!answer.ok) {
    const body = await answer.json().catch(() => ({}));
    return { error: String(body.code ?? body.message ?? answer.status) };
  }
  return { ok: true };
}
