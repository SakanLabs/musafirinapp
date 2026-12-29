import { sql } from 'drizzle-orm';
import { db } from '../db';
import { documentSequences } from '../db/schema';

/**
 * Generates a monthly-reset sequential document number scoped per prefix.
 * Format: <PREFIX>-<YYYYMM>-<0001>
 *
 * Each unique prefix maintains its own independent sequence per month (Asia/Riyadh).
 * Atomic via Postgres INSERT ... ON CONFLICT DO UPDATE RETURNING.
 */
export async function nextDocumentNumber(
  prefix: string,
  options?: { digits?: number; date?: Date; executor?: any }
): Promise<string> {
  const digits = options?.digits ?? 4;
  const refDate = options?.date ?? new Date();

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(refDate);

  const year = parts.find((p) => p.type === 'year')?.value ?? String(refDate.getFullYear());
  const month =
    parts.find((p) => p.type === 'month')?.value ??
    String(refDate.getMonth() + 1).padStart(2, '0');

  const period = `${year}${month}`;
  const cleanPrefix = prefix.trim().toUpperCase().replace(/-+$/, '');
  const scope = `${cleanPrefix}-${period}`;
  const exec = options?.executor ?? db;

  const [row] = await exec
    .insert(documentSequences)
    .values({
      scope,
      lastValue: 1,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: documentSequences.scope,
      set: {
        lastValue: sql`${documentSequences.lastValue} + 1`,
        updatedAt: new Date(),
      },
    })
    .returning({ lastValue: documentSequences.lastValue });

  const seq = String(row?.lastValue ?? 1).padStart(digits, '0');
  return `${scope}-${seq}`;
}
