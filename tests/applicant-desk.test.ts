// The applicant's side of recruitment, in-house (owner, 28 November 2026):
// one job at a time across email, account and mobile number; status and
// messages on /my/applications; notices by web push and never by email (the
// offer letter is the one email); and courses suggested when an application is
// not taken forward. Every record below is a fixture in an in-memory database.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as w from '../src/db/workforce.schema';
import { createCatalogueVacancy, actOnVacancies } from '../src/db/recruitment';
import { applyForVacancy, moveApplication } from '../src/db/workforce';
import {
  sendApplicantMessage, sendStaffMessage, deskThread, deskUnread, myApplicationsDesk, applicantUnread,
  noticeForChange, turnOnApplicationNotices, recommendCourses, offerLetterEmail, APPLICATION_TOPICS,
} from '../src/db/applicant-desk';
import { NOTIFIABLE } from '../src/lib/notifications';
import type { Principal } from '../src/lib/rbac';
import type { AuditContext } from '../src/db/federation';
import { publishReady } from './helpers/hiring';

let db: any;
const bind = (role: any) => [{ role, scopeType: 'national' as const, scopeId: null }];
const hr: Principal = { userId: 41, label: 'hr officer', bindings: bind('HR_OFFICER') };
const reader: Principal = { userId: 44, label: 'auditor', bindings: bind('HIRING_AUDITOR') };
const ctx = (p: Principal = hr): AuditContext => ({ principal: p, reason: null, authority: 'test' });
const DOB = '1992-03-04';

function fields(over: Record<string, string> = {}): Record<string, string> {
  return {
    title: 'Karate Instructor', department: 'Karate instruction and coaching', level: 'Specialist or professional',
    employment_type: 'Contract', openings: '10', country: 'India', state: 'Maharashtra', city: 'Pune',
    work_arrangement: 'On site', international: 'No', description: 'Teach classes.', responsibilities: 'Teach classes',
    qualifications: 'Black belt', experience: 'Two years', reports_to: 'Cluster Head Instructor', ...over,
  };
}
async function post(over: Record<string, string> = {}) {
  const v = await createCatalogueVacancy(db, ctx(), fields(over));
  await publishReady(db, ctx(), [v.id]);
  return v;
}

beforeAll(async () => {
  const pg = new PGlite();
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      const t = stmt.trim();
      if (t) await pg.exec(t);
    }
  }
  db = drizzle(pg, { schema: s });
  for (const id of [40, 41, 42, 43, 44, 50, 51]) {
    await db.insert(s.users).values({ id, email: `u${id}@example.test`, status: 'active' }).onConflictDoNothing();
  }
});

beforeEach(async () => {
  for (const t of ['job_application_messages', 'notification_preferences', 'notifications', 'job_application_events', 'job_applications',
    'vacancy_readiness', 'vacancies', 'recruitment_pay_scales', 'domain_events', 'audit_events', 'departments']) {
    await db.execute(`delete from ${t}`);
  }
});

