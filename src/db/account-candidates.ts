// People who should have an account and have none yet (owner, 15 November
// 2026): learners who paid fees before accounts existed, instructors and
// coaches, employees, and anyone else on the register. The office ticks them on
// /admin/accounts and their accounts are made in one go, each with a temporary
// password the office sends them. Instructors and coaches sign in as
// name@coach.mmakf.in; everyone else with their email, member number or phone
// (owner, 6 December 2026; src/db/sign-in-ids.ts).
//
// Candidates are worked out here, on the server, every time: the page sends
// only the keys of the people ticked, never names or addresses, so nothing a
// browser sends can create an account for someone who is not on these lists.

import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import * as s from './schema';
import * as w from './workforce.schema';
import * as o from './operations.schema';
import { createAccount, isAccountError, type CreateAccountInput } from './accounts';
import { ForbiddenError } from '@/lib/rbac';
import type { AuditContext } from './federation';

type DB = any;

export type CandidateKind = 'paid' | 'instructors' | 'employees' | 'members';
export const CANDIDATE_KINDS: Array<{ key: CandidateKind; label: string; hint: string }> = [
  { key: 'paid', label: 'Paid fees, no account yet', hint: 'Everyone who has paid a fee (training, a course, a grading, membership, an entry) and has no account.' },
  { key: 'instructors', label: 'Instructors and coaches', hint: 'Instructors with a current qualification and approved coaches. Those placed at a club get the instructor role there.' },
  { key: 'employees', label: 'Employees', hint: 'Everyone employed or joining. Their work and grade are given afterwards on the Staff access page.' },
  { key: 'members', label: 'Everyone else on the register', hint: 'Active members with an email or mobile on record.' },
];

export interface Candidate {
  /** person:<id>, or order:<id> for a payer with no member record yet. */
  key: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  federationId: string | null;
  dojoId: number | null;
  why: string;
}

const PAID = ['paid', 'fulfilled', 'partially_refunded'];
const noAccount = sql`not exists (select 1 from users u where u.person_id = ${s.persons.id})`;
const reachable = sql`(${s.persons.email} is not null or ${s.persons.phone} is not null)`;

function fromPerson(p: any, why: string): Candidate {
  return { key: `person:${p.id}`, fullName: p.fullName, email: p.email ?? null, phone: p.phone ?? null, federationId: p.federationId ?? null, dojoId: p.dojoId ?? null, why };
}

const personCols = { id: s.persons.id, fullName: s.persons.fullName, email: s.persons.email, phone: s.persons.phone, federationId: s.persons.federationId, dojoId: s.persons.dojoId };

