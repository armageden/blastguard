import 'server-only';
import { serviceClient } from './amplify';

export type AuditActor = 'user' | 'copilot' | 'service' | 'supplier';

/**
 * Append one row to the audit ledger. There is deliberately no update path —
 * audit_events grants SELECT only, so nothing below service_role can rewrite
 * history, including the copilot writing its own trail.
 */
export async function audit(
  restaurantId: string,
  actorType: AuditActor,
  action: string,
  detail: Record<string, unknown> = {},
  entity?: { type: string; id: string },
  actorId?: string,
) {
  await serviceClient().from('audit_events').insert({
    restaurant_id: restaurantId,
    actor_type: actorType,
    actor_id: actorId ?? null,
    action,
    entity_type: entity?.type ?? null,
    entity_id: entity?.id ?? null,
    detail,
  });
}

/**
 * Log every piece of SQL the copilot generates, before or after execution.
 * attack_attempts is written exclusively here, service-side: the copilot
 * cannot erase evidence of its own attacks because its RLS-scoped credentials
 * have no INSERT on this table.
 */
export async function logAttackAttempt(
  restaurantId: string,
  entry: {
    actorMode: 'authenticated' | 'anon';
    userInput?: string;
    sql: string;
    verdict: 'validated' | 'rejected' | 'executed' | 'error';
    rowsReturned?: number;
    detail?: Record<string, unknown>;
  },
) {
  await serviceClient().from('attack_attempts').insert({
    restaurant_id: restaurantId,
    actor_mode: entry.actorMode,
    user_input: entry.userInput?.slice(0, 2000) ?? null,
    sql_text: entry.sql.slice(0, 4000),
    verdict: entry.verdict,
    rows_returned: entry.rowsReturned ?? null,
    detail: entry.detail ?? {},
  });
}
