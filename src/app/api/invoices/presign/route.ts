import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { resolveActor } from '@/lib/server/amplify';
import { firstRestaurantFor, demoRestaurantId } from '@/lib/server/tenancy';

const ALLOWED = new Set(['application/pdf', 'image/png', 'image/jpeg']);
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Mint a presigned PUT URL so the browser uploads the invoice straight to S3 —
 * the app's compute never sees the bytes, which is how large scans sidestep
 * the 6 MB request-body cap entirely.
 */
export async function POST(request: Request) {
  const actor = await resolveActor(request);
  const { mime, size } = await request.json().catch(() => ({}));

  if (!mime || !ALLOWED.has(mime)) {
    return Response.json({ error: 'invoices must be PDF, PNG or JPEG' }, { status: 400 });
  }
  if (!size || size > MAX_BYTES) {
    return Response.json({ error: 'invoice too large (8 MB maximum)' }, { status: 413 });
  }
  if (!process.env.BUCKET_NAME) {
    return Response.json({ error: 'storage not connected' }, { status: 503 });
  }

  // ownership: signed-in users upload into their own restaurant's prefix;
  // the anonymous live-audit uploads into the demo restaurant's quarantine
  // prefix. Either way the key is server-minted — never the client's name.
  let restaurantId: string;
  if (actor.kind === 'user') {
    const restaurant = await firstRestaurantFor(actor.jwt);
    if (!restaurant) return Response.json({ error: 'no restaurant — finish setup first' }, { status: 403 });
    restaurantId = restaurant;
  } else {
    restaurantId = await demoRestaurantId();
  }

  const key = `invoices/${restaurantId}/${crypto.randomUUID()}`;
  const url = await getSignedUrl(
    new S3Client({ region: process.env.BUCKET_REGION ?? 'us-east-1' }),
    new PutObjectCommand({ Bucket: process.env.BUCKET_NAME, Key: key, ContentType: mime }),
    { expiresIn: 300 },
  );

  return Response.json({ url, key, restaurantId });
}
