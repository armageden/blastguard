# AWS Builder Center article — FINAL (video link is the only remaining placeholder)

**Title:** I taught a database to distrust my AI copilot — and built a margin-recovery tool for independent restaurants on AWS Amplify

**Category:** #commercial-potential

---

## Overview

Independent restaurants run on margins so thin that a 3% leak in food cost is the difference between a good year and a closed sign. I built **BlastGuard** to close that leak, and I built it on AWS Amplify's new Gen 3 platform. You upload an invoice — a PDF or a phone photo of a paper bill — and within seconds you get every anomaly priced to the cent, with the evidence to dispute it: which line, what the contract price was, what the trailing average was, exactly how many dollars. Disputes bundle into evidence packets a supplier can open through a zero-login link that can read exactly one dispute and nothing else.

### What it looks like

![BlastGuard demo dashboard — $261.27 recoverable across 11 flags, with the chicken price-creep chart](screenshots/dashboard.png)

*The demo dashboard: **$261.27** recoverable across 11 flags, and the price-creep chart that makes a 3% leak visible.*

![Invoice SY-11402 — printed lines matched to the contract catalog with an inspectable score, and a $53.80 evidence rail](screenshots/invoice-evidence.png)

*Invoice evidence: each printed line matched to the contract catalog (91% here), with the exact recoverable amount and the evidence to dispute it.*

![The public copilot attack sandbox — validation, Postgres RLS, and the audit ledger](screenshots/copilot-sandbox.png)

*The copilot attack sandbox: preset injections you can fire at production and watch die — first at the validator, then at Postgres itself.*

And the shape of the whole thing:

```
phone / scanner ──presigned PUT──▶ S3 "evidence" bucket (bytes never touch app compute)
                                        │
                                        ▼
                              Nova 2 Lite (Amazon Bedrock) — structured lines, math left unrepaired
                                        │
                                        ▼
   Next.js 16 on AWS Amplify Gen 3 ──▶ deterministic reconciler (pure TS, eval-tested)
        │                                   │
        │                                   ▼
        │                      Postgres: flags · disputes · hash-chained supplier portal ·
        │                      RLS on every tenant table · consume_budget daily ceiling
        ▼
   copilot: validated SQL ──▶ Amplify Data API AS THE CALLER ──▶ Postgres RLS decides the rows
```

## The problem, and why it matters

The leak is not exotic. Supplier prices creep upward a nickel at a time; cases quietly shrink from 10 lb to 8 lb at the same case price; invoices arrive twice and get paid twice; and the printed arithmetic is occasionally wrong — always in the supplier's favor, because errors that lose the supplier money get caught by their own billing system. A 90-seat restaurant might spend $300,000 a year with suppliers and reconcile essentially none of it, because reconciliation is tedious and the owner is also the chef, the HR department, and the plumber. BlastGuard's twelve-invoice demo dataset finds $261.27 of recoverable leakage on $1,415.13 of spend (invoice totals including tax; the line-item subtotal the copilot queries is $1,305.41) — the kind of number that stays invisible until someone adds it up.

## The "aha" moment

Halfway through the build I was wiring up the natural-language copilot — ask questions about your invoice data in plain English — and I realized I was building the same security theater as everyone else. The standard architecture is: the copilot holds a service credential that can read everything, and a system prompt that begs it not to. The prompt is not a wall. Prompt injection is not a hypothetical; it is a Tuesday.

The aha: **in Amplify Gen 3, the Data API already executes every query as the caller.** Row-level security in Postgres decides which rows exist for a given JWT — or for the anonymous publishable key. So instead of giving the copilot my keys and asking it to behave, I gave it nothing. Its generated SQL is validated (one read-only SELECT against one flat pre-joined table), written to an audit table by the service role *before* execution — the copilot itself has no INSERT permission on that table, so it cannot erase evidence of its own attacks — and then executed with the caller's own credentials. The blast radius of a fully compromised copilot is the rows the caller can already see, which for an anonymous attacker is zero. The demo ships with a public attack sandbox: preset injection attacks you can fire at the live copilot and watch die, first at the validator and then — for the ones crafted to pass validation — at Postgres itself. Watching a database refuse an AI is strangely satisfying.

## A tip for the community

