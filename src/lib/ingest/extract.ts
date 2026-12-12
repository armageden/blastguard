import 'server-only';
import { generateObject, NoObjectGeneratedError } from 'ai';
import { novaLite } from '../server/bedrock';
import { extractionSchema, EXTRACTION_PROMPT, type Extraction } from './schema';

/**
 * Multimodal invoice extraction with Nova 2 Lite. One call, structured output,
 * honest arithmetic (the model is instructed never to repair the invoice's own
 * math — arithmetic errors are signal, not noise).
 *
 * Accepts PDF bytes directly (Nova reads PDFs) or PNG/JPEG rasters.
 */
export async function extractInvoice(args: {
  bytes: Uint8Array;
  mime: string;
}): Promise<Extraction> {
  const { bytes, mime } = args;

  const contentPart =
    mime === 'application/pdf'
      ? ({ type: 'file', data: bytes, mediaType: 'application/pdf' } as const)
      : ({ type: 'image', image: bytes } as const);

  // Nova occasionally returns a reply that does not parse into the schema
  // (NoObjectGeneratedError). That is usually a one-off sampling miss, so retry
  // exactly once before surfacing the failure.
  for (let attempt = 0; ; attempt++) {
    try {
      const { object } = await generateObject({
        model: novaLite(),
        schema: extractionSchema,
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: EXTRACTION_PROMPT }, contentPart],
          },
        ],
        maxRetries: 2,
      });

      return object;
    } catch (err) {
      if (attempt === 0 && NoObjectGeneratedError.isInstance(err)) continue;
      throw err;
    }
  }
}