/** Who has no account yet, of one kind. */
export async function accountCandidates(db: DB, kind: CandidateKind, limit = 300): Promise<Candidate[]> {
  if (kind === 'instructors') {
    const quals = await db.selectDistinct(personCols).from(s.persons)
      .innerJoin(s.instructorQuals, eq(s.instructorQuals.personId, s.persons.id))
      .where(and(eq(s.instructorQuals.status, 'active'), noAccount)).limit(limit);
    const coaches = await db.selectDistinct(personCols).from(s.persons)
      .innerJoin(o.coachProfiles, eq(o.coachProfiles.personId, s.persons.id))
      .where(and(inArray(o.coachProfiles.status, ['approved', 'active']), noAccount)).limit(limit);
    const seen = new Set<number>();
    return [...quals.map((p: any) => fromPerson(p, 'Instructor qualification')), ...coaches.map((p: any) => fromPerson(p, 'Approved coach'))]
      .filter((c) => { const id = Number(c.key.split(':')[1]); if (seen.has(id)) return false; seen.add(id); return true; });
  }
  if (kind === 'employees') {
    const rows = await db.selectDistinct(personCols).from(s.persons)
      .innerJoin(w.employments, eq(w.employments.personId, s.persons.id))
      .where(and(inArray(w.employments.status, ['offered', 'onboarding', 'active', 'on_leave', 'notice']), noAccount)).limit(limit);
    return rows.map((p: any) => fromPerson(p, 'Employee'));
  }
  if (kind === 'members') {
    const rows = await db.select(personCols).from(s.persons)
      .where(and(eq(s.persons.status, 'active'), reachable, noAccount)).orderBy(desc(s.persons.id)).limit(limit);
    return rows.map((p: any) => fromPerson(p, 'Active member'));
  }
  // Paid a fee: an order paid for, with at least one line that is not shop goods.
  const feeOrder = sql`exists (select 1 from order_lines l where l.order_id = ${s.orders.id} and l.kind not in ('product', 'donation'))`;
  const people = await db.selectDistinct(personCols).from(s.persons)
    .innerJoin(s.orders, eq(s.orders.personId, s.persons.id))
    .where(and(inArray(s.orders.status, PAID as any), feeOrder, noAccount)).limit(limit);
  // Payers with no member record: one each, by email or mobile, unless that
  // address already belongs to an account or a member record.
  const guests = await db.select({ id: s.orders.id, buyerName: s.orders.buyerName, email: s.orders.email, phone: s.orders.phone, orderNo: s.orders.orderNo })
    .from(s.orders)
    .where(and(isNull(s.orders.personId), inArray(s.orders.status, PAID as any), feeOrder, isNotNull(s.orders.buyerName), ne(s.orders.buyerName, '')))
    .orderBy(desc(s.orders.id)).limit(limit * 2);
  const out: Candidate[] = people.map((p: any) => fromPerson(p, 'Paid a fee'));
  const seen = new Set<string>();
  for (const g of guests) {
    const email = String(g.email ?? '').trim().toLowerCase() || null;
    const phone = String(g.phone ?? '').replace(/\D/g, '').slice(-10) || null;
    const id = email ?? phone;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (email) {
      const [u] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, email)).limit(1);
      const [p] = await db.select({ id: s.persons.id }).from(s.persons).where(sql`lower(${s.persons.email}) = ${email}`).limit(1);
      if (u || p) continue;
    }
    if (phone) {
      const [p] = await db.select({ id: s.persons.id }).from(s.persons).where(sql`right(regexp_replace(coalesce(${s.persons.phone}, ''), '[^0-9]', '', 'g'), 10) = ${phone}`).limit(1);
      if (p) continue;
    }
    out.push({ key: `order:${g.id}`, fullName: String(g.buyerName).trim(), email, phone: g.phone ?? null, federationId: null, dojoId: null, why: `Paid order ${g.orderNo}` });
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

/**
 * Make accounts for the people ticked, of one kind. Each key is looked up again
 * in that kind's own list, so only someone on it can be given an account.
 * Instructors placed at a club get the instructor role there; everyone else a
 * learner's account (no office access) — staff are given work and a grade on
 * the Staff access page afterwards.
 */
export async function createAccountsFor(db: DB, ctx: AuditContext, kind: CandidateKind, keys: string[]) {
  const wanted = new Set(keys.slice(0, 50).map(String));
  const list = (await accountCandidates(db, kind, 1000)).filter((c) => wanted.has(c.key));
  const results: any[] = [];
  for (const c of list) {
    const input: CreateAccountInput = c.federationId
      ? { typeKey: 'member', memberId: c.federationId, email: c.email, phone: c.phone }
      : { typeKey: 'member', fullName: c.fullName, email: c.email, phone: c.phone };
    if (kind === 'instructors' && c.dojoId && c.federationId) Object.assign(input, { typeKey: 'instructor', scopeType: 'dojo', scopeId: c.dojoId });
    try {
      // A payer without a member record: the record is made with the account,
      // and the paid order is linked to it so their receipts appear under /my.
      const r = await createAccount(db, ctx, input);
      if (c.key.startsWith('order:') && r.userId) {
        const [u] = await db.select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, r.userId)).limit(1);
        if (u?.personId) {
          const email = c.email;
          await db.update(s.orders).set({ personId: u.personId })
            .where(and(isNull(s.orders.personId), email ? sql`lower(${s.orders.email}) = ${email}` : eq(s.orders.id, Number(c.key.split(':')[1]))));
        }
      }
      results.push({ ok: true, ...r, why: c.why });
    } catch (err: any) {
      if (err instanceof ForbiddenError) throw err;
      results.push({ ok: false, fullName: c.fullName, email: c.email, error: isAccountError(err) ? err.message : 'This one could not be created.' });
    }
  }
  return results;
}
