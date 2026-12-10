import clsx from 'clsx';

export function FlagBadge({ type }: { type: string }) {
  const map: Record<string, { label: string; className: string }> = {
    price_vs_catalog: { label: 'OVER CONTRACT', className: 'text-alarm border-alarm/40 bg-alarm/10' },
    price_creep: { label: 'PRICE CREEP', className: 'text-ember border-ember/40 bg-ember/10' },
    shrinkflation: { label: 'SHRINKFLATION', className: 'text-ember-hot border-ember-hot/40 bg-ember-hot/10' },
    duplicate_invoice: { label: 'DUPLICATE', className: 'text-alarm border-alarm/40 bg-alarm/10' },
    math_error: { label: 'MATH ERROR', className: 'text-bone-dim border-bone-dim/40 bg-bone-dim/10' },
  };
  const s = map[type] ?? { label: type.toUpperCase(), className: 'text-bone-dim border-line' };
  return (
    <span className={clsx('font-mono text-[10px] tracking-[0.14em] border px-1.5 py-0.5 rounded-sm whitespace-nowrap', s.className)}>
      {s.label}
    </span>
  );
}

export function StatusChip({ status }: { status: string }) {
  const tones: Record<string, string> = {
    open: 'text-ember border-ember/40',
    disputed: 'text-ember-hot border-ember-hot/40',
    recovered: 'text-sage border-sage/40',
    dismissed: 'text-bone-faint border-line',
    draft: 'text-bone-faint border-line',
    sent: 'text-ember border-ember/40',
    acknowledged: 'text-ember-hot border-ember-hot/40',
    countered: 'text-ember-hot border-ember-hot/40',
    resolved: 'text-sage border-sage/40',
    written_off: 'text-bone-faint border-line',
  };
  return (
    <span className={clsx('font-mono text-[10px] tracking-[0.14em] border px-1.5 py-0.5 rounded-sm uppercase', tones[status] ?? 'text-bone-dim border-line')}>
      {status.replace('_', ' ')}
    </span>
  );
}

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={clsx('bg-ink-2 border border-line rounded-md', className)}>
      {children}
    </div>
  );
}

export function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="font-mono text-[10px] tracking-[0.22em] text-bone-faint uppercase mb-2">
      {children}
    </div>
  );
}
