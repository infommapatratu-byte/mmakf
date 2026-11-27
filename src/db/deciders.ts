// Who decided: a sign-in shown as a person and a title, not as an email.
//
// Owner, 27 November 2026: when HR opens the desk they should see that a
// decision was the Chief Executive's. A decision is recorded against a sign-in
// (users.id); this turns that into "Name, Title":
//   name  — the member record the sign-in is linked to (users.person_id), else
//           the email;
//   title — the job title on the sign-in's staff grade (binding_grades.title,
//           Admin → Staff access ladder), else an active national appointment
//           in the federation team register, else "Super administrator" for a
//           super administrator.
// A super administrator can set their own title from the approval centre
// (setMyTitle) — grade 10, C-level, which narrows nothing.

import { and, desc, eq, inArray } from 'drizzle-orm';
import * as s from './schema';
import * as t from './team.schema';
import { bindingGrades } from './staff-grades.schema';
import { writeAudit, type AuditContext } from './federation';
import { isSuperAdmin } from '@/lib/rbac';

type DB = any;

export interface Decider { userId: number; name: string; title: string | null; label: string }

export async function describeDeciders(db: DB, userIds: Array<number | null | undefined>): Promise<Map<number, Decider>> {
  const ids = [...new Set(userIds.filter((x): x is number => Number.isInteger(x)))];
  const out = new Map<number, Decider>();
  if (!ids.length) return out;
  const users: any[] = await db.select({ id: s.users.id, email: s.users.email, personId: s.users.personId, name: s.persons.fullName })
    .from(s.users).leftJoin(s.persons, eq(s.persons.id, s.users.personId)).where(inArray(s.users.id, ids));
  const bindings: any[] = await db.select({ userId: s.roleBindings.userId, role: s.roleBindings.role, grade: bindingGrades.grade, title: bindingGrades.title })
    .from(s.roleBindings).leftJoin(bindingGrades, eq(bindingGrades.bindingId, s.roleBindings.id))
    .where(and(inArray(s.roleBindings.userId, ids), eq(s.roleBindings.status, 'active' as any)));
  const personIds = users.map((u) => u.personId).filter((x): x is number => x != null);
  const appointments: any[] = personIds.length
    ? await db.select({ personId: t.teamAppointments.personId, title: t.teamAppointments.title, orgLevel: t.teamAppointments.orgLevel })
      .from(t.teamAppointments)
      .where(and(inArray(t.teamAppointments.personId, personIds), eq(t.teamAppointments.status, 'active' as any), eq(t.teamAppointments.scopeType, 'national' as any)))
      .orderBy(desc(t.teamAppointments.id))
    : [];
  for (const u of users) {
    const mine = bindings.filter((b) => b.userId === u.id);
    const graded = mine.filter((b) => b.title).sort((a, b) => Number(b.grade ?? 0) - Number(a.grade ?? 0))[0];
    const appointed = appointments.find((a) => a.personId === u.personId);
    const title = graded?.title ?? appointed?.title ?? (mine.some((b) => b.role === 'SUPER_ADMIN') ? 'Super administrator' : null);
    const name = u.name || u.email;
    out.set(u.id, { userId: u.id, name, title, label: title ? `${name}, ${title}` : name });
  }
  return out;
}

/** A super administrator's own title on their decisions ("Chief Executive Officer"). */
export async function setMyTitle(db: DB, ctx: AuditContext, title: string) {
  if (!isSuperAdmin(ctx.principal) || !ctx.principal.userId) throw new Error('Only a super administrator signed in as themselves can set this title.');
  const clean = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (clean.length < 2) throw new Error('Type the title to show, for example Chief Executive Officer.');
  const [binding] = await db.select({ id: s.roleBindings.id }).from(s.roleBindings)
    .where(and(eq(s.roleBindings.userId, ctx.principal.userId), eq(s.roleBindings.role, 'SUPER_ADMIN'), eq(s.roleBindings.status, 'active' as any))).limit(1);
  if (!binding) throw new Error('No active super administrator role was found on this sign-in.');
  await db.insert(bindingGrades).values({ bindingId: binding.id, grade: 10, functionKey: 'executive_office', title: clean, setByUserId: ctx.principal.userId })
    .onConflictDoUpdate({ target: bindingGrades.bindingId, set: { title: clean, grade: 10, setByUserId: ctx.principal.userId, setAt: new Date() } });
  await writeAudit(db, ctx, { entityType: 'role_binding', entityId: binding.id, action: 'update', newValue: { title: clean, grade: 10 } });
  return clean;
}
