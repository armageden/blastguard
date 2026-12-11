import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import CopilotConsole from '@/components/copilot-console';

export default function AppCopilot() {
  return (
    <>
      <div className="max-w-7xl mx-auto px-6 pt-8 w-full">
        <div className="flex items-center justify-between border-b border-line pb-4">
          <Link href="/" className="font-display text-xl font-semibold text-bone">BlastGuard</Link>
          <Link href="/app" className="font-mono text-[11px] text-bone-dim hover:text-ember transition-colors inline-flex items-center gap-1">
            <ArrowLeft size={12} /> back to ledger
          </Link>
        </div>
      </div>
      <CopilotConsole mode="authenticated" />
    </>
  );
}