describe('one job at a time', () => {
  it('is the same person by email, by account or by mobile number', async () => {
    const a = await post({ city: 'Pune' });
    const b = await post({ city: 'Nagpur' });
    await applyForVacancy(db, { slug: a.slug, applicantName: 'Asha', applicantEmail: 'asha@example.test', applicantPhone: '+91 98000 11111', applicantUserId: 50, dateOfBirth: DOB, karateGrade: '2nd Dan' });
    // Same account, another address.
    await expect(applyForVacancy(db, { slug: b.slug, applicantName: 'Asha', applicantEmail: 'asha.other@example.test', applicantUserId: 50, dateOfBirth: DOB, karateGrade: '2nd Dan' }))
      .rejects.toMatchObject({ code: 'one_application' });
    // Same mobile number, written differently, another address and no account.
    await expect(applyForVacancy(db, { slug: b.slug, applicantName: 'Asha', applicantEmail: 'asha3@example.test', applicantPhone: '9800011111', dateOfBirth: DOB, karateGrade: '2nd Dan' }))
      .rejects.toMatchObject({ code: 'one_application' });
    // Somebody else entirely may apply.
    await expect(applyForVacancy(db, { slug: b.slug, applicantName: 'Ravi', applicantEmail: 'ravi@example.test', applicantPhone: '9800022222', applicantUserId: 51, dateOfBirth: DOB, karateGrade: '2nd Dan' }))
      .resolves.toMatchObject({ reference: expect.any(String) });
  });

  it('opens again once an application is not taken forward, and never once hired', async () => {
    const a = await post({ city: 'Pune' });
    const b = await post({ city: 'Nagpur' });
    const first = await applyForVacancy(db, { slug: a.slug, applicantName: 'Asha', applicantEmail: 'asha@example.test', applicantUserId: 50, dateOfBirth: DOB, karateGrade: '2nd Dan' });
    const [row] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.reference, first.reference));
    await moveApplication(db, ctx(), { applicationId: row.id, status: 'rejected', note: 'Not this time' });
    const again = await applyForVacancy(db, { slug: b.slug, applicantName: 'Asha', applicantEmail: 'asha@example.test', applicantUserId: 50, dateOfBirth: DOB, karateGrade: '2nd Dan' });
    await db.update(w.jobApplications).set({ status: 'accepted' }).where(eq(w.jobApplications.reference, again.reference));
    const c = await post({ city: 'Mumbai' });
    await expect(applyForVacancy(db, { slug: c.slug, applicantName: 'Asha', applicantEmail: 'asha@example.test', applicantUserId: 50, dateOfBirth: DOB, karateGrade: '2nd Dan' }))
      .rejects.toMatchObject({ code: 'one_application', message: expect.stringContaining('HR') });
  });

  it('is held by the database too: one open application per account (0113)', async () => {
    const a = await post({ city: 'Pune' });
    const [v] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, a.id));
    const row = (ref: string, email: string) => ({ vacancyId: v.id, reference: ref, applicantName: 'X', applicantEmail: email, applicantUserId: 50, status: 'received' as const });
    await db.insert(w.jobApplications).values(row('MMAKF-JOB-T-1', 'x1@example.test'));
    await expect(db.insert(w.jobApplications).values(row('MMAKF-JOB-T-2', 'x2@example.test'))).rejects.toThrow();
  });
});

