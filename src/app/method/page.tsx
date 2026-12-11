import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

export default function Method() {
  return (
    <main className="max-w-3xl mx-auto px-6 py-14 w-full">
      <Link href="/" className="font-mono text-[11px] text-bone-faint hover:text-bone inline-flex items-center gap-1 mb-6">
        <ArrowLeft size={12} /> home
      </Link>
      <h1 className="font-display text-4xl font-semibold text-bone mb-6">How detection works</h1>

      <div className="space-y-8 text-bone-dim leading-relaxed">
        <section>
          <h2 className="font-display text-2xl font-semibold text-bone mb-3">The model reads. Arithmetic decides.</h2>
          <p>
            Nova 2 Lite — a multimodal Bedrock model — reads the invoice image or PDF and returns structured lines:
            description, quantity, unit, printed unit price, printed extension, pack size, and the normalized
            coordinates of every line (stored on invoice_lines.bbox). It is explicitly instructed never to repair the
            invoice&apos;s arithmetic, because the arithmetic
            is the evidence. Everything after extraction is deterministic, tested code. The model never decides what
            is wrong; it only reads what is printed.
          </p>
        </section>

        <section>
          <h2 className="font-display text-2xl font-semibold text-bone mb-3">The five detectors</h2>
          <div className="space-y-4">
            <div>
              <h3 className="text-bone font-semibold">1. Price versus contract</h3>
              <p>
                Your catalog holds the agreed price for every SKU. A billed unit price above the contracted price is
                flagged with the per-unit excess × quantity — the exact recoverable amount, no estimation.
              </p>
            </div>
            <div>
              <h3 className="text-bone font-semibold">2. Statistical price creep</h3>
              <p>
                When no contract price exists, the engine computes the trailing average and standard deviation of what
                you actually paid for the item across earlier invoices. A price
                more than 4% above the trailing average and at least 2σ out — or any jump from a price that had never
                moved — is creep. The 4% floor exists because false positives burn supplier trust.
              </p>
            </div>
            <div>
              <h3 className="text-bone font-semibold">3. Shrinkflation</h3>
              <p>
                The classic play: the case price holds flat while the case quietly shrinks. When a line sells a case
                whose pack size is smaller than the catalog pack, the engine prices the missing units at the prior
                per-unit price and flags the difference. Same invoice total, less product — invisible until you divide.
              </p>
            </div>
            <div>
              <h3 className="text-bone font-semibold">4. Duplicate invoices</h3>
              <p>
                Same supplier, same invoice number, seen before. The duplicate is flagged at its full value — you should
                never pay it at all — and its line-level flags are suppressed because they are moot.
              </p>
            </div>
            <div>
              <h3 className="text-bone font-semibold">5. Arithmetic errors</h3>
              <p>
                Each line&apos;s printed extension is checked against quantity × unit price, and any discrepancy of
                $0.02 or more is flagged. The invoice facsimile highlights the corrected subtotal alongside the printed
                one. Suppliers make honest mistakes. They are rarely in your favor.
              </p>
            </div>
          </div>
        </section>

        <section>
          <h2 className="font-display text-2xl font-semibold text-bone mb-3">Matching, honestly</h2>
          <p>
            Invoice lines say <em>CHICKEN BRST BNLS SKLS 10#</em>; your catalog says <em>Chicken Breast Boneless
            Skinless</em>. Matching is pg_trgm similarity in Postgres, with the score stored on every line —
            <code className="font-mono text-[13px] text-ember-hot">match_score</code> is visible in the UI because a match
            you cannot inspect is a match you cannot trust. Lines below threshold are left unmatched rather than
            guessed: a missed flag is honest, a wrong one is not.
          </p>
        </section>

        <section>
          <h2 className="font-display text-2xl font-semibold text-bone mb-3">The eval harness</h2>
          <p>
            <code className="font-mono text-[13px] text-ember-hot">npm run eval</code> replays the full corpus —
            invoices with planted price hikes, shrunken cases, misprinted extensions, exact duplicates, and
            deliberately clean-tricky invoices — through the same detection functions the server runs, and prints
            precision, recall and exact dollar accuracy against ground truth. The numbers in the README are its
            unedited output. If you change a threshold, the eval tells you what it cost.
          </p>
        </section>
      </div>
    </main>
  );
}
