// Who is looking at this page, and what their account reaches — once per request.
//
// The masthead (src/layouts/Base.astro), the operations frame
// (src/components/AdminShell.astro) and /my all need the same answer. Each used
// to ask identify() on its own, so an admin page resolved the same session two
// or three times. viewerFor() memoises the answer on Astro.locals, so a request
// resolves it once however many components ask.
//
// COST. A request with no session cookie at all returns null without touching
// the database — anonymous visitors, who are nearly all the traffic, pay
// nothing. A signed-in request costs identify()'s two lookups plus one more for
// the facts below.
//
// FAILURE. identify() errors propagate exactly as they did before (AdminShell's
// semantics are unchanged). The facts query is best effort: if it fails the
// viewer is still returned, with only what the role bindings say.

import { eq, sql } from 'drizzle-orm';
import { identify, type Identity } from '@/lib/session';
import { isConfigured, db } from '@/db';
import * as s from '@/db/schema';
import { canAnywhere, type Action } from '@/lib/rbac';
import { adminNavFor } from '@/lib/surface';
import { accountAreas, type AreaGroup, type ViewerFacts } from '@/lib/account-areas';
import { hasSessionCookie } from '@/lib/session-cookie';
import { departmentOf } from '@/db/sign-in-ids';

export interface Viewer {
  identity: Identity;
  /** The person's name, else the account email, else "Federation office". */
  name: string;
  /** Member ID or email under the name; null when there is nothing useful. */
  subtitle: string | null;
  facts: ViewerFacts;
  areas: AreaGroup[];
}

const KEY = '__mmakfViewer';

export { hasSessionCookie };

export function viewerFor(astro: { request: Request; locals: any }): Promise<Viewer | null> {
  const locals = astro.locals ?? {};
  if (!locals[KEY]) {
    locals[KEY] = loadViewer(astro.request.headers.get('cookie'));
  }
  return locals[KEY];
}

/** Exported for tests; pages use viewerFor(). */
export async function loadViewer(cookieHeader: string | null | undefined): Promise<Viewer | null> {
  if (!hasSessionCookie(cookieHeader)) return null;
  const identity = await identify(cookieHeader);
  if (!identity) return null;
  return describeViewer(identity);
}

/** The facts and areas for a resolved identity. Exported for tests. */
export async function describeViewer(identity: Identity, database: any = null): Promise<Viewer> {
  const can = (a: string) => canAnywhere(identity.principal, a as Action);
  const groups = adminNavFor(can);
  const adminModules = groups.reduce((n, g) => n + g.modules.length, 0);

  let facts: ViewerFacts = {
    attributable: identity.userId != null,
    hasPerson: false,
    employee: false,
    institution: false,
    sellerStatus: null,
    adminModules,
    adminHome: groups[0]?.modules[0]?.href ?? null,
  };
  let name = identity.shared ? 'Federation office' : identity.principal.label;
  let subtitle: string | null = identity.shared ? 'Shared office sign-in' : null;

  const conn = database ?? (isConfigured() ? db() : null);
  if (identity.userId != null && conn) {
    try {
      const row = (await conn.select({
        email: s.users.email,
        username: s.users.username,
        personId: s.users.personId,
        fullName: s.persons.fullName,
        federationId: s.persons.federationId,
        employee: sql<boolean>`exists (select 1 from employments e where e.person_id = ${s.users.personId} and e.status <> 'ended')`,
        institution: sql<boolean>`exists (select 1 from institution_users iu where iu.user_id = ${s.users.id} and iu.status in ('active', 'invited'))`,
        sellerStatus: sql<string | null>`(select se.status::text from sellers se where se.user_id = ${s.users.id} order by se.id desc limit 1)`,
      })
        .from(s.users)
        .leftJoin(s.persons, eq(s.persons.id, s.users.personId))
        .where(eq(s.users.id, identity.userId))
        .limit(1))[0];
      if (row) {
        facts = {
          ...facts,
          hasPerson: row.personId != null,
          employee: row.employee === true || (row.employee as any) === 't',
          institution: row.institution === true || (row.institution as any) === 't',
          sellerStatus: row.sellerStatus ?? null,
          staffMail: departmentOf(row.username) ? String(row.username).toLowerCase() : null,
        };
        if (row.fullName) {
          name = row.fullName;
          subtitle = row.federationId ?? row.email ?? null;
        } else {
          name = row.email ?? name;
          subtitle = 'Member record not linked yet';
        }
      }
    } catch (err: any) {
      console.warn('[viewer] facts could not be read', String(err?.message ?? err).slice(0, 200));
    }
  }

  return { identity, name, subtitle, facts, areas: accountAreas(facts) };
}
