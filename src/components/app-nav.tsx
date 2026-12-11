import Link from 'next/link';

// Compact authenticated header, shared by the ledger (/app), the invoice
// detail, and the copilot page so the signed-in surfaces match the demo's
// editorial chrome. Links only describe the two top-level /app views; the
// detail pages pass active="ledger".
export function AppNav({ active }: { active?: 'ledger' | 'copilot' }) {
  const items = [
    ['ledger', '/app', 'Ledger'],
    ['copilot', '/app/copilot', 'Copilot'],
  ] as const;
  return (
    <div className="flex items-center justify-between border-b border-line pb-4">
      <div className="flex items-baseline gap-4">
        <Link href="/" className="font-display text-xl font-semibold text-bone">BlastGuard</Link>
        <span className="font-mono text-[10px] text-sage tracking-[0.2em] border border-sage/40 px-1.5 py-0.5 rounded-sm uppercase">your ledger</span>
      </div>
      <nav className="flex items-center gap-1 font-mono text-[11px]">
        {items.map(([key, href, navLabel]) => (
          <Link
            key={key}
            href={href}
            className={`px-3 py-1.5 rounded-sm transition-colors ${active === key ? 'bg-ink-3 text-ember' : 'text-bone-dim hover:text-bone'}`}
          >
            {navLabel}
          </Link>
        ))}
      </nav>
    </div>
  );
}
