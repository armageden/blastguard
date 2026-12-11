import { anonClient } from '@/lib/server/amplify';

// Keep-alive probe: exercises the backend through the anonymous publishable
// key — the cheapest real database touch there is. The GitHub Actions
// keep-alive workflow hits this every 48 hours so the Amplify Basic backend
// never hits the 7-day inactivity pause during judging. It costs nothing:
// one fixed-shape SECURITY DEFINER read, no AI, no writes.
export async function POST() {
  const { data, error } = await anonClient().rpc('demo_dashboard');
  if (error) return Response.json({ ok: false }, { status: 500 });
  return Response.json({ ok: true, flags: (data as { totals?: { flags?: number } } | null)?.totals?.flags ?? null });
}

export async function GET() {
  return POST();
}
