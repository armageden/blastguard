// The copilot's flat queryable schema. One row per invoice line, pre-joined,
// identical shape in both execution modes — the only difference is WHICH
// object the query targets and WHOSE credentials execute it:
//
//   authenticated → public.copilot_lines   (security_invoker view, user's JWT)
//   anon          → public.demo_dataset    (read-only demo copy, anon key)
//
// The copilot is told this is the entire universe. Anything outside these
// columns/tables fails validation before it ever reaches Postgres.

export type ColumnType = 'text' | 'numeric' | 'date' | 'int';

export const COPILOT_COLUMNS: Record<string, ColumnType> = {
  restaurant_name: 'text',
  supplier_name: 'text',
  invoice_number: 'text',
  invoice_date: 'date',
  line_number: 'int',
  raw_description: 'text',
  canonical_name: 'text',
  quantity: 'numeric',
  unit: 'text',
  unit_price: 'numeric',
  extended: 'numeric',
  pack_size: 'numeric',
  pack_unit: 'text',
  flag_type: 'text',
  flag_amount: 'numeric',
};

export const COPILOT_TABLES = {
  authenticated: 'copilot_lines',
  anon: 'demo_dataset',
} as const;

export type CopilotMode = keyof typeof COPILOT_TABLES;

export function tableForMode(mode: CopilotMode): string {
  return COPILOT_TABLES[mode];
}

export function describeSchemaForPrompt(): string {
  return [
    'copilot_lines — one row per invoice line, pre-joined (no JOINs needed or allowed):',
    '  restaurant_name text, supplier_name text, invoice_number text, invoice_date date,',
    '  line_number int, raw_description text, canonical_name text, quantity numeric,',
    '  unit text, unit_price numeric, extended numeric, pack_size numeric, pack_unit text,',
    '  flag_type text (null unless flagged: price_vs_catalog | price_creep | shrinkflation | duplicate_invoice | math_error),',
    '  flag_amount numeric (dollars recoverable on this line, null unless flagged)',
  ].join('\n');
}
