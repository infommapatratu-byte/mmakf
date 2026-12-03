// Karate India Network: enquiries and applications from karate.net.in
// (drizzle/0132), and the desk where KIN's own administrators answer them.
//
// One record per enquiry, with a reference the sender keeps. Nothing is
// charged here: customised corporate and institutional services are agreed by
// proposal ("Do not force immediate payment for customised corporate
// services"), and no KIN fee has been approved yet.
//
// Access: kin:read / kin:write (src/lib/rbac.ts), held by KIN_ADMIN, KIN_STAFF
// and SUPER_ADMIN only. An MMAKF administrator does not see these.
import { and, desc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm';
import * as s from './schema';
import { kinEnquiries } from './kin.schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere } from '../lib/rbac';

type DB = any;

export class KinEnquiryError extends Error {
  constructor(public code: string, message: string, public field?: string) {
    super(message);
    this.name = 'KinEnquiryError';
  }
}

export const KIN_ENQUIRY_KINDS = ['corporate', 'institutional', 'education', 'launch', 'partnership', 'sponsorship', 'csr', 'affiliation', 'programme', 'network', 'opportunity', 'contact'] as const;
export type KinEnquiryKind = typeof KIN_ENQUIRY_KINDS[number];
export const KIN_STATUSES = ['new', 'in_progress', 'proposal_sent', 'won', 'closed', 'spam'] as const;
export type KinStatus = typeof KIN_STATUSES[number];
export const KIN_STATUS_LABEL: Record<KinStatus, string> = {
  new: 'New', in_progress: 'In progress', proposal_sent: 'Proposal sent', won: 'Agreed', closed: 'Closed', spam: 'Spam',
};
export const KIN_KIND_LABEL: Record<KinEnquiryKind, string> = {
  corporate: 'Corporate', institutional: 'Institutional', education: 'Education', launch: 'Launch & Growth',
  partnership: 'Partnership', sponsorship: 'Sponsorship', csr: 'CSR', affiliation: 'Affiliation',
  programme: 'Programme', network: 'Network listing', opportunity: 'Opportunity', contact: 'Contact',
};

export interface KinOption { value: string; label: string }
const opts = (...pairs: Array<[string, string]>): KinOption[] => pairs.map(([value, label]) => ({ value, label }));

/** Extra questions per kind, kept in `details`. Anything else a form sends is ignored. */
export interface KinDetailField { name: string; label: string; kind: 'text' | 'number' | 'date' | 'select' | 'multi'; options?: KinOption[]; hint?: string; max?: number }

export const KIN_DELIVERY_MODELS = opts(
  ['workshop', 'One-time workshop'], ['short', 'Short-term programme'], ['recurring', 'Recurring employee programme'],
  ['annual', 'Annual engagement'], ['multi_location', 'Multi-location deployment'], ['dedicated', 'Dedicated instructor arrangement'],
  ['custom', 'Customised enterprise programme'], ['consultation', 'Institutional consultation'],
);
export const KIN_CORPORATE_INTERESTS = opts(
  ['karate', 'Corporate Karate'], ['self_defence', 'Workplace self-defence'], ['wellness', 'Corporate wellness'],
  ['leadership', 'Leadership and team development'], ['sports', 'Corporate sports'], ['affiliation', 'Corporate affiliation'],
  ['csr', 'CSR collaboration'], ['sponsorship', 'Sponsorship'], ['partnership', 'Partnership'],
);
export const KIN_BUDGETS = opts(
  ['under_1l', 'Up to ₹1 lakh'], ['1l_5l', '₹1 lakh to ₹5 lakh'], ['5l_25l', '₹5 lakh to ₹25 lakh'],
  ['25l_1cr', '₹25 lakh to ₹1 crore'], ['over_1cr', 'Above ₹1 crore'], ['discuss', 'To discuss'],
);

export const KIN_DETAIL_FIELDS: Record<KinEnquiryKind, KinDetailField[]> = {
  corporate: [
    { name: 'industry', label: 'Industry', kind: 'text', max: 120 },
    { name: 'website', label: 'Website', kind: 'text', max: 200 },
    { name: 'headquarters', label: 'Headquarters', kind: 'text', max: 160 },
    { name: 'locations', label: 'Programme locations', kind: 'text', max: 300, hint: 'Cities or sites where the programme would run.' },
    { name: 'employees', label: 'Employee strength', kind: 'number', max: 10_000_000 },
    { name: 'participants', label: 'Estimated participants', kind: 'number', max: 1_000_000 },
    { name: 'interests', label: 'Programme interests', kind: 'multi', options: KIN_CORPORATE_INTERESTS },
    { name: 'delivery', label: 'Preferred delivery model', kind: 'select', options: KIN_DELIVERY_MODELS },
    { name: 'start', label: 'Proposed commencement date', kind: 'date' },
    { name: 'budget', label: 'Budget range (optional)', kind: 'select', options: KIN_BUDGETS },
  ],
  institutional: [
    { name: 'institution_type', label: 'Type of organisation', kind: 'select', options: opts(['academy', 'Academy or club'], ['community', 'Community organisation or NGO'], ['district', 'District-level body'], ['state', 'State-level body'], ['public', 'Public-sector body'], ['other', 'Other']) },
    { name: 'participants', label: 'People the programme would reach', kind: 'number', max: 10_000_000 },
  ],
  education: [
    { name: 'institution_type', label: 'Institution', kind: 'select', options: opts(['school', 'School'], ['college', 'College'], ['university', 'University'], ['other', 'Other educational organisation']) },
    { name: 'students', label: 'Students who would take part', kind: 'number', max: 1_000_000 },
    { name: 'interests', label: 'Interested in', kind: 'multi', options: opts(['regular', 'Regular Karate classes'], ['after_school', 'Before or after-school programme'], ['self_defence', 'Self-defence workshops'], ['pe', 'Physical education integration'], ['club', 'A campus club'], ['competition', 'Competitions'], ['instructor', 'Instructor deployment']) },
  ],
  launch: [
    { name: 'stage', label: 'Where you are', kind: 'select', options: opts(['idea', 'Planning to open an academy'], ['launching', 'Opening soon'], ['operating', 'Operating an academy'], ['growing', 'Growing or adding locations']) },
    { name: 'area', label: 'Support needed', kind: 'multi', options: opts(['launch', 'Launch'], ['growth', 'Growth'], ['professionalisation', 'Professionalisation']) },
    { name: 'students', label: 'Current students, if operating', kind: 'number', max: 100_000 },
  ],
  partnership: [
    { name: 'partnership_type', label: 'Partnership type', kind: 'text', max: 120 },
    { name: 'website', label: 'Website', kind: 'text', max: 200 },
  ],
  sponsorship: [
    { name: 'sponsorship_type', label: 'What you would like to sponsor', kind: 'select', options: opts(['championship', 'A championship'], ['league', 'A league'], ['athlete', 'Athletes'], ['academy', 'An academy'], ['equipment', 'Equipment'], ['community', 'A community programme'], ['scholarship', 'Scholarships'], ['institutional', 'An institutional initiative']) },
    { name: 'budget', label: 'Budget range (optional)', kind: 'select', options: KIN_BUDGETS },
    { name: 'website', label: 'Website', kind: 'text', max: 200 },
  ],
  csr: [
    { name: 'focus', label: 'Area of interest', kind: 'select', options: opts(['rural', 'Rural Karate development'], ['athletes', 'Underprivileged athlete support'], ['women', 'Women\'s safety education'], ['schools', 'School sports development'], ['infrastructure', 'Community sports infrastructure'], ['scholarships', 'Athlete scholarships'], ['instructors', 'Instructor development'], ['inclusion', 'Inclusive participation'], ['community', 'Community development']) },
    { name: 'region', label: 'Region', kind: 'text', max: 160 },
    { name: 'budget', label: 'Budget range (optional)', kind: 'select', options: KIN_BUDGETS },
  ],
  affiliation: [
    { name: 'grade', label: 'Grade or level, if applicable', kind: 'text', max: 80 },
    { name: 'members', label: 'Members or students, for an organisation', kind: 'number', max: 10_000_000 },
  ],
  programme: [
    { name: 'participants', label: 'How many would take part', kind: 'number', max: 1_000_000 },
    { name: 'mode', label: 'Preferred mode', kind: 'select', options: opts(['in_person', 'In person'], ['online', 'Online'], ['either', 'Either']) },
  ],
  network: [
    { name: 'role', label: 'You are', kind: 'select', options: opts(['athlete', 'An athlete'], ['instructor', 'An instructor'], ['coach', 'A coach'], ['official', 'A referee, judge or technical official'], ['academy', 'An academy, club or dojo'], ['school', 'A school, college or university'], ['corporate', 'A corporate organisation'], ['partner', 'An institutional partner']) },
    { name: 'publish', label: 'I agree to a public profile once verified', kind: 'select', options: opts(['yes', 'Yes'], ['later', 'Not yet']) },
  ],
  opportunity: [
    { name: 'interest', label: 'Interested in', kind: 'select', options: opts(['careers', 'Careers'], ['instructor', 'Instructor opportunities'], ['coaching', 'Coaching'], ['official', 'Technical officials'], ['academy', 'Academy opportunities'], ['internship', 'Internships'], ['fellowship', 'Fellowships'], ['scholarship', 'Scholarships'], ['research', 'Research'], ['athlete', 'Athlete development'], ['collaboration', 'Institutional collaboration'], ['volunteering', 'Volunteering']) },
  ],
  contact: [],
};

const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const EMAIL = /^[^@\s]+@[^@\s.]+\.[^@\s]+$/;

/** "+91 98765 43210" or "98765-43210" → "+919876543210"; null when it is not a telephone number. */
export function kinPhone(input: unknown): string | null {
  const raw = clean(input, 40);
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  const local = digits.replace(/^0+/, '');
  if (/^[6-9]\d{9}$/.test(local)) return `+91${local}`;
  if (/^91[6-9]\d{9}$/.test(local)) return `+${local}`;
  return local.length >= 8 && local.length <= 15 ? `+${local}` : null;
}

export interface KinEnquiryInput {
  kind: unknown;
  topic?: unknown;
  organisation?: unknown;
  /** An organisation's application (an academy's affiliation, say): the name is required whatever the kind. */
  organisationRequired?: boolean;
  contactName: unknown;
  designation?: unknown;
  email?: unknown;
  phone?: unknown;
  city?: unknown;
  state?: unknown;
  message?: unknown;
  consent?: unknown;
  sourcePath?: unknown;
  /** The kind's own answers, by field name (multi-select values as arrays). */
  details?: Record<string, unknown>;
}

/** The whitelisted answers for a kind; a value that is not a choice is dropped with a reason. */
export function cleanKinDetails(kind: KinEnquiryKind, raw: Record<string, unknown> = {}): { details: Record<string, unknown>; problems: Array<{ field: string; message: string }> } {
  const details: Record<string, unknown> = {};
  const problems: Array<{ field: string; message: string }> = [];
  for (const f of KIN_DETAIL_FIELDS[kind]) {
    const v = raw[f.name];
    if (v === undefined || v === null || v === '') continue;
    if (f.kind === 'multi') {
      const arr = (Array.isArray(v) ? v : [v]).map((x) => clean(x, 40)).filter((x) => f.options?.some((o) => o.value === x));
      if (arr.length) details[f.name] = [...new Set(arr)];
    } else if (f.kind === 'select') {
      const x = clean(v, 40);
      if (!f.options?.some((o) => o.value === x)) { problems.push({ field: f.name, message: `${f.label}: choose one of the choices.` }); continue; }
      details[f.name] = x;
    } else if (f.kind === 'number') {
      const n = Number(clean(v, 20));
      if (!Number.isInteger(n) || n < 0 || n > (f.max ?? 10_000_000)) { problems.push({ field: f.name, message: `${f.label}: give a whole number.` }); continue; }
      details[f.name] = n;
    } else if (f.kind === 'date') {
      const x = clean(v, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(x) || Number.isNaN(Date.parse(x))) { problems.push({ field: f.name, message: `${f.label}: give a date.` }); continue; }
      details[f.name] = x;
    } else {
      details[f.name] = clean(v, f.max ?? 200);
    }
  }
  return { details, problems };
}

/** KIN-ENQ-2026-000001: Karate India Network's own numbering, never MMAKF's. */
async function allocateKinRef(db: DB, prefix: string, year: number): Promise<string> {
  const key = `KIN-${prefix}`;
  await db.insert(s.idSequences).values({ prefix: key, year, next: 1 }).onConflictDoNothing({ target: [s.idSequences.prefix, s.idSequences.year] });
  const rows = await db.update(s.idSequences).set({ next: sql`${s.idSequences.next} + 1` })
    .where(and(eq(s.idSequences.prefix, key), eq(s.idSequences.year, year))).returning({ next: s.idSequences.next });
  const n = (rows[0]?.next ?? 1) - 1;
  return `${key}-${year}-${String(n).padStart(6, '0')}`;
}

/**
 * Record an enquiry. The same telephone or email sending the same kind and
 * topic again within a day gets its first reference back (a double press).
 */
export async function submitKinEnquiry(db: DB, input: KinEnquiryInput, now = new Date()): Promise<{ ref: string; created: boolean }> {
  const kind = clean(input.kind, 20) as KinEnquiryKind;
  if (!KIN_ENQUIRY_KINDS.includes(kind)) throw new KinEnquiryError('invalid', 'That form is not recognised.');
  const contactName = clean(input.contactName, 120);
  if (contactName.length < 2) throw new KinEnquiryError('invalid', 'Give your name.', 'contactName');
  const phoneRaw = clean(input.phone, 40);
  const phone = phoneRaw ? kinPhone(phoneRaw) : null;
  if (phoneRaw && !phone) throw new KinEnquiryError('invalid', 'That telephone number does not look right; for example 98765 43210.', 'phone');
  const email = clean(input.email, 254).toLowerCase() || null;
  if (email && !EMAIL.test(email)) throw new KinEnquiryError('invalid', 'That email address does not look right.', 'email');
  if (!phone && !email) throw new KinEnquiryError('invalid', 'Give a telephone number or an email address so that we can reply.', 'phone');
  const organisation = clean(input.organisation, 160) || null;
  if ((['corporate', 'institutional', 'education', 'partnership', 'sponsorship', 'csr'].includes(kind) || input.organisationRequired === true) && (!organisation || organisation.length < 2)) {
    throw new KinEnquiryError('invalid', 'Give the name of your organisation.', 'organisation');
  }
  const { details, problems } = cleanKinDetails(kind, input.details ?? {});
  if (problems.length) throw new KinEnquiryError('invalid', problems.map((p) => p.message).join(' '), problems[0].field);
  const consent = input.consent === true || input.consent === 'on' || input.consent === 'yes' || input.consent === '1';
  if (!consent) throw new KinEnquiryError('invalid', 'Please confirm that we may use these details to reply to you.', 'consent');
  const topic = clean(input.topic, 160) || null;

  const since = new Date(now.getTime() - 24 * 3600 * 1000);
  const who = [phone ? eq(kinEnquiries.phone, phone) : null, email ? eq(kinEnquiries.email, email) : null].filter(Boolean) as any[];
  const [dup] = await db.select({ ref: kinEnquiries.ref }).from(kinEnquiries)
    .where(and(eq(kinEnquiries.kind, kind), topic ? eq(kinEnquiries.topic, topic) : sql`${kinEnquiries.topic} IS NULL`, gt(kinEnquiries.createdAt, since), or(...who)))
    .limit(1);
  if (dup) return { ref: dup.ref, created: false };

  const ref = await allocateKinRef(db, 'ENQ', now.getFullYear());
  await db.insert(kinEnquiries).values({
    ref, kind, topic, organisation, contactName, designation: clean(input.designation, 120) || null,
    email, phone, city: clean(input.city, 100) || null, state: clean(input.state, 100) || null,
    details, message: cleanBlock(input.message, 3000) || null, consent,
    sourcePath: clean(input.sourcePath, 200) || null, createdAt: now, updatedAt: now,
  });
  return { ref, created: true };
}

export interface KinEnquiryView {
  id: number; ref: string; kind: KinEnquiryKind; topic: string | null; organisation: string | null; contactName: string;
  designation: string | null; email: string | null; phone: string | null; city: string | null; state: string | null;
  details: Record<string, unknown>; message: string | null; status: KinStatus; assignedUserId: number | null;
  officeNote: string | null; sourcePath: string | null; createdAt: string;
}
const view = (r: any): KinEnquiryView => ({
  id: r.id, ref: r.ref, kind: r.kind, topic: r.topic ?? null, organisation: r.organisation ?? null, contactName: r.contactName,
  designation: r.designation ?? null, email: r.email ?? null, phone: r.phone ?? null, city: r.city ?? null, state: r.state ?? null,
  details: (r.details && typeof r.details === 'object') ? r.details : {}, message: r.message ?? null, status: r.status,
  assignedUserId: r.assignedUserId ?? null, officeNote: r.officeNote ?? null, sourcePath: r.sourcePath ?? null,
  createdAt: new Date(r.createdAt).toISOString(),
});

/** The desk: newest first, a page at a time (cursor = the last id seen), optionally by kind and status. */
export async function deskKinEnquiries(db: DB, ctx: AuditContext, opts: { kind?: string | null; status?: string | null; before?: number | null; limit?: number } = {}): Promise<{ rows: KinEnquiryView[]; next: number | null; counts: Record<string, number> }> {
  assertCanAnywhere(ctx.principal, 'kin:read');
  const limit = Math.max(1, Math.min(100, opts.limit ?? 40));
  const where = [
    opts.kind && (KIN_ENQUIRY_KINDS as readonly string[]).includes(opts.kind) ? eq(kinEnquiries.kind, opts.kind) : null,
    opts.status && (KIN_STATUSES as readonly string[]).includes(opts.status) ? eq(kinEnquiries.status, opts.status) : null,
    opts.before ? lt(kinEnquiries.id, opts.before) : null,
  ].filter(Boolean) as any[];
  const rows = await db.select().from(kinEnquiries).where(where.length ? and(...where) : undefined)
    .orderBy(desc(kinEnquiries.id)).limit(limit + 1);
  const countRows: any[] = await db.select({ status: kinEnquiries.status, n: sql<number>`count(*)::int` }).from(kinEnquiries).groupBy(kinEnquiries.status);
  const counts = Object.fromEntries(countRows.map((r) => [r.status, Number(r.n)]));
  return { rows: rows.slice(0, limit).map(view), next: rows.length > limit ? rows[limit - 1].id : null, counts };
}

/** Move an enquiry on, with a note; optionally take it on yourself. */
export async function updateKinEnquiry(db: DB, ctx: AuditContext, id: number, change: { status?: unknown; note?: unknown; assignToMe?: boolean }): Promise<KinEnquiryView> {
  assertCanAnywhere(ctx.principal, 'kin:write');
  const [old] = await db.select().from(kinEnquiries).where(eq(kinEnquiries.id, id)).limit(1);
  if (!old) throw new KinEnquiryError('not_found', 'That enquiry is no longer listed.');
  const status = change.status === undefined || change.status === '' ? old.status : String(change.status);
  if (!(KIN_STATUSES as readonly string[]).includes(status)) throw new KinEnquiryError('invalid', 'Choose a status from the list.');
  const officeNote = change.note === undefined ? old.officeNote : (cleanBlock(change.note, 2000) || null);
  const assignedUserId = change.assignToMe ? (ctx.principal.userId ?? null) : old.assignedUserId;
  const [row] = await db.update(kinEnquiries).set({ status, officeNote, assignedUserId, updatedAt: new Date() }).where(eq(kinEnquiries.id, id)).returning();
  await writeAudit(db, ctx, {
    entityType: 'kin_enquiry', entityId: id, action: 'update',
    oldValue: { status: old.status, officeNote: old.officeNote ?? null, assignedUserId: old.assignedUserId ?? null },
    newValue: { status, officeNote, assignedUserId },
  });
  return view(row);
}

/** How many enquiries are waiting for a first reply. */
export async function newKinEnquiryCount(db: DB): Promise<number> {
  const rows = await db.select({ n: sql<number>`count(*)::int` }).from(kinEnquiries).where(inArray(kinEnquiries.status, ['new']));
  return Number(rows[0]?.n ?? 0);
}
