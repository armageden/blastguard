import 'server-only';
import { z } from 'zod';

/**
 * What extraction must produce. bounding boxes are normalized 0..1 in the
 * page they appear on; they are stored on `invoice_lines.bbox` alongside each
 * extracted line. The invoice viewer renders a structured line-by-line paper
 * facsimile with clickable flag evidence — it does not paint a bounding-box
 * overlay onto the original PDF.
 */
export const extractionSchema = z.object({
  supplier_name: z.string().nullable(),
  invoice_number: z.string().nullable(),
  invoice_date: z.string().nullable().describe('ISO date YYYY-MM-DD'),
  subtotal: z.number().nullable(),
  tax: z.number().nullable(),
  total: z.number().nullable(),
  confidence: z.number().min(0).max(1),
  lines: z.array(
    z.object({
      line_number: z.number().int(),
      description: z.string(),
      quantity: z.number().nullable(),
      unit: z.string().nullable().describe('lb, ea, case, can, roll, L, oz, etc.'),
      unit_price: z.number().nullable(),
      extended: z.number().nullable(),
      pack_size: z.number().nullable().describe('units per case/pack when the line sells a case, else null'),
      pack_unit: z.string().nullable(),
      bbox: z
        .object({
          page: z.number().int().min(1),
          x: z.number().min(0).max(1),
          y: z.number().min(0).max(1),
          w: z.number().min(0).max(1),
          h: z.number().min(0).max(1),
        })
        .nullable(),
    }),
  ),
});

export type Extraction = z.infer<typeof extractionSchema>;

export const EXTRACTION_PROMPT = `You are reading a supplier invoice for a restaurant. Extract every line item exactly as printed.

Rules that matter more than anything else:
- extended is the dollar amount PRINTED at the end of the line, even when it does not equal quantity × unit price. Never "fix" the invoice's arithmetic — the whole point is catching its mistakes.
- unit is the unit being priced (lb, ea, case, can, roll, L, oz). When the line sells a CASE, put the count of base units in the case into pack_size and the base unit into pack_unit (e.g. a 10 lb case of chicken: unit="case", pack_size=10, pack_unit="lb").
- bbox: the tight bounding box of this line on the page, normalized 0..1 relative to page width/height. page is 1-based.
- invoice_date as YYYY-MM-DD. If the invoice shows no date, null.
- confidence: your honest 0..1 confidence in the overall extraction.

Return only the structured object.`;
