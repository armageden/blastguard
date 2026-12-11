# AWS Builder Center article — FINAL (video link is the only remaining placeholder)

**Title:** I taught a database to distrust my AI copilot — and built a margin-recovery tool for independent restaurants on AWS Amplify

**Category:** #commercial-potential

---

Independent restaurants run on margins so thin that a 3% leak in food cost is the difference between a good year and a closed sign. The leak is not exotic: supplier prices creep upward a nickel at a time, cases quietly shrink from 10 lb to 8 lb at the same case price, invoices arrive twice and get paid twice, and the printed arithmetic is occasionally wrong — always in the supplier's favor, because errors that lose the supplier money get caught by their own billing system. A 90-seat restaurant might spend $300,000 a year with suppliers and reconcile essentially none of it, because reconciliation is tedious and the owner is also the chef, the HR department, and the plumber.

I built **BlastGuard** to close that leak, and I built it on AWS Amplify's new Gen 3 platform. You upload an invoice — a PDF or a phone photo of a paper bill — and within seconds you get every anomaly priced to the cent, with the evidence to dispute it: which line, what the contract price was, what the trailing average was, exactly how many dollars. Disputes bundle into evidence packets a supplier can open through a zero-login link that can read exactly one dispute and nothing else.

## The "aha" moment

Halfway through the build I was wiring up the natural-language copilot — ask questions about your invoice data in plain English — and I realized I was building the same security theater as everyone else. The standard architecture is: the copilot holds a service credential that can read everything, and a system prompt that begs it not to. The prompt is not a wall. Prompt injection is not a hypothetical; it is a Tuesday.

The aha: **in Amplify Gen 3, the Data API already executes every query as the caller.** Row-level security in Postgres decides which rows exist for a given JWT — or for the anonymous publishable key. So instead of giving the copilot my keys and asking it to behave, I gave it nothing. Its generated SQL is validated (one read-only SELECT against one flat pre-joined table), written to an audit table by the service role *before* execution — the copilot itself has no INSERT permission on that table, so it cannot erase evidence of its own attacks — and then executed with the caller's own credentials. The blast radius of a fully compromised copilot is the rows the caller can already see, which for an anonymous attacker is zero. The demo ships with a public attack sandbox: preset injection attacks you can fire at the live copilot and watch die, first at the validator and then — for the ones crafted to pass validation — at Postgres itself. Watching a database refuse an AI is strangely satisfying.

## A tip for the community

Multimodal extraction models will cheerfully "fix" your documents. When Nova 2 Lite reads an invoice whose printed extension disagrees with quantity times price, its instinct is to repair the arithmetic — but the arithmetic *is the evidence*. The fix is in the prompt and in the validation: instruct the model to transcribe, never reconcile, then verify deterministically — a plain TypeScript pass recomputes `qty × unit_price` for every line and flags any printed extension that disagrees by $0.02 or more. No re-reading, no repair; the model reads, arithmetic decides. And more broadly: everything a model produces should be treated as untrusted input to a deterministic system that can be unit-tested. My detection engine is pure arithmetic — no LLM judgment anywhere in the verdict path — and its eval harness (`npm run eval`) replays a planted corpus of twelve invoices through the same functions the server runs and verifies all five detectors: 11 planted flags, a `price_creep` positive case, and 3 tricky negatives, at 100% precision and recall with every flag exact to the cent, and the negatives (a price *drop*, a sub-threshold wiggle, an invoice already at contract prices) staying silent. If you cannot benchmark it, you cannot demo it with confidence.

## What I'd do differently

I designed the row-level security first and I would do that again — retrofitting RLS is misery. What I'd change: I initially scoped the fuzzy line-item matching (invoice lines say `CHICKEN BRST BNLS SKLS 10#`; your catalog says "Chicken Breast Boneless Skinless") as an embedding problem, then discovered pg_trgm similarity in Postgres solves it in one query with an inspectable score stored on every line. The simpler tool was better *because* it is inspectable: a match you cannot explain is a match you cannot trust. I also wish I had generated my synthetic invoice PDFs earlier — extraction quality against realistic print is a different beast than extraction quality against text you made up in your head. Two of my best bugs only surfaced in the live pipeline: pg_trgm scores the abbreviation `BRST` against `breast` at 0.325 — under any sane threshold — because food-service shorthand shares almost no trigrams with the words it abbreviates (the fix was normalizing both sides through the same expansion, not lowering the bar). And Postgres checks schema USAGE before function EXECUTE, a permission layer my integration tests swore was fine until I stopped swallowing the RPC error. If your pipeline can fail silently, it will.

## Cost to run

Everything sits on the Amplify free tier: hosting, the managed Postgres, and auth. The marginal cost per invoice is one Nova 2 Lite multimodal call — roughly $0.002–0.005 at current Bedrock pricing — plus negligible storage. A per-tenant daily cost ceiling lives in Postgres itself (a table with no grants for any user role, so a compromised session cannot reset its own meter), which means a traffic spike degrades gracefully instead of becoming a bill. Total observed AWS spend during the entire build, including dozens of test extractions and copilot attacks fired at production: under one dollar.

## Links

- **Live app:** https://blastguard.amplify.app
- **Source (MIT):** https://github.com/armageden/blastguard
- **Demo video:** [URL after upload]

Built for the AWS Amplify your Ideas Competition with the AWS Agent Toolkit `aws-amplify` skill. #commercial-potential