Multimodal extraction models will cheerfully "fix" your documents. When Nova 2 Lite reads an invoice whose printed extension disagrees with quantity times price, its instinct is to repair the arithmetic — but the arithmetic *is the evidence*. The fix is in the prompt and in the validation: instruct the model to transcribe, never reconcile, then verify deterministically — a plain TypeScript pass recomputes `qty × unit_price` for every line and flags any printed extension that disagrees by $0.02 or more. No re-reading, no repair; the model reads, arithmetic decides. And more broadly: everything a model produces should be treated as untrusted input to a deterministic system that can be unit-tested. My detection engine is pure arithmetic — no LLM judgment anywhere in the verdict path — and its eval harness (`npm run eval`) replays a planted corpus of twelve invoices through the same functions the server runs and verifies all five detectors: 11 planted flags, 3 tricky negatives, and 10/10 detector positives — a `price_creep` case, a case-unit price hike (a $42.00/case billed against a $3.20/lb contract flags exactly $20.00), and case-insensitive `CASE`/`CS` shrinkflation cases on an 8 lb pack (each flags exactly $28.68 rather than a bogus per-pound `price_vs_catalog`), plus directional math-error, duplicate-total, and unit-mismatch/conversion cases — at 100% precision and recall with every flag exact to the cent. The copilot's SQL evaluator is held to the same bar: `npm test` runs 69 copilot sandbox cases covering `COUNT(DISTINCT …)`, `DATE_PART`/`EXTRACT`, SQL three-valued `NULL` comparisons, and `GROUP BY`/`HAVING`/`ORDER BY` edge cases, and every attack shape is refused. If you cannot benchmark it, you cannot demo it with confidence.

## Live stress test on a 16-line scanned invoice

I wanted one honest number that wasn't the curated demo. So I built a realistic Heartland Broadline invoice — 16 cluttered lines across LB/EA/CS/RL units and food-service abbreviations — rendered it to a slightly rotated, subtly noisy JPEG photo, and uploaded it through the **real production path** (`/api/invoices/presign` → S3 → `/api/invoices`) in a throwaway authenticated account, never the demo.

Observed, verbatim: Nova 2 Lite returned **16 of 16 lines in 9.9 s** wall-clock at 95% extraction confidence (extraction time scales with page density — roughly 5.3 s for a clean 2-line PDF, 9.9 s for this noisy 16-line photo). The printed subtotal is **$647.55**, and the reconciler recomputes it from the line extensions at **$644.55** — the exact **$3.00** gap is one planted math error (a line printing $29.40 that should be 24 × $1.10 = $26.40). That is **$3.00 recoverable, 1 true positive, 0 false positives, 0 false negatives**, every dollar exact, and the invoice's own tax ($56.66 computed on $647.55) and $704.21 total all transcribe cleanly. Match scores were inspectable and fully visible on every line (chicken breast 91%, a second chicken line 62%, romaine hearts 100%, paper towels 88%) — **four matched lines across the three SKUs** in the starter catalog; the other twelve lines were intentionally unmatched, and unmatched lines stay silent by design. Extraction is retried once on a schema miss by design, and the verdict path never trusts the model — it recomputes every extension itself.

The exact source invoice is committed to the repo for reproducibility. `scripts/gen-stress-invoice.mjs` renders the 16-line Heartland Broadline JPEG from a fixed SVG template and a seeded PRNG (no `Math.random`), and `docs/stress-invoice-src.jpg` is that rendered source artifact. Repeat runs produce a byte-for-byte identical JPEG, so the printed $647.55 subtotal, $56.66 tax, $704.21 total, and the single planted math error can be regenerated and re-uploaded at any time.

![Live 16-line scanned invoice in the authenticated /app workspace — 16 extracted lines, one exact $3.00 math flag, printed subtotal $647.55 vs correct $644.55](screenshots/app-workspace.png)

*The real authenticated workspace after the stress-test upload: 16 extracted lines, one $3.00 math flag (a line printed at $29.40 that should be 24 × $1.10 = $26.40), with the printed $647.55 subtotal sitting exactly $3.00 above the recomputed $644.55.*

## What I learned & would do differently

The biggest lesson came from reading my own work like an adversary. During pre-submission review I caught a privilege-escalation flaw in my own initial `restaurant_members` bootstrap RLS policy: it checked `role = 'owner' and user_id = auth.uid()` but never verified `restaurants.owner_id = auth.uid() and demo = false`, so a crafted insert could seat yourself into a tenant you do not own. I closed it in migration 12, moved SHA-256 dispute hash-chaining into a Postgres `BEFORE INSERT` trigger so the chain cannot be bypassed by any client, made the daily cost ceilings atomic through a `consume_budget` RPC, and expanded `npm run verify:rls` to 15 live production checks — all passing. The honest takeaway: automated tests only prove what you thought to attack. Reading your own RLS policies like an adversary is non-negotiable, because the flaw you miss is the one no test was written for.

The next flaw proved that same point harder. Adversarial review of the policies found a cross-tenant referential-integrity hole: the insert policies on `flags` and `dispute_responses` validated that a row's `restaurant_id` belonged to the caller, but never that the *referenced* `invoice_id` / `dispute_id` / `invoice_line_id` belonged to the same restaurant. A malicious tenant could therefore attach a row to another tenant's dispute from its own account and have it render inside the victim's supplier portal — an impersonation, hash-chained and signed by the trigger. It is fixed in migration 14 (same-restaurant `EXISTS` checks on every such foreign key, plus restaurant-scoped child queries inside `supplier_portal`) with a regression test now in `npm run verify:rls`. Every automated test I had passed while the hole was open; only reading the policies like an attacker found it. That is the strongest evidence for this article's own thesis — automated tests prove what you thought to attack, and adversarial review finds the rest.

