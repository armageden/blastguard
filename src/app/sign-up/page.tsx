'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { backend } from '@/lib/browser';

export default function SignUp() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    const email = String(form.get('email'));
    const password = String(form.get('password'));
    const restaurant = String(form.get('restaurant')).trim();

    if (password.length < 8) {
      setError('password must be at least 8 characters');
      setBusy(false);
      return;
    }

    const { error: upError } = await backend().auth.signUp.email({
      email,
      password,
      name: String(form.get('name') ?? '') || restaurant,
    });
    if (upError) {
      setError(upError.message);
      setBusy(false);
      return;
    }

    const { error: inError } = await backend().auth.signIn.email({ email, password });
    if (inError) {
      setError(inError.message);
      setBusy(false);
      return;
    }

    // bootstrap the tenant as the user through their own RLS permissions
    const boot = await fetch('/api/bootstrap', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ restaurant }),
    }).then((r) => r.json());
    if (boot.error) {
      setError(boot.error);
      setBusy(false);
      return;
    }

    router.push('/app');
    router.refresh();
  }

  return (
    <main className="flex-1 flex items-center justify-center px-6 py-10">
      <div className="w-full max-w-sm">
        <Link href="/" className="font-display text-2xl font-semibold text-bone block text-center mb-8">BlastGuard</Link>
        <h1 className="font-display text-xl font-semibold text-bone mb-1 text-center">Start recovering your margin</h1>
        <p className="text-bone-faint text-sm text-center mb-6">your restaurant, your rows — Postgres enforces it from the first insert</p>
        {error && (
          <div className="font-mono text-[12px] text-alarm border border-alarm/40 bg-alarm/10 rounded-sm px-3 py-2 mb-4">{error}</div>
        )}
        <form onSubmit={submit} className="space-y-3">
          <input name="restaurant" type="text" required placeholder="restaurant name"
            className="w-full bg-ink-2 border border-line rounded-sm px-4 py-2.5 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60" />
          <input name="name" type="text" placeholder="your name" autoComplete="name"
            className="w-full bg-ink-2 border border-line rounded-sm px-4 py-2.5 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60" />
          <input name="email" type="email" required placeholder="email" autoComplete="email"
            className="w-full bg-ink-2 border border-line rounded-sm px-4 py-2.5 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60" />
          <input name="password" type="password" required placeholder="password — 8+ characters" autoComplete="new-password"
            className="w-full bg-ink-2 border border-line rounded-sm px-4 py-2.5 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60" />
          <button type="submit" disabled={busy}
            className="w-full bg-ember text-ink font-medium px-4 py-2.5 rounded-sm hover:bg-ember-hot transition-colors disabled:opacity-50">
            {busy ? 'creating your workspace…' : 'create my workspace'}
          </button>
        </form>
        <p className="text-bone-faint text-sm text-center mt-5">
          already recovering? <Link href="/sign-in" className="text-ember underline underline-offset-2 decoration-ember/40">sign in</Link>
        </p>
      </div>
    </main>
  );
}
