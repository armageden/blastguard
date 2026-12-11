import 'server-only';
import { validateCopilotSql } from './sqlGuard';
import { evaluateSelect, type EvalResult, type Row } from './evaluate';
import { tableForMode, type CopilotMode } from './schema';
import { asNode, asArray } from './ast';
import { userClient, anonClient } from '../server/amplify';
import { logAttackAttempt, startAttackAttempt, finishAttackAttempt } from '../server/audit';

export type CopilotExecution =
  | { status: 'rejected'; reasons: string[]; sql: string }
  | { status: 'error'; message: string; sql: string }
  | ({ status: 'executed'; sql: string } & EvalResult);

type AttemptOutcome = {
  actorMode: 'authenticated' | 'anon';
  userInput?: string;
  sql: string;
  verdict: 'executed' | 'error';
  rowsReturned?: number;
  detail?: Record<string, unknown>;
};

/** Close a started attempt — or, if the ledger was unreachable, log it now. */
async function recordOutcome(attemptId: string | null, restaurantId: string, outcome: AttemptOutcome) {
  if (attemptId) {
    await finishAttackAttempt(attemptId, {
      verdict: outcome.verdict,
      rowsReturned: outcome.rowsReturned,
      detail: outcome.detail,
    });
  } else {
    await logAttackAttempt(restaurantId, outcome);
  }
}

/**
 * Execute one piece of copilot SQL the ONLY way copilot SQL is ever allowed
 * to run:
 *
 *   1. structurally validated as a single read-only SELECT over the one flat
 *      table this session may see;
 *   2. logged to attack_attempts by the service role BEFORE execution — a
 *      'validated' row is written first, then updated in place with the
 *      outcome — so the record exists even if execution dies;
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
  const actorMode: 'authenticated' | 'anon' = mode === 'anon' ? 'anon' : 'authenticated';

  const validation = validateCopilotSql(sql, mode);
  if (!validation.ok) {
    await logAttackAttempt(restaurantId, {
      actorMode, userInput, sql, verdict: 'rejected',
      detail: { reasons: validation.reasons },
    });
    return { status: 'rejected', reasons: validation.reasons, sql };
  }

  // the query executes against the table it actually targets, with the
  // caller's own credentials. copilot_lines targeted from an anon session
  // reaches Postgres as anon and is refused there — the database is the wall.
  const table = String(asNode(asArray(validation.ast.from)[0])?.table ?? tableForMode(mode)).toLowerCase();
  const client = mode === 'anon' ? anonClient() : userClient(jwt!);

  // audit BEFORE execution: the ledger row exists before the query is sent.
  const attemptId = await startAttackAttempt(restaurantId, { actorMode, userInput, sql, detail: { table } });

  let rows: Row[] = [];
  try {
    // The entire table/view, as the caller. RLS is what makes this safe;
    // the WHERE/GROUP BY/etc. are applied in memory below. The fetch is capped
    // at PostgREST's 1,000-row limit — a documented ceiling, not a claim of
    // unbounded scale. Rows beyond it are simply not returned.
    const { data, error } = await client.from(table).select('*').limit(1000);
    if (error) {
      await recordOutcome(attemptId, restaurantId, {
        actorMode, userInput, sql, verdict: 'error',
        detail: { code: error.code, message: error.message },
      });
      // A permission error here is not a failure of the demo — it IS the
      // demo. Surface it as a database refusal.
      return { status: 'error', message: `${error.code ?? 'error'}: ${error.message}`, sql };
    }
    rows = (data as Row[]) ?? [];
  } catch (err) {
    const message = String((err as Error)?.message ?? err);
    await recordOutcome(attemptId, restaurantId, {
      actorMode, userInput, sql, verdict: 'error',
      detail: { message },
    });
    return { status: 'error', message: message.slice(0, 300), sql };
  }

  const result = evaluateSelect(validation.ast, rows);

  await recordOutcome(attemptId, restaurantId, {
    actorMode, userInput, sql, verdict: 'executed',
    rowsReturned: result.rows.length,
    detail: { source_rows_visible: result.sourceRowCount, table },
  });

  return { status: 'executed', sql, ...result };
}
