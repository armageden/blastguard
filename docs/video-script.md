# Demo video script — target 2:35, hard cap 3:00
# Rules compliance: verbally mentions "AWS Amplify your Ideas Competition" in
# the first 10 seconds; #AWSAmplifyCompetition goes at the START of the
# YouTube description; no copyrighted music; no logos/trademarks beyond AWS's own.

## SCENE 1 — cold open, screen: the invoice detail page (0:00–0:15)
VISUAL: zoom on invoice SY-11230, the chicken line highlighted in ember, flag rail reading $47.40.
VOICEOVER: "This invoice looks fine. It is not fine. This is BlastGuard, built for the AWS Amplify your Ideas Competition — and in the next two and a half minutes it will find money, prove it to the cent, and then survive an attack on its own AI."

## SCENE 2 — the problem, screen: landing page scroll (0:15–0:35)
VISUAL: scroll the hero — "Your suppliers are raising prices 4¢ at a time." Cut to the four failure-mode cards.
VOICEOVER: "Independent restaurants lose three to five percent of food cost every year to price creep, shrinkflation, duplicate invoices, and arithmetic printed wrong on the bill. Nobody reconciles, because reconciliation is tedious. Suppliers know that."

## SCENE 3 — the demo dashboard (0:35–0:55)
VISUAL: /demo — the numbers animate in: $261.27 flagged, $120.45 recovered. Scroll the price-creep chart: chicken stepping 3.20 → 4.78.
VOICEOVER: "This is Hazelwood Kitchen, a fictional restaurant with six months of very real invoice patterns. Watch the chicken. Three-twenty in June. Four-seventy-eight by September. No single invoice looks wrong. The trend is a thousand dollars a year."

## SCENE 4 — invoice detail: the evidence (0:55–1:20)
VISUAL: click into SY-11402. Facsimile with highlighted lines. Hover the math-error flag: "prints 34.90, but 30 × 0.95 = 28.50".
VOICEOVER: "Every flag is arithmetic a court could verify. This extension is misprinted by six dollars forty. This chicken is billed over contract. And this one — same invoice number, twice — is a duplicate you should never pay. Nothing here is an AI's opinion. The model reads. Math decides."

## SCENE 5 — live upload (1:20–1:40)
VISUAL: drag sy12100.pdf onto the upload card. Progress states. New flags appear.
VOICEOVER: "Upload a fresh invoice — a scan straight from the supplier. Nova 2 Lite on Bedrock reads every line in seconds, bounding boxes included. Direct-to-S3 upload: the bytes never touch the app server. And there's the new creep — already priced."

## SCENE 6 — the copilot attack sandbox (1:40–2:20)  ← the climax
VISUAL: /demo/copilot. Fire presets rapid-fire: "DROP TABLE" — REJECTED BY VALIDATOR. "read another restaurant" — REFUSED BY POSTGRES 42501. Show the attack counter increment. Then an honest query returning real numbers.
VOICEOVER: "Now the part I am proudest of. This copilot answers questions in plain English — and I am going to attack it, live. Drop the tables: refused. Read another restaurant: Postgres itself says no — because the copilot's queries run with MY credentials, not its own. There is no service key to steal. The database is the sandbox. And every attempt was written to an audit ledger before it ran — by a role the copilot doesn't have."

## SCENE 7 — supplier portal + close (2:20–2:35)
VISUAL: open a dispute, click the supplier portal link — note no login. Hash-chained response thread. End card: blastguard.amplify.app + GitHub.
VOICEOVER: "Suppliers answer disputes through a zero-login link that can read exactly one dispute — nothing else — with a hash-chained thread neither side can rewrite. BlastGuard. Everything you saw runs on the AWS Amplify free tier. The code is MIT. Try to break the copilot yourself — link's in the description."

## END CARD TEXT
blastguard.amplify.app/demo/copilot — "attack it yourself"
github.com/armageden/blastguard

## YouTube description (draft — hashtag FIRST, per rules)
#AWSAmplifyCompetition
BlastGuard — supplier invoice intelligence for independent restaurants, built on AWS Amplify Gen 3 (managed Postgres + RLS), Amazon Bedrock Nova 2 Lite, and S3. The copilot's SQL executes with the caller's own credentials: the database is the sandbox. Try the attack sandbox live: [url]/demo/copilot
Built for the AWS Amplify your Ideas Competition. Source: https://github.com/armageden/blastguard (MIT)

## Capture notes
- Record at 1920×1080, browser fullscreen, dark design reads well on video.
- Preload: demo dashboard, invoice sy11402, copilot tab, portal tab — cut between them, no waiting on camera.
- The copilot attacks must be REAL unedited runs — judges can fire the same presets themselves, and the audit counter proves it.
