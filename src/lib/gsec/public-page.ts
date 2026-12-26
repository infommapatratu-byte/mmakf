// What a KIN Global Security public page answers (records kept privately:
// D-013, D-015). Read on every request from the approvals and the statuses
// recorded, never from a cookie, a query or a header (S9): the same address
// shows the same thing to everyone, signed in or not.
//
//  view    the approval in force covers the page's words as they are now
//  hidden  it does not (never approved, withdrawn, or changed since): 404
//  fault   the database could not be read: 503, showing nothing of the page
import { isConfigured, db } from '@/db';
import { publicSecurityState } from '@/db/gsec-public';
import { unitPublic, unitView, type GsecView } from './views';
import { gsecConfig } from './config';
import { gsecLogError } from './log';
import type { GsecUnit } from './copy';

export type PublicAnswer = { kind: 'view'; view: GsecView } | { kind: 'hidden' } | { kind: 'fault' };

/**
 * A published page may be kept by a browser only until it next asks: taking a
 * page down must take effect at once, so no shared cache keeps it (no s-maxage).
 */
export const PUBLIC_PAGE_CACHE = 'public, max-age=0, must-revalidate';

export async function publicAnswer(unit: GsecUnit, where: string): Promise<PublicAnswer> {
  if (!isConfigured()) return { kind: 'hidden' };
  try {
    const state = await publicSecurityState(db(), gsecConfig());
    return unitPublic(state, unit) ? { kind: 'view', view: unitView(state, unit) } : { kind: 'hidden' };
  } catch (err) {
    gsecLogError(where, err);
    return { kind: 'fault' };
  }
}

/** Karate India Network's own 404, never kept by any cache, so a page published later is seen at once. */
export async function hiddenAnswer(rewrite: () => Promise<Response>): Promise<Response> {
  const res = await rewrite();
  try { res.headers.set('Cache-Control', 'no-store'); } catch { /* immutable headers: the 404 keeps its own */ }
  return res;
}
