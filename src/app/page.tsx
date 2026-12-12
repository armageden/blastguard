import Link from 'next/link';
import { ArrowRight, ShieldCheck, FileSearch, Database, Lock } from 'lucide-react';

export default function Landing() {
  return (
    <main className="flex-1">
      <header className="border-b border-line">
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-xl font-semibold tracking-tight text-bone">BlastGuard</span>
            <span className="font-mono text-[10px] text-bone-faint tracking-[0.2em] hidden sm:inline">SUPPLIER INVOICE FORENSICS</span>
          </div>
          <nav className="flex items-center gap-5 text-sm text-bone-dim">
            <Link href="/demo" className="hover:text-bone transition-colors">Live demo</Link>
            <Link href="/security" className="hover:text-bone transition-colors hidden sm:inline">Security model</Link>
            <Link href="/method" className="hover:text-bone transition-colors hidden sm:inline">Method</Link>
            <Link href="/sign-in" className="text-bone hover:text-ember transition-colors">Sign in</Link>
          </nav>
        </div>
      </header>

      <section className="max-w-6xl mx-auto px-6 pt-20 pb-16 grid lg:grid-cols-[1.2fr_1fr] gap-12 items-start">
        <div>
          <div className="font-mono text-[11px] tracking-[0.22em] text-ember mb-5 rise-in">FOR INDEPENDENT RESTAURANTS</div>
          <h1 className="font-display text-5xl sm:text-6xl font-semibold leading-[1.04] tracking-tight text-bone rise-in rise-in-1">
            Your suppliers are raising prices 4% at a time.
            <span className="text-ember"> You just can&apos;t see it yet.</span>
          </h1>
          <p className="mt-6 text-lg text-bone-dim max-w-xl leading-relaxed rise-in rise-in-2">
            Price creep, shrinkflation, duplicate invoices, quiet arithmetic errors — invoice audits put the leak at
            1–1.5% of invoice dollars every year. BlastGuard reads every invoice, proves every anomaly down to the
            printed line, and drafts the dispute that gets the money back.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4 rise-in rise-in-3">
            <Link
              href="/demo"
              className="group inline-flex items-center gap-2 bg-ember text-ink font-medium px-5 py-2.5 rounded-sm hover:bg-ember-hot transition-colors"
            >
              Open the live demo — no sign-up
              <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
            </Link>
            <Link href="/method" className="text-bone-dim hover:text-bone transition-colors text-sm underline underline-offset-4 decoration-line">
              How detection works
            </Link>
          </div>
          <p className="mt-4 font-mono text-[11px] text-bone-faint rise-in rise-in-4">
            Demo data is pre-loaded. Nothing to install, nothing to type.
          </p>
        </div>

        <div className="bg-ink-2 border border-line rounded-md p-6 rise-in rise-in-2">
          <div className="font-mono text-[10px] tracking-[0.2em] text-bone-faint mb-4">HAZELWOOD KITCHEN &amp; BAR — THE SEEDED 6 MONTHS</div>
          <div className="space-y-1 font-mono text-[13px]">
            {[
              ['Jul 27', 'Chicken breast +5.6% vs contract', '$3.60', 'text-ember'],
              ['Sep 07', 'Chicken breast +49% vs contract', '$47.40', 'text-alarm'],
              ['Sep 28', 'Line prints $34.90 — should be $28.50', '$6.40', 'text-alarm'],
              ['Oct 19', 'Invoice SY-11550 billed twice', '$82.98', 'text-alarm'],
              ['Nov 16', 'Case shrank 10lb → 8lb, same price', '$28.68', 'text-ember-hot'],
              ['Nov 23', 'Olive oil +21% vs contract', '$14.16', 'text-ember'],
            ].map(([date, what, amount, tone], i) => (
              <div key={i} className="flex items-baseline gap-3 py-1.5 border-b border-line/60 last:border-0">
                <span className="text-bone-faint text-[11px] w-12 shrink-0">{date}</span>
                <span className="text-bone-dim flex-1 text-[12.5px]">{what}</span>
                <span className={`${tone} font-semibold`}>{amount}</span>
              </div>
            ))}
          </div>
          <div className="mt-5 pt-4 border-t border-line flex items-baseline justify-between">
            <span className="font-mono text-[10px] tracking-[0.2em] text-bone-faint">TOTAL RECOVERABLE FOUND</span>
            <span className="font-display text-3xl font-semibold text-ember">$261.27</span>
          </div>
          <div className="flex items-baseline justify-between mt-1">
            <span className="font-mono text-[10px] tracking-[0.2em] text-bone-faint">ALREADY RECOVERED</span>
            <span className="font-display text-xl font-semibold text-sage">$120.45</span>
          </div>
          <p className="mt-3 font-mono text-[10px] text-bone-faint/80">seeded baseline — upload your own invoice in the demo and watch these grow</p>
        </div>
      </section>

      <section className="border-t border-line bg-ink-2/40">
        <div className="max-w-6xl mx-auto px-6 py-16 grid md:grid-cols-3 gap-10">
          {[
            {
              icon: FileSearch,
              title: 'Evidence, not vibes',
              body: 'Every flag cites the printed line, the contracted price, the trailing average, and the exact dollar amount. Nova 2 Lite reads the invoice; deterministic arithmetic — not the model — decides what is wrong.',
            },
            {
              icon: Database,
              title: 'A copilot Postgres sandboxes',
              body: 'Ask questions in plain language. The copilot writes SQL, but it executes with your own row-level permissions — the database is the wall, not the system prompt. Watch it fail to breach a tenant in the live attack demo.',
            },
            {
              icon: Lock,
              title: 'Zero-trust supplier portal',
              body: 'Disputes are shared through a bare-token window scoped to exactly one dispute. Responses are hash-chained into a tamper-evident ledger no one can rewrite — not even us.',
            },
          ].map((f, i) => (
            <div key={i}>
              <f.icon size={20} className="text-ember mb-3" strokeWidth={1.75} />
              <h3 className="font-display text-xl font-semibold text-bone mb-2">{f.title}</h3>
              <p className="text-bone-dim text-sm leading-relaxed">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-line">
        <div className="max-w-6xl mx-auto px-6 py-14 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="flex items-center gap-3 text-bone-dim text-sm">
            <ShieldCheck size={18} className="text-sage shrink-0" />
            <span>
              Multi-tenant row-level security on every table. The demo you are about to open reads through the same walls attackers hit.
            </span>
          </div>
          <Link
            href="/demo"
            className="group inline-flex items-center gap-2 text-ember hover:text-ember-hot font-medium transition-colors shrink-0"
          >
            See the $261.27 pipeline <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="max-w-6xl mx-auto px-6 py-8 flex flex-wrap gap-x-8 gap-y-2 items-center justify-between font-mono text-[11px] text-bone-faint">
          <span>BLASTGUARD — AWS AMPLIFY YOUR IDEAS COMPETITION</span>
          <span>AMPLIFY GEN 3 · POSTGRES RLS · NOVA 2 LITE · S3</span>
        </div>
      </footer>
    </main>
  );
}
