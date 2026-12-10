'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { backend } from '@/lib/browser';

export default function SignIn() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    const { error } = await backend().auth.signIn.email({
      email: String(form.get('email')),
      password: String(form.get('password')),
    });
    if (error) {
      setError(error.code === 'INVALID_EMAIL_OR_PASSWORD' ? 'wrong email or password' : error.message);
      setBusy(false);
      return;
    }
    router.push('/app');
    router.refresh();
  }

  return (
    <main className="flex-1 flex items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <Link href="/" className="font-display text-2xl font-semibold text-bone block text-center mb-8">BlastGuard</Link>
        <h1 className="font-display text-xl font-semibold text-bone mb-1 text-center">Sign in to your restaurant</h1>
        <p className="text-bone-faint text-sm text-center mb-6">
          or <Link href="/demo" className="text-ember underline underline-offset-2 decoration-ember/40">open the demo</Link> — no account needed
        </p>
        {error && (
          <div className="font-mono text-[12px] text-alarm border border-alarm/40 bg-alarm/10 rounded-sm px-3 py-2 mb-4">{error}</div>
        )}
        <form onSubmit={submit} className="space-y-3">
          <input name="email" type="email" required placeholder="email" autoComplete="email"
            className="w-full bg-ink-2 border border-line rounded-sm px-4 py-2.5 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60" />
          <input name="password" type="password" required placeholder="password" autoComplete="current-password"
            className="w-full bg-ink-2 border border-line rounded-sm px-4 py-2.5 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60" />
          <button type="submit" disabled={busy}
            className="w-full bg-ember text-ink font-medium px-4 py-2.5 rounded-sm hover:bg-ember-hot transition-colors disabled:opacity-50">
            {busy ? 'signing in…' : 'sign in'}
          </button>
        </form>
        <p className="text-bone-faint text-sm text-center mt-5">
          no account? <Link href="/sign-up" className="text-ember underline underline-offset-2 decoration-ember/40">start recovery</Link>
        </p>
      </div>
    </main>
  );
}
