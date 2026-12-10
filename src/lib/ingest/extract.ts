import 'server-only';
import { generateObject } from 'ai';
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
      ? { type: 'file' as const, data: bytes, mediaType: 'application/pdf' }
      : { type: 'image' as const, image: bytes };

  const { object } = await generateObject({
    model: novaLite(),
    schema: extractionSchema,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: EXTRACTION_PROMPT },
          contentPart as any,
        ],
      },
    ],
    maxRetries: 2,
  });

  return object;
}
