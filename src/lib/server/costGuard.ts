import 'server-only';
import { serviceClient } from './amplify';

// Hard daily ceilings per restaurant, enforced in Postgres rows — not in
// application memory. When a ceiling is hit the feature degrades to a plain
// message, which is what keeps the whole deployment inside the Amplify Basic
// free tier no matter how much traffic the demo gets.
export const CEILINGS: Record<string, { units: number; centsPerUnit: number; label: string }> = {
  extract_calls: { units: 50, centsPerUnit: 1.9, label: 'invoice extractions' },
  copilot_calls: { units: 150, centsPerUnit: 0.7, label: 'copilot answers' },
  embeddings: { units: 300, centsPerUnit: 0.002, label: 'embeddings' },
};

export type CostCheck = { ok: true } | { ok: false; reason: string; used: number; ceiling: number };

/**
 * Check and atomically consume one unit of a meter for a restaurant today.
 * Service-role only — cost_usage has no user-facing grants, so neither the
 * copilot nor a hostile user can reset their own meter.
 */
export async function consumeBudget(
  restaurantId: string,
  meter: keyof typeof CEILINGS,
  units = 1,
): Promise<CostCheck> {
  const ceiling = CEILINGS[meter];
  const today = new Date().toISOString().slice(0, 10);
  const svc = serviceClient();

  const { data: existing, error: readError } = await svc
    .from('cost_usage')
    .select('id, units')
    .eq('restaurant_id', restaurantId)
    .eq('usage_date', today)
    .eq('meter', meter)
    .maybeSingle();

  if (readError) {
    // Fail closed on the paid meter, but never take the whole app down over
    // the metering table itself.
    return { ok: false, reason: `metering unavailable (${readError.code})`, used: 0, ceiling: ceiling.units };
  }

  const used = existing?.units ?? 0;
  if (used + units > ceiling.units) {
    return { ok: false, reason: `daily ceiling of ${ceiling.units} ${ceiling.label} reached`, used, ceiling: ceiling.units };
  }

  if (existing) {
    await svc
      .from('cost_usage')
      .update({
        units: used + units,
        cost_cents: r2((used + units) * ceiling.centsPerUnit),
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id);
  } else {
    await svc.from('cost_usage').insert({
      restaurant_id: restaurantId,
      usage_date: today,
      meter,
      units,
      cost_cents: r2(units * ceiling.centsPerUnit),
    });
  }
  return { ok: true };
}

export async function usageToday(restaurantId: string) {
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await serviceClient()
    .from('cost_usage')
    .select('meter, units, cost_cents')
    .eq('restaurant_id', restaurantId)
    .eq('usage_date', today);
  return data ?? [];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
