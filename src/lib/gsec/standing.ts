// Where a service stands in a place, as a public page may show it: its status
// only, never the reason staff recorded. Read from gsec_service_availability
// by src/db/gsec-public.ts; plain functions here so the pages' views
// (src/lib/gsec/views.ts) need no database.
import type { GsecStatus } from './catalogue';

export interface Standing { country: string; region: string | null; status: GsecStatus; setAt: Date | null }

/** Where a service stands before anyone has set a status: Research (D-005). */
export const STARTING_STATUS: GsecStatus = 'research';

/** A service's standing in a country (and state, if given), falling back to the whole country, then to Research. */
export function standingIn(all: Map<string, Standing[]>, code: string, country = 'IN', region: string | null = null): Standing {
  const list = all.get(code) ?? [];
  return list.find((x) => x.country === country && x.region === region)
    ?? list.find((x) => x.country === country && x.region === null)
    ?? { country, region, status: STARTING_STATUS, setAt: null };
}

/** Is the service Available anywhere a status is recorded? */
export const availableAnywhere = (all: Map<string, Standing[]>, code: string) => (all.get(code) ?? []).some((x) => x.status === 'available');

/** A service can be ordered only where it is Available and an approved price exists. Neither exists today: never. */
export function canOrder(standing: Pick<Standing, 'status'>, approvedPrice = false): boolean {
  return standing.status === 'available' && approvedPrice === true;
}
