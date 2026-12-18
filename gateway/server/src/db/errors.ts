// Database errors that the adapters turn into errors of their own.

// Postgres's code for a unique-constraint violation.
const UNIQUE_VIOLATION = '23505';

type PgError = { code?: string; constraint_name?: string; constraint?: string } | null | undefined;

/**
 * Tell if a database error is a unique-constraint violation, also when Drizzle wraps it.
 * With a constraint name, tell only for that constraint.
 * Used by the adapters to answer a taken name with a clear error, not a crash.
 *
 * @complexity O(1)
 */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const outer = err as (PgError & { cause?: PgError }) | null;

  for (const e of [outer, outer?.cause]) {
    if (e?.code !== UNIQUE_VIOLATION) continue;
    if (!constraint) return true;
    if ((e.constraint_name ?? e.constraint) === constraint) return true;
  }

  return false;
}
