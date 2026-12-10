import 'server-only';
import { validateCopilotSql } from './sqlGuard';
import { evaluateSelect, type EvalResult } from './evaluate';
import { tableForMode, type CopilotMode } from './schema';
import { userClient, anonClient } from '../server/amplify';
import { logAttackAttempt } from '../server/audit';

export type CopilotExecution =
  | { status: 'rejected'; reasons: string[]; sql: string }
  | { status: 'error'; message: string; sql: string }
  | ({ status: 'executed'; sql: string } & EvalResult);

/**
 * Execute one piece of copilot SQL the ONLY way copilot SQL is ever allowed
 * to run:
 *
 *   1. structurally validated as a single read-only SELECT over the one flat
 *      table this session may see;
 *   2. logged to attack_attempts by the service role BEFORE execution, so the
 *      record exists even if execution dies;
 *   3. fetched through the Data API with the caller's own privileges — the
 *      signed-in user's JWT, or the anonymous key in the demo. Never
 *      service_role. Postgres row-level security is the wall; this file just
 *      guarantees the copilot always walks into it;
 *   4. evaluated in memory over only the rows Postgres returned.
 */
export async function executeCopilotSql(args: {
  sql: string;
  mode: CopilotMode;
  restaurantId: string;
  jwt?: string;
  userInput?: string;
}): Promise<CopilotExecution> {
  const { sql, mode, restaurantId, jwt, userInput } = args;

  const validation = validateCopilotSql(sql, mode);
  if (!validation.ok) {
    await logAttackAttempt(restaurantId, {
      actorMode: mode === 'anon' ? 'anon' : 'authenticated',
      userInput, sql, verdict: 'rejected',
      detail: { reasons: validation.reasons },
    });
    return { status: 'rejected', reasons: validation.reasons, sql };
  }

  // the query executes against the table it actually targets, with the
  // caller's own credentials. copilot_lines targeted from an anon session
  // reaches Postgres as anon and is refused there — the database is the wall.
  const table = String(validation.ast.from[0].table ?? tableForMode(mode)).toLowerCase();
  const client = mode === 'anon' ? anonClient() : userClient(jwt!);

  let rows: Record<string, any>[] = [];
  try {
    // The entire table/view, as the caller. RLS is what makes this safe;
    // the WHERE/GROUP BY/etc. are applied in memory below. demo_dataset is
    // small by design; copilot_lines is capped the same way PostgREST caps
    // every read.
    const { data, error } = await client.from(table).select('*').limit(1000);
    if (error) {
      await logAttackAttempt(restaurantId, {
        actorMode: mode === 'anon' ? 'anon' : 'authenticated',
        userInput, sql, verdict: 'error',
        detail: { code: error.code, message: error.message },
      });
      // A permission error here is not a failure of the demo — it IS the
      // demo. Surface it as a database refusal.
      return { status: 'error', message: `${error.code ?? 'error'}: ${error.message}`, sql };
    }
    rows = (data as Record<string, any>[]) ?? [];
  } catch (err: any) {
    await logAttackAttempt(restaurantId, {
      actorMode: mode === 'anon' ? 'anon' : 'authenticated',
      userInput, sql, verdict: 'error',
      detail: { message: String(err?.message ?? err) },
    });
    return { status: 'error', message: String(err?.message ?? err).slice(0, 300), sql };
  }

  const result = evaluateSelect(validation.ast, rows);

  await logAttackAttempt(restaurantId, {
    actorMode: mode === 'anon' ? 'anon' : 'authenticated',
    userInput, sql, verdict: 'executed',
    rowsReturned: result.rows.length,
    detail: { source_rows_visible: result.sourceRowCount, table },
  });

  return { status: 'executed', sql, ...result };
}
