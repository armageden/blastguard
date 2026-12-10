import 'server-only';
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';

/**
 * Two pinned Bedrock integrations, server-side only:
 *  - `nova`  → inference profile for Nova 2 Lite (extraction + copilot).
 *    Vars: BEDROCK_REGION / BEDROCK_MODEL_ID.
 *  - `embed` → Titan Embed v2, prefixed. Vars: EMBED_BEDROCK_REGION /
 *    EMBED_BEDROCK_MODEL_ID.
 * Credentials come from the deployment's own role — no keys in env vars —
 * and each integration's IAM scope is pinned to exactly one model.
 * Local fallbacks exist so `next build` and tests never explode when the
 * integration variables are absent.
 */
const region = process.env.BEDROCK_REGION ?? process.env.AWS_REGION ?? 'us-east-1';

export const bedrock = createAmazonBedrock({
  region,
  credentialProvider: fromNodeProviderChain(),
});

export const NOVA_MODEL = process.env.BEDROCK_MODEL_ID ?? 'us.amazon.nova-2-lite-v1:0';
export const EMBED_MODEL = process.env.EMBED_BEDROCK_MODEL_ID ?? 'amazon.titan-embed-text-v2:0';

export function novaLite() {
  return bedrock(NOVA_MODEL);
}

export function embedModel() {
  return bedrock.textEmbeddingModel(EMBED_MODEL);
}
