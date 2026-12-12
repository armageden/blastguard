# Agent Toolkit proof

Requirement: proof that the `aws-amplify` skill from the AWS Agent Toolkit was installed and used to build this app.

## Installation transcript (December 11, 2026)

```
$ aws agent-toolkit add-skill --skill-name aws-amplify --agent devin --region us-east-1 --no-sign-request
Installed skill 'aws-amplify' (v3) to /home/backlog/.agents/skills/aws-amplify/
```

```
$ aws --version
aws-cli/2.43.6 (user-local install at /home/backlog/.local/bin/aws)
```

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

98 reference documents ship with the skill under
`/home/backlog/.agents/skills/aws-amplify/references/`. The deployment
history is itself proof of use: `aws amplifygen3 deployment list` shows the
exact command sequence the skill's `backend-deploy.md` prescribes —
deploy, integration add for S3 and Bedrock (the `--arn`-pinned
`us.amazon.nova-2-lite-v1:0` inference profile), redeploy — including the
lint-fix cycle (`db lint --env preview` driving migrations 08–12) that the
skill's migrations references mandate.

## Verified AWS state (live production)

The shipped stack is inspectable through the Amplify Gen 3 integration list:

- **Amazon S3** — the `evidence` bucket, added as a first-party Gen 3 storage integration; invoices upload straight to it via presigned URLs.
- **Amazon Bedrock** — the `nova` integration, `--arn`-pinned to the `us.amazon.nova-2-lite-v1:0` inference profile so extraction runs on the intended multimodal model.
- **AWS WAF** — the managed rule set is enabled on the Amplify distribution.
- **Amplify usage** — `3.49` BCU-hours consumed this month on the Amplify Basic (free) tier (measured 2026-12-13), comfortably inside the free allowance.

## How it was used in this build

The skill's references were the authoritative source for — with the file consulted in parens:

- `amplify.jsonc` deploy block for the Next.js adapter (`backend-sdk-server.md`, core docs)
- auth config semantics — every `backend.auth` block replaces defaults wholesale, so `emailAndPassword.enabled` is kept everywhere (`backend-auth-config.md`)
- browser-side sessions via `sessionStore: 'cookie'` on the Amplify client, and `createServerAuth` in API routes to read the caller's identity server-side (`backend-sdk-server.md`, `backend-sdk-client.md`)
- migrations discipline: deploy never runs `seed.sql`, so the demo dataset ships as a generated migration (`backend-migrations-seed-types.md`)
- immutable-applied-migration rules (`backend-migrations-applied.md`) + `db lint --env preview` verification
- first-party S3 + Bedrock integrations, `--arn` model pinning, presigned-upload CORS note (`integration-aws.md`)
- the 6 MB request-body cap motivating direct-to-S3 presigned uploads (`firewall.md` via integration-aws.md)
- Next.js 16 cache-components behavior (`instant = false` + Suspense wrapper for client dynamic pages) — node_modules/next/dist/docs, per the scaffold's own agent rules

The complete session transcript of the agent (Devin) following these references is the strongest evidence; this document anchors the key installs.