I designed the row-level security first and I would do that again — retrofitting RLS is misery. What I'd change: I scoped fuzzy line-item matching (invoice lines say `CHICKEN BRST BNLS SKLS 10#`; your catalog says "Chicken Breast Boneless Skinless") as an embedding problem, then discovered pg_trgm similarity in Postgres solves it in one query with an inspectable score stored on every line. The simpler tool was better *because* it is inspectable: a match you cannot explain is a match you cannot trust. Two best bugs only surfaced in the live pipeline: pg_trgm scores the abbreviation `BRST` against `breast` at 0.325 — under any sane threshold — because food-service shorthand shares almost no trigrams with the words it abbreviates (the fix was normalizing both sides through the same expansion, not lowering the bar); and Postgres checks schema USAGE before function EXECUTE, a permission layer my integration tests swore was fine until I stopped swallowing the RPC error. If your pipeline can fail silently, it will.

## Commercial potential & unit economics

The buyer is specific. There are 500,000+ independent US restaurants spending $250k–$400k a year on food suppliers — too small for $350–$600/mo enterprise restaurant ERPs, and exposed to unchecked price creep, shrinkflation, duplicates, and line-extension math errors. Invoice audits consistently find overcharges on a large share of invoices, but they typically amount to roughly 1–1.5% of invoice dollars — the 3–5% figure is the upper-end claim of vendor marketing, not a measured baseline. The math is still brutal in the right direction. A typical restaurant uploads ~40 supplier invoices a month; at ~$0.002–$0.005 per Nova 2 Lite multimodal call (5.3 s observed live end-to-end on production), marginal AI cost is **~$0.08–$0.20 per restaurant per month**. Priced at **$79–$99/month per location**, BlastGuard runs >98% gross margin and pays for itself on the first caught overcharge.

Distribution is built in, not bolted on. Every zero-login supplier portal link (`/d/[token]`) puts BlastGuard in front of distributors and accounting teams with zero onboarding friction, and the authenticated `/app` workspace already ships the full commercial loop — contract catalog, live PDF/image upload, an inspectable `match_score` on every line, one-click dispute and share link, a hash-chained thread neither party can rewrite, and the RLS-sandboxed copilot. That is a product a restaurant can adopt on Monday, not a demo.

The incumbents — MarginEdge, xtraCHEF (Toast), Ottimate — are capable but priced and deployed like ERP modules: **$250–$500/month per location** and weeks of POS and accounting integration before the first recovered dollar. BlastGuard takes the wedge they cannot: **$79–$99/month**, value in the first **5–10 seconds on invoice #1**, zero POS hookup, no accounting migration, no onboarding call. The same two things that make it cheap to run make it hard to copy — a viral zero-login dispute portal that markets the product to distributors for free, and a security moat where the database itself, not a prompt, sandboxes the AI copilot under Postgres row-level security.

## Cost to run

Everything sits on the Amplify free tier: hosting, the managed Postgres, and auth. Observed Amplify Gen 3 usage this month is `3.49` BCU-hours on the Basic free tier (measured 2026-12-13) — the whole build fit inside the free allowance. The marginal cost per invoice is one Nova 2 Lite multimodal call — roughly $0.002–0.005 at current Bedrock pricing — plus negligible storage. A per-tenant daily cost ceiling lives in Postgres itself, enforced atomically by the `consume_budget` RPC (`service_role` only): 50 extractions + 150 copilot answers per restaurant per day, with a **global daily circuit breaker on top** (250 extractions + 800 copilot answers across *all* tenants, taken under an advisory transaction lock) so a traffic spike degrades gracefully instead of becoming a bill. Total observed AWS spend during the entire build, including dozens of test extractions and copilot attacks fired at production: under one dollar.

## Built with the AWS Agent Toolkit

The whole build used the toolkit's `aws-amplify` skill — installed-skills proof:

```
$ aws agent-toolkit list-installed-skills
{
    "skills": [
        {
            "agent": "Universal (Codex, Devin, Gemini CLI, OpenCode, Windsurf)",
            "name": "aws-amplify",
            "path": "/home/backlog/.agents/skills/aws-amplify/SKILL.md"
        }
    ]
}
```

The full install transcript and the reference-by-reference usage map are in `docs/agent-toolkit-proof.md`.

## Links

- **Live app:** https://blastguard.amplify.app
- **Source (MIT):** https://github.com/armageden/blastguard
- **Demo video:** [URL after upload]

Built for the AWS Amplify your Ideas Competition with the AWS Agent Toolkit `aws-amplify` skill. #commercial-potential
