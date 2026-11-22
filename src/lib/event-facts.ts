// Whether a competition's dates, city or venue are confirmed or only proposed.
//
// A league edition records, fact by fact, what the federation has confirmed
// (competition_events.fact_status; src/db/nkl.ts). An event with no such record
// — an ordinary championship the office entered — has always printed its dates
// plainly, and still does. Only a fact marked "proposed" is labelled.

export type FactField = 'dates' | 'city' | 'venue';

export function isProposed(event: { factStatus?: unknown } | null | undefined, field: FactField): boolean {
  const status = (event?.factStatus ?? null) as Record<string, string> | null;
  return Boolean(status && status[field] === 'proposed');
}

/** " (proposed)" after a value the federation has only proposed; "" otherwise. */
export function proposedSuffix(event: { factStatus?: unknown } | null | undefined, field: FactField): string {
  return isProposed(event, field) ? ' (proposed)' : '';
}
