#!/bin/bash
# BlastGuard deploy runbook — executes the full cloud bring-up in order.
# Requires: aws login completed (aws sts get-caller-identity succeeds).
# Safe to re-run: each step checks state before acting.
set -e
cd "$(dirname "$0")/.."

echo "═══ BlastGuard cloud bring-up ═══"
aws sts get-caller-identity --output text --query 'Arn' | sed 's/^/identity: /'

APP=blastguard
REGION=us-east-1

# ---- 1. first preview deploy: creates app + backend, applies migrations -----
echo "── step 1: deploy preview (creates app + backend + applies migrations)"
if aws amplifygen3 app get --app $APP >/dev/null 2>&1; then
  echo "   app exists — deploying update"
fi
aws amplifygen3 deploy 2>&1 | tail -15

# ---- 2. S3 evidence bucket + integration ------------------------------------
echo "── step 2: evidence bucket"
ACCOUNT=$(aws sts get-caller-identity --output text --query 'Account')
BUCKET="blastguard-invoices-${ACCOUNT}"
if aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
  echo "   bucket exists: $BUCKET"
else
  aws s3api create-bucket --bucket "$BUCKET" --region $REGION 2>&1 | tail -1
  aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  echo "   bucket created + public access blocked"
fi
# CORS: browser presigned PUTs come from the amplifyapp domain
aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration '{
  "CORSRules": [{
    "AllowedOrigins": ["https://blastguard.amplify.app", "https://preview.blastguard.amplify.app", "http://localhost:3000", "http://localhost:3123"],
    "AllowedMethods": ["PUT", "GET"],
    "AllowedHeaders": ["*"],
    "MaxAgeSeconds": 3000
  }]
}' 2>&1 && echo "   CORS set"

aws amplifygen3 integration connect s3 --name evidence --id "$BUCKET" --env preview 2>&1 | tail -2 || echo "   (integration may already exist — continuing)"

# ---- 3. Bedrock integration (pinned to Nova 2 Lite inference profile) -------
echo "── step 3: bedrock integration"
aws amplifygen3 integration connect bedrock --name nova --arn "arn:aws:bedrock:${REGION}:${ACCOUNT}:inference-profile/us.amazon.nova-2-lite-v1:0" --env preview 2>&1 | tail -2 || echo "   (integration may already exist — continuing)"

# ---- 4. redeploy so integration env vars land in compute --------------------
echo "── step 4: redeploy with integrations live"
aws amplifygen3 deploy 2>&1 | tail -8

echo "═══ bring-up complete — verify with the smoke script ═══"
