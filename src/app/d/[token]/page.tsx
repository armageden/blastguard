import { Suspense } from 'react';
import { SupplierPortal } from './portal-client';

// runtime params + client-side data: the client component streams in behind
// this boundary instead of prerendering.
export const instant = false;

export default function Page() {
  return (
    <Suspense fallback={<div className="max-w-6xl mx-auto px-6 py-20 font-mono text-sm text-bone-faint">loading…</div>}>
      <SupplierPortal />
    </Suspense>
  );
}
