// Switch an offer or a feature on (or off) for everyone, for one state, or for
// one account — /admin/activations.
//
// Owner, 25 November 2026: "if they wish to opt for affiliation or any such
// thing, there should be an option from the admin panel to activate something
// for a specific account, or the whole, or any specific things, also by
// region."
//
// A RULE says on or off, for one scope. The most specific rule decides: an
// account's own rule, then its state's, then everyone's, then the feature's
// default. So the office can, for example, switch affiliation on for Jharkhand
// only, and off again for one account there. Rules are ended, never deleted,
// so the history of who was offered what stays readable.
//
// Every feature here is used somewhere (the "door" is named beside it); a key
// nothing reads would be a switch wired to nothing.

import { and, desc, eq, isNull } from 'drizzle-orm';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCan, type Principal } from '@/lib/rbac';

type DB = any;

export const FEATURES = {
  membership_invite: {
    label: 'Invite non-members to join',
    help: 'Event pages and event registrations invite a non-member to become an MMAKF member (never required). Used on /events/<code>.',
    default: true,
  },
  affiliation_offer: {
    label: 'Offer affiliation',
    help: 'Shows "Apply for affiliation" for clubs, academies and coaches on the person’s MMAKF page (/my).',
    default: false,
  },
  executive_programme: {
    label: 'Offer the Executive programme',
    help: 'Shows the Executive programme (four classes a month, extra classes charged per class) on the person’s MMAKF page (/my).',
    default: false,
  },
  event_registration: {
    label: 'Event registration',
    help: 'Lets people register for events at /events/<code>. Switch off for a state or an account to stop registrations from there.',
    default: true,
  },
} as const;
export type Feature = keyof typeof FEATURES;
export const SCOPES = { everyone: 'Everyone', state: 'One state', account: 'One account' } as const;

export class ActivationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ActivationError';
    this.code = code;
  }
}

export interface Who { userId?: number | null; stateUnitId?: number | null }

/** Whether a feature is on for this person: account rule, then state, then everyone, then the default. */
export async function isActive(db: DB, feature: Feature, who: Who = {}): Promise<boolean> {
  const def = FEATURES[feature]?.default ?? false;
  let rows: any[];
  try {
    rows = await db.select().from(s.activations).where(and(eq(s.activations.feature, feature), isNull(s.activations.endedAt)));
  } catch {
    return def; // before the table exists
  }
  const pick = (scope: string, match: (r: any) => boolean) => rows.filter((r) => r.scope === scope && match(r)).sort((a, b) => b.id - a.id)[0];
  const rule = (who.userId ? pick('account', (r) => r.userId === who.userId) : undefined)
    ?? (who.stateUnitId ? pick('state', (r) => r.stateUnitId === who.stateUnitId) : undefined)
    ?? pick('everyone', () => true);
  return rule ? !!rule.active : def;
}

/** The person's state, for a signed-in account: through their member record. */
export async function whoFor(db: DB, userId: number | null | undefined): Promise<Who> {
  if (!userId) return {};
  const [u] = await db.select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  if (!u?.personId) return { userId };
  const [p] = await db.select({ stateUnitId: s.persons.stateUnitId }).from(s.persons).where(eq(s.persons.id, u.personId)).limit(1);
  return { userId, stateUnitId: p?.stateUnitId ?? null };
}

export async function listRules(db: DB, principal: Principal) {
  assertCan(principal, 'role:grant', {});
  const rows = await db.select().from(s.activations).orderBy(desc(s.activations.id)).limit(500);
  const states = await db.select({ id: s.stateUnits.id, name: s.stateUnits.state }).from(s.stateUnits);
  const users = await db.select({ id: s.users.id, email: s.users.email }).from(s.users);
  return (rows as any[]).map((r) => ({
    ...r,
    featureLabel: FEATURES[r.feature as Feature]?.label ?? r.feature,
    target: r.scope === 'everyone' ? 'Everyone' : r.scope === 'state' ? (states as any[]).find((x) => x.id === r.stateUnitId)?.name ?? `State #${r.stateUnitId}` : (users as any[]).find((x) => x.id === r.userId)?.email ?? `Account #${r.userId}`,
  }));
}

/** Find an account by its sign-in email or the member ID of the person it belongs to. */
async function accountFor(db: DB, text: string): Promise<number> {
  const t = String(text ?? '').trim();
  if (!t) throw new ActivationError('account', 'Give the account’s email or the member’s MMAKF ID.');
  if (t.includes('@')) {
    const [u] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, t.toLowerCase())).limit(1);
    if (u) return u.id;
  } else {
    const [p] = await db.select({ id: s.persons.id }).from(s.persons).where(eq(s.persons.federationId, t.toUpperCase())).limit(1);
    if (p) {
      const [u] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.personId, p.id)).limit(1);
      if (u) return u.id;
      throw new ActivationError('no_account', `${t.toUpperCase()} has no sign-in yet: create one at Admin → Member records first.`);
    }
  }
  throw new ActivationError('account', `No account matches ${t}.`);
}

export async function addRule(db: DB, ctx: AuditContext, input: { feature: string; scope: string; stateUnitId?: unknown; account?: string; on: boolean; note?: string }) {
  assertCan(ctx.principal, 'role:grant', {});
  if (!(input.feature in FEATURES)) throw new ActivationError('feature', 'Choose what to switch on or off.');
  if (!(input.scope in SCOPES)) throw new ActivationError('scope', 'Choose everyone, one state or one account.');
  let stateUnitId: number | null = null;
  let userId: number | null = null;
  if (input.scope === 'state') {
    stateUnitId = Number(input.stateUnitId);
    const [st] = Number.isInteger(stateUnitId) ? await db.select({ id: s.stateUnits.id }).from(s.stateUnits).where(eq(s.stateUnits.id, stateUnitId)).limit(1) : [];
    if (!st) throw new ActivationError('state', 'Choose a state.');
  }
  if (input.scope === 'account') userId = await accountFor(db, input.account ?? '');
  // A new rule for the same target replaces the old one.
  const same = and(eq(s.activations.feature, input.feature), eq(s.activations.scope, input.scope), isNull(s.activations.endedAt),
    stateUnitId != null ? eq(s.activations.stateUnitId, stateUnitId) : isNull(s.activations.stateUnitId),
    userId != null ? eq(s.activations.userId, userId) : isNull(s.activations.userId));
  await db.update(s.activations).set({ endedAt: new Date(), endedByUserId: ctx.principal.userId ?? null }).where(same);
  const [row] = await db.insert(s.activations).values({
    feature: input.feature, scope: input.scope, stateUnitId, userId, active: !!input.on,
    note: String(input.note ?? '').trim().slice(0, 300) || null, createdByUserId: ctx.principal.userId ?? null,
  }).returning();
  await writeAudit(db, ctx, { entityType: 'activation', entityId: row.id, action: 'create', newValue: { feature: input.feature, scope: input.scope, stateUnitId, userId, on: !!input.on } });
  return row;
}

export async function endRule(db: DB, ctx: AuditContext, id: number) {
  assertCan(ctx.principal, 'role:grant', {});
  const [row] = await db.update(s.activations).set({ endedAt: new Date(), endedByUserId: ctx.principal.userId ?? null })
    .where(and(eq(s.activations.id, id), isNull(s.activations.endedAt))).returning();
  if (!row) throw new ActivationError('not_found', 'That rule has already ended.');
  await writeAudit(db, ctx, { entityType: 'activation', entityId: id, action: 'update', newValue: { ended: true } });
  return row;
}
