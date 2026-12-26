// How the security area reports a failure in the server log: by its kind and
// code, never its message. A failed query's message quotes the values it was
// given (drizzle's "Failed query: … params: …"), and the log sits outside the
// security directory and out of reach of any erasure.
export function gsecLogError(where: string, err: unknown): void {
  const e = err as { name?: string; code?: string; constraint_name?: string; constraint?: string; cause?: { code?: string; constraint_name?: string; constraint?: string } } | null;
  const code = e?.code ?? e?.cause?.code ?? null;
  const constraint = e?.constraint_name ?? e?.cause?.constraint_name ?? e?.constraint ?? e?.cause?.constraint ?? null;
  const parts = [`[gsec/${where}]`, e?.name ?? typeof err];
  if (code) parts.push(`code=${String(code).slice(0, 40)}`);
  if (constraint) parts.push(`constraint=${String(constraint).slice(0, 80)}`);
  console.error(parts.join(' '));
}
