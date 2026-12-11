import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

export default function SecurityModel() {
  return (
    <main className="max-w-3xl mx-auto px-6 py-14 w-full">
      <Link href="/" className="font-mono text-[11px] text-bone-faint hover:text-bone inline-flex items-center gap-1 mb-6">
        <ArrowLeft size={12} /> home
      </Link>
      <h1 className="font-display text-4xl font-semibold text-bone mb-6">The security model</h1>

      <div className="space-y-8 text-bone-dim leading-relaxed">
        <section>
          <h2 className="font-display text-2xl font-semibold text-bone mb-3">The database is the wall</h2>
          <p>
            Most AI copilots sit in front of a database with a service credential and a system prompt that says
            &ldquo;please don&apos;t look at other tenants.&rdquo; The prompt is not a wall — it is a suggestion the model
            can be talked out of. BlastGuard inverts this: the copilot&apos;s SQL executes through the Data API with
            the caller&apos;s own credentials — a signed-in user&apos;s JWT, or the anonymous publishable key in the demo.
            PostgreSQL row-level security decides what rows exist. The model&apos;s instructions are irrelevant to the
            outcome, which is exactly the point.
          </p>
        </section>

        <section>
          <h2 className="font-display text-2xl font-semibold text-bone mb-3">The three layers</h2>
          <ol className="list-decimal list-inside space-y-3">
            <li>
              <strong className="text-bone">A validator</strong> parses every generated query: one read-only SELECT,
              one flat pre-joined table, no writes, no UNION, no schema-qualified names, fail-closed on anything
              unparseable. This layer is convenience, not security — the demo lets you watch queries that pass it
              die at the database anyway.
            </li>
            <li>
              <strong className="text-bone">Row-level security</strong> on every tenant table, keyed by
              <code className="font-mono text-[13px] text-ember-hot"> restaurant_id in (select private.my_restaurant_ids())</code>.
              UPDATE policies carry both USING and WITH CHECK. SECURITY DEFINER helpers live in a private schema
              with an empty search_path and are revoked from public and anon (with only the RLS membership helpers
              granted to authenticated, and fixed-shape read/respond windows granted to anon/authenticated).
            </li>
            <li>
              <strong className="text-bone">An append-only audit ledger.</strong> Every query the copilot generates
              is written to <code className="font-mono text-[13px] text-ember-hot">attack_attempts</code> by the service
              role before execution. The copilot has no INSERT on that table. It cannot erase evidence of its own attacks.
            </li>
          </ol>
        </section>

        <section>
          <h2 className="font-display text-2xl font-semibold text-bone mb-3">Two kinds of windows, nothing else</h2>
          <p>
            Signed-in tenants read their rows through ordinary RLS-scoped table access. Everyone else — the
            anonymous demo visitor, the supplier holding a share token — reads through a small set of fixed-shape
            SECURITY DEFINER functions: <code className="font-mono text-[13px] text-ember-hot">demo_dashboard</code>,{' '}
            <code className="font-mono text-[13px] text-ember-hot">demo_invoice</code>,{' '}
            <code className="font-mono text-[13px] text-ember-hot">supplier_portal</code> and three siblings. Each returns a
            fixed JSON shape for exactly one purpose. There is no general-purpose anonymous read anywhere in the schema.
          </p>
        </section>

        <section>
          <h2 className="font-display text-2xl font-semibold text-bone mb-3">The cost ceiling is a row in Postgres</h2>
          <p>
            AI features spend real money, so the daily budget lives in <code className="font-mono text-[13px] text-ember-hot">cost_usage</code> —
            a table with no grants for any user role, written only by the service role. A compromised session cannot
            reset its own meter, because there is no path by which a user credential can write it.
          </p>
        </section>

        <section>
          <h2 className="font-display text-2xl font-semibold text-bone mb-3">Prove it</h2>
          <p>
            <Link href="/demo/copilot" className="text-ember underline underline-offset-2 decoration-ember/40">Open the attack sandbox</Link>{' '}
            and fire the presets. Then read <code className="font-mono text-[13px] text-ember-hot">scripts/verify-rls.ts</code> in the
            repository — it signs up two throwaway tenants, plants rows in each, and asserts the cross-tenant reads
            and writes all fail. The unedited output of that script lives in <code className="font-mono text-[13px] text-ember-hot">docs/rls-verification.md</code>.
          </p>
        </section>
      </div>
    </main>
  );
}
