'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { backend } from '@/lib/browser';
import { InvoiceView, type InvoiceViewData } from '@/components/invoice-view';
import { DemoNav } from '../../page';

// The public demo reads the invoice through the fixed-shape demo_invoice
// SECURITY DEFINER window (anon can reach nothing else); the rendering is the
// shared InvoiceView so the demo and the signed-in ledger look identical.
export function InvoiceDetail() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<InvoiceViewData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { data: d, error: e } = await backend().rpc('demo_invoice', { p_invoice: params.id });
      if (e) setError(e.message);
      else if (!d) setError('invoice not found');
      else setData(d as InvoiceViewData);
    })();
  }, [params.id]);

  if (error) return <div className="max-w-6xl mx-auto px-6 py-20 text-alarm font-mono text-sm">{error}</div>;
  if (!data) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-20">
        <div className="font-mono text-sm text-bone-faint pulse-warn">reading invoice…</div>
      </div>
    );
  }

  return <InvoiceView data={data} backHref="/demo" nav={<DemoNav active="dashboard" />} />;
}