describe('messages and notices, in-house', () => {
  async function applied() {
    const a = await post();
    const r = await applyForVacancy(db, { slug: a.slug, applicantName: 'Asha', applicantEmail: 'asha@example.test', applicantUserId: 50, dateOfBirth: DOB, karateGrade: '2nd Dan' });
    const [row] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.reference, r.reference));
    return row;
  }

  it('lets the applicant write about their own application only', async () => {
    const app = await applied();
    await sendApplicantMessage(db, 50, app.reference, 'When is the practical?');
    await expect(sendApplicantMessage(db, 51, app.reference, 'Not mine')).rejects.toMatchObject({ code: 'not_found' });
    await expect(sendApplicantMessage(db, 50, app.reference, '   ')).rejects.toMatchObject({ code: 'bad_input' });
    expect((await deskUnread(db, [app.id])).get(app.id)).toBe(1);
    const t = await deskThread(db, reader, app.id);
    expect(t.messages.map((m: any) => m.body)).toEqual(['When is the practical?']);
    expect((await deskUnread(db, [app.id])).get(app.id)).toBeUndefined();
  });

  it('a reply from the desk needs hiring:write and reaches the applicant as a push notice, not an email', async () => {
    const app = await applied();
    await expect(sendStaffMessage(db, ctx(reader), app.id, 'Hello')).rejects.toThrow();
    await sendStaffMessage(db, ctx(), app.id, 'The practical is on Monday at 10.');
    expect(await applicantUnread(db, 50)).toBe(1);
    const notes = await db.select().from(s.notifications).where(eq(s.notifications.userId, 50));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ channel: 'in_app', linkUrl: `/my/applications#${app.reference}` });
    const [ev] = await db.select().from(s.domainEvents).where(eq(s.domainEvents.id, notes[0].domainEventId));
    expect(ev.eventType).toBe('JOB_APPLICATION_MESSAGE');
    // Not essential, so the email fan-out never mails it; push carries it.
    for (const t of APPLICATION_TOPICS) expect((NOTIFIABLE as any)[t].essential).toBe(false);
    // Reading the page marks it read.
    const mine = await myApplicationsDesk(db, 50);
    expect(mine[0].messages.map((m: any) => m.body)).toEqual(['The practical is on Monday at 10.']);
    expect(await applicantUnread(db, 50)).toBe(0);
  });

  it('turns push on for the application topics without overriding a choice, and tells applicants of every move', async () => {
    const app = await applied();
    await db.insert(s.notificationPreferences).values({ userId: 50, topic: 'JOB_APPLICATION_MESSAGE', channelPush: false });
    await turnOnApplicationNotices(db, 50);
    const prefs = await db.select().from(s.notificationPreferences).where(eq(s.notificationPreferences.userId, 50));
    expect(prefs.find((p: any) => p.topic === 'JOB_APPLICATION_UPDATED')).toMatchObject({ channelPush: true, channelEmail: false });
    expect(prefs.find((p: any) => p.topic === 'JOB_APPLICATION_MESSAGE').channelPush).toBe(false);
    await noticeForChange(db, app.id, 'rejected');
    const [n] = await db.select().from(s.notifications).where(eq(s.notifications.userId, 50));
    expect(n.title).toContain('not taken forward');
    // An application made without an account has nowhere in-house to be told.
    const b = await post({ city: 'Nagpur' });
    const r = await applyForVacancy(db, { slug: b.slug, applicantName: 'Old', applicantEmail: 'old@example.test', dateOfBirth: DOB, karateGrade: '2nd Dan' });
    const [old] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.reference, r.reference));
    expect(await noticeForChange(db, old.id, 'stage')).toBeNull();
  });
});

describe('courses for a candidate not taken forward', () => {
  const course = (slug: string, title: string, category: string | null, summary = '') => ({ id: 0, slug, title, summary, category, level: null, estimatedHours: null, certificateOnCompletion: false, hasFreePreview: false, lessonCount: 0, delivery: {} as any, ways: [] });
  const catalogue = [
    course('kids', "Children's karate", 'children'),
    course('dan-prep', 'Dan grading preparation', 'grading-preparation', 'Kata and kihon for the black-belt examination'),
    course('instructor', 'Instructor development', 'instructor-development', 'Teaching and coaching'),
  ];

  it('suggests what closes the gap: a grade first, then teaching experience', () => {
    const recs = recommendCourses({ departmentCode: 'INSTRUCTION', title: 'Cluster Head Instructor', requiredGrade: '2nd Dan', karateGrade: '1st Dan', minExperienceYears: 5, yearsExperience: 2 }, catalogue as any);
    expect(recs.map((r) => r.slug)).toEqual(['dan-prep', 'instructor']);
    expect(recs[0].reason).toContain('2nd Dan');
  });

  it('suggests nothing it cannot find, and nothing when the catalogue is empty', () => {
    expect(recommendCourses({ departmentCode: 'FINANCE', title: 'Accountant' }, catalogue as any)).toEqual([]);
    expect(recommendCourses({ departmentCode: 'INSTRUCTION' }, [])).toEqual([]);
  });
});

describe('the offer letter', () => {
  it('is the one email, and says where to answer', () => {
    const m = offerLetterEmail({ applicantName: 'Asha', reference: 'MMAKF-JOB-2026-X', title: 'District Manager', employmentType: 'permanent', proposedStartOn: '2027-01-01', expiresOn: '2026-12-15', pay: '₹24,00,000 – ₹41,00,000 a year' });
    expect(m.subject).toBe('Offer of appointment: District Manager (MMAKF-JOB-2026-X)');
    expect(m.text).toContain('Please accept or decline by 2026-12-15.');
    expect(m.text).toContain('/my/applications');
  });
});
