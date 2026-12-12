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
 * copilot nor a hostile user can reset their own meter. The read-and-write
 * happens inside Postgres (consume_budget), so concurrent callers can never
 * both pass the ceiling check on the same final unit.
 */
export async function consumeBudget(
  restaurantId: string,
  meter: keyof typeof CEILINGS,
  units = 1,
): Promise<CostCheck> {
  const ceiling = CEILINGS[meter];

  const { data, error } = await serviceClient().rpc('consume_budget', {
    p_restaurant: restaurantId,
    p_meter: meter,
    p_units: units,
    p_ceiling: ceiling.units,
    p_cents_per_unit: ceiling.centsPerUnit,
  });

  if (error) {
    // Fail closed on the paid meter, but never take the whole app down over
    // the metering table itself.
    return { ok: false, reason: `metering unavailable (${error.code})`, used: 0, ceiling: ceiling.units };
  }

  const result = (data ?? {}) as { ok?: boolean; used?: number; ceiling?: number; scope?: string };
  if (!result.ok) {
    if (result.scope === 'global') {
      return {
        ok: false,
        reason: `global daily safety ceiling of ${result.ceiling ?? ceiling.units} ${ceiling.label} reached`,
        used: result.used ?? 0,
        ceiling: result.ceiling ?? ceiling.units,
      };
    }
    return {
      ok: false,
      reason: `daily ceiling of ${ceiling.units} ${ceiling.label} reached`,
      used: result.used ?? 0,
      ceiling: ceiling.units,
    };
  }
  return { ok: true };
}

/**
 * Read-only budget probe for pre-checking a request BEFORE any paid work:
 * reports whether the meter still has headroom without consuming a unit.
 */
export async function checkBudgetAvailable(
  restaurantId: string,
  meter: keyof typeof CEILINGS,
): Promise<CostCheck> {
  const ceiling = CEILINGS[meter];
  const today = new Date().toISOString().slice(0, 10);

  const { data, error } = await serviceClient()
    .from('cost_usage')
    .select('units')
    .eq('restaurant_id', restaurantId)
    .eq('usage_date', today)
    .eq('meter', meter)
    .maybeSingle();

  if (error) {
    return { ok: false, reason: `metering unavailable (${error.code})`, used: 0, ceiling: ceiling.units };
  }

  const used = (data as { units?: number } | null)?.units ?? 0;
  if (used >= ceiling.units) {
    return {
      ok: false,
      reason: `daily ceiling of ${ceiling.units} ${ceiling.label} reached`,
      used,
      ceiling: ceiling.units,
    };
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

