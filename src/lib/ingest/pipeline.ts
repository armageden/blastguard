import 'server-only';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { serviceClient } from '../server/amplify';
import { extractInvoice } from './extract';
import { reconcileInvoice } from './reconcile';
import { consumeBudget } from '../server/costGuard';
import { audit } from '../server/audit';

function s3() {
  return new S3Client({ region: process.env.BUCKET_REGION ?? process.env.AWS_REGION ?? 'us-east-1' });
}

export type PipelineResult =
  | { ok: true; invoiceId: string; lines: number; flags: number; recoverable: number }
  | { ok: false; stage: string; message: string };

/**
 * The full ingest pipeline for one uploaded invoice, run synchronously inside
 * the request that triggered it (Amplify has no background execution; the
 * pipeline is sized to fit the 60s compute ceiling: one Nova call plus
 * deterministic reconciliation).
 *
 * Stages are idempotent: re-running a job that died mid-flight resumes
 * instead of duplicating lines or flags.
 */
export async function processInvoice(invoiceId: string): Promise<PipelineResult> {
  const svc = serviceClient();

  const { data: invoice, error } = await svc
    .from('invoices')
    .select('id, restaurant_id, file_key, file_mime, status')
    .eq('id', invoiceId)
    .single();
  if (error || !invoice) return { ok: false, stage: 'load', message: error?.message ?? 'invoice missing' };

  const restaurantId = invoice.restaurant_id as string;

  try {
    // ---- extract (skipped when lines already exist: resume) ---------------
    const { count } = await svc
      .from('invoice_lines')
      .select('id', { count: 'exact', head: true })
      .eq('invoice_id', invoiceId);

    if (!count) {
      await svc.from('invoices').update({ status: 'extracting', updated_at: new Date().toISOString() }).eq('id', invoiceId);

      const budget = await consumeBudget(restaurantId, 'extract_calls');
      if (!budget.ok) {
        await svc.from('invoices').update({ status: 'error', error_message: budget.reason, updated_at: new Date().toISOString() }).eq('id', invoiceId);
        return { ok: false, stage: 'budget', message: budget.reason };
      }

      if (!process.env.BUCKET_NAME) {
        throw new Error('storage integration is not connected (BUCKET_NAME missing)');
      }
      const obj = await s3().send(new GetObjectCommand({ Bucket: process.env.BUCKET_NAME, Key: invoice.file_key }));
      const bytes = new Uint8Array(await obj.Body!.transformToByteArray());

      const extraction = await extractInvoice({ bytes, mime: invoice.file_mime ?? 'application/pdf' });

      const lineRows = extraction.lines.map((l) => ({
        invoice_id: invoiceId,
        restaurant_id: restaurantId,
        line_number: l.line_number,
        raw_description: l.description,
        quantity: l.quantity,
        unit: l.unit,
        unit_price: l.unit_price,
        extended: l.extended,
        pack_size: l.pack_size,
        pack_unit: l.pack_unit,
        bbox: l.bbox,
      }));
      if (lineRows.length) {
        const { error: lineErr } = await svc.from('invoice_lines').insert(lineRows);
        if (lineErr) throw new Error(`line insert: ${lineErr.message}`);
      }

      // supplier matching by name — attach existing supplier or leave null
      let supplierId: string | null = null;
      if (extraction.supplier_name) {
        const normalized = extraction.supplier_name.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
        const { data: suppliers } = await svc
          .from('suppliers')
          .select('id, normalized_name')
          .eq('restaurant_id', restaurantId);
        const hit = (suppliers ?? []).find((s: any) => s.normalized_name === normalized)
          ?? (suppliers ?? []).find((s: any) => normalized.includes(s.normalized_name) || s.normalized_name.includes(normalized));
        supplierId = hit?.id ?? null;
      }

      await svc
        .from('invoices')
        .update({
          status: 'extracted',
          supplier_id: supplierId,
          invoice_number: extraction.invoice_number,
          invoice_date: extraction.invoice_date,
          subtotal: extraction.subtotal,
          tax: extraction.tax,
          total: extraction.total,
          extraction: extraction as any,
          extraction_confidence: extraction.confidence,
          updated_at: new Date().toISOString(),
        })
        .eq('id', invoiceId);
    }

    // ---- reconcile -----------------------------------------------------------
    await svc.from('invoices').update({ status: 'analyzing', updated_at: new Date().toISOString() }).eq('id', invoiceId);
    const { flags, amount } = await reconcileInvoice(invoiceId);

    const { count: lineCount } = await svc
      .from('invoice_lines')
      .select('id', { count: 'exact', head: true })
      .eq('invoice_id', invoiceId);

    await audit(restaurantId, 'service', 'pipeline_completed', {
      lines: lineCount ?? 0, flags, recoverable: amount,
    }, { type: 'invoice', id: invoiceId });

    return { ok: true, invoiceId, lines: lineCount ?? 0, flags, recoverable: amount };
  } catch (err: any) {
    const message = String(err?.message ?? err).slice(0, 400);
    await svc
      .from('invoices')
      .update({ status: 'error', error_message: message, updated_at: new Date().toISOString() })
      .eq('id', invoiceId);
    await audit(restaurantId, 'service', 'pipeline_error', { message }, { type: 'invoice', id: invoiceId });
    return { ok: false, stage: 'pipeline', message };
  }
}
