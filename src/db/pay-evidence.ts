// Market evidence for pay, and the hold on figures it does not back.
//
// Owner's specification of 25 December 2026 (Hiring.md, Compensation):
// "Research comparable role, seniority, location and engagement using
// multiple current sources. Store links, dates, currency, period, confidence
// and review date. Flag stale bands and hold unsupported figures for review."
//
// The verdict is pure (src/lib/hiring/pay.ts payBacking). This module reads
// the evidence a figure is judged against, and records what people decide
// about it:
//
//   · A BAND is a level, in one department or in any. Its evidence is every
//     source for that level in that department or in any department. The
//     figure's currency picks the market: rupees for India, dollars, pounds
//     and the rest for posts abroad. A source in another currency is shown
//     but never counted.
//   · GATHERED evidence is proposed. Anyone with hiring:write may add a
//     source; only hiring:decide accepts or rejects one, after opening its
//     link. A rejected source stays, with the reason, so it is not gathered
//     twice.
//   · The hold itself (approving a figure the evidence does not back needs a
//     written reason) is in src/db/recruitment.ts approveSalary and
//     approvePayScales, where figures are approved.

import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import * as w from './workforce.schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere } from '@/lib/rbac';
import { isLevel } from '@/lib/hiring/policy';
import { payBacking, CONFIDENCE, type Evidence, type Figure, type Support } from '@/lib/hiring/pay';
import { isUniqueViolation } from './pgerror';

type DB = any;

export class PayEvidenceError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PayEvidenceError';
    this.code = code;
  }
}
export const isPayEvidenceError = (e: unknown): e is PayEvidenceError => e instanceof PayEvidenceError;

/** The periods a source may state its pay in. Month and year convert into each other; an hourly rate is compared only with an hourly figure. */
export const EVIDENCE_PERIODS = ['month', 'year', 'hour'] as const;
export const ENGAGEMENTS = { 'full-time': 'Full time', contract: 'Contract', freelance: 'Freelance', internship: 'Internship' } as const;
export const MARKETS = { india: 'India', international: 'Abroad' } as const;
export const EVIDENCE_STATUS_LABEL: Record<string, string> = { proposed: 'Waiting for review', accepted: 'Accepted', rejected: 'Rejected' };
/** Shortest reason that counts as written: "ok" is not a reason. */
export const REASON_MIN = 10;
const PAGE = 50;
const BULK = 200;

/** Today's date in India, the date the federation's reviewers mean. */
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

const clean = (v: unknown, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** An amount typed in major units ("25,000" or "25000.50"), as integer minor units; null when blank. */
export function minorFrom(v: unknown): number | null {
  const t = String(v ?? '').replace(/[,\s]/g, '');
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new PayEvidenceError('bad_amount', `"${clean(v, 20)}" is not an amount: write digits, such as 25000.`);
  return Math.round(Number(t) * 100);
}

export interface Band {
  level: string;
  /** The department's code; null or blank for a band that covers every department. */
  departmentCode?: string | null;
}

/** Evidence for one band, accepted first: every source for the level in that department or in any. Rejected sources are left out. */
export async function bandEvidence(db: DB, band: Band) {
  return (await bandsEvidence(db, [band])).get(bandKey(band)) ?? [];
}

const bandKey = (b: Band) => `${b.level}|${clean(b.departmentCode, 30).toUpperCase()}`;

/** Evidence for several bands in one read, keyed by "level|DEPT" ("level|" for any department). */
export async function bandsEvidence(db: DB, bands: Band[]): Promise<Map<string, any[]>> {
  const out = new Map<string, any[]>();
  const levels = [...new Set(bands.map((b) => b.level).filter(Boolean))];
  if (!levels.length) return out;
  const rows: any[] = await db.select().from(w.payEvidence)
    .where(and(inArray(w.payEvidence.level, levels), inArray(w.payEvidence.status, ['proposed', 'accepted'])))
    .orderBy(asc(w.payEvidence.status), desc(w.payEvidence.sourceDate), asc(w.payEvidence.id));
  for (const b of bands) {
    const dept = clean(b.departmentCode, 30).toUpperCase();
    out.set(bandKey(b), rows.filter((r) => r.level === b.level && (!r.departmentCode || (dept && r.departmentCode === dept))));
  }
  return out;
}

/** A row as payBacking reads it. */
export const asEvidence = (r: any): Evidence => ({
  currency: r.currency, period: r.period,
  lowMinor: r.lowMinor == null ? null : Number(r.lowMinor), highMinor: r.highMinor == null ? null : Number(r.highMinor),
  medianMinor: r.medianMinor == null ? null : Number(r.medianMinor),
  sourceDate: r.sourceDate, confidence: r.confidence, status: r.status,
});

/** Whether the evidence backs a figure: the verdict, its words, and the evidence it was judged on. */
export function judge(figure: Figure, rows: any[], today: string = istToday(), reviewBy?: string | null): Support {
  return payBacking(figure, rows.map(asEvidence), today, reviewBy ?? null);
}

/** The sentence an approver reads when a figure is held. */
export function heldText(support: Support): string {
  return `Held for review: ${support.text.replace(/\s*Approving it needs a written reason\.$/, '')} To approve it all the same, write why (at least ${REASON_MIN} characters).`;
}

export interface EvidenceInput {
  level: unknown; departmentCode?: unknown; market?: unknown; roleCompared: unknown; location: unknown; engagement?: unknown;
  sourceName: unknown; url: unknown; sourceDate?: unknown; currency: unknown; period: unknown;
  low?: unknown; high?: unknown; median?: unknown; confidence: unknown; note?: unknown;
}

/** Add a source, as proposed. Someone with hiring:decide accepts it after opening the link. */
export async function addEvidence(db: DB, ctx: AuditContext, input: EvidenceInput, today: string = istToday()) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const level = clean(input.level, 30);
  if (!isLevel(level)) throw new PayEvidenceError('bad_evidence', 'Choose the level the source is for.');
  const departmentCode = clean(input.departmentCode, 30).toUpperCase() || null;
  if (departmentCode && !/^[A-Z][A-Z0-9_-]{1,29}$/.test(departmentCode)) throw new PayEvidenceError('bad_evidence', 'Choose a department, or any department.');
  const market = clean(input.market, 20) === 'international' ? 'international' : 'india';
  const roleCompared = clean(input.roleCompared, 200);
  const location = clean(input.location, 120);
  if (!roleCompared || !location) throw new PayEvidenceError('bad_evidence', 'Say which role the source describes, and where.');
  const engagement = clean(input.engagement, 20) || 'full-time';
  if (!(engagement in ENGAGEMENTS)) throw new PayEvidenceError('bad_evidence', 'Choose full time, contract, freelance or internship.');
  const sourceName = clean(input.sourceName, 120);
  const url = clean(input.url, 500);
  if (!sourceName) throw new PayEvidenceError('bad_evidence', 'Name the source.');
  if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) throw new PayEvidenceError('bad_evidence', 'Give the link to the page the figures are on, starting https://.');
  const sourceDate = clean(input.sourceDate, 10) || null;
  if (sourceDate && !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(sourceDate)) throw new PayEvidenceError('bad_evidence', 'Write the source\'s date as 2026, 2026-07 or 2026-07-25, or leave it blank when the source gives none.');
  if (sourceDate && sourceDate > today) throw new PayEvidenceError('bad_evidence', 'The source\'s date is in the future.');
  const currency = clean(input.currency, 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new PayEvidenceError('bad_evidence', 'The currency is a three-letter code such as INR or USD.');
  const period = clean(input.period, 10);
  if (!(EVIDENCE_PERIODS as readonly string[]).includes(period)) throw new PayEvidenceError('bad_evidence', 'Say whether the figures are a month, a year or an hour.');
  const lowMinor = minorFrom(input.low);
  const highMinor = minorFrom(input.high);
  const medianMinor = minorFrom(input.median);
  if (lowMinor == null && highMinor == null) throw new PayEvidenceError('bad_evidence', 'Give the source\'s low end, its high end, or both.');
  if (lowMinor != null && highMinor != null && lowMinor > highMinor) throw new PayEvidenceError('bad_evidence', 'The low end is above the high end.');
  const confidence = clean(input.confidence, 10);
  if (!(CONFIDENCE as readonly string[]).includes(confidence)) throw new PayEvidenceError('bad_evidence', 'Say how far the source can be trusted: high, medium or low.');
  const note = clean(input.note, 500) || null;
  try {
    const [row] = await db.insert(w.payEvidence).values({
      level, departmentCode, market, roleCompared, location, engagement, sourceName, url, sourceDate, currency, period,
      lowMinor, highMinor, medianMinor, confidence, seenOn: 'page', note, status: 'proposed',
      gatheredBy: ctx.principal.label, gatheredByUserId: ctx.principal.userId ?? null,
    }).returning();
    await writeAudit(db, ctx, { entityType: 'pay_evidence', entityId: row.id, action: 'create', newValue: { level, departmentCode, sourceName, url, currency, period, status: 'proposed' } });
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw new PayEvidenceError('duplicate', 'That source is already held for this level and role.');
    throw e;
  }
}

/**
 * Accept or reject sources. Accepting is for proposed sources only. Rejecting
 * takes a proposed or an accepted one out of the count, and needs the reason.
 */
export async function reviewEvidence(db: DB, ctx: AuditContext, ids: unknown[], decision: 'accepted' | 'rejected', note?: unknown) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  if (decision !== 'accepted' && decision !== 'rejected') throw new PayEvidenceError('bad_decision', 'Accept or reject.');
  const list = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, BULK);
  if (!list.length) throw new PayEvidenceError('none', 'Tick the sources first.');
  const why = clean(note, 500);
  if (decision === 'rejected' && why.length < 3) throw new PayEvidenceError('reason', 'Say why the source is rejected: a broken link, figures that do not match the page, a role that is not comparable.');
  const from = decision === 'accepted' ? ['proposed'] : ['proposed', 'accepted'];
  const rows: any[] = await db.update(w.payEvidence).set({
    status: decision, reviewedByUserId: ctx.principal.userId ?? null, reviewedByLabel: ctx.principal.label,
    reviewedAt: new Date(), reviewNote: why || null, updatedAt: new Date(),
  }).where(and(inArray(w.payEvidence.id, list), inArray(w.payEvidence.status, from))).returning({ id: w.payEvidence.id, level: w.payEvidence.level });
  for (const r of rows) {
    await writeAudit(db, why ? { ...ctx, reason: why } : ctx, { entityType: 'pay_evidence', entityId: r.id, action: decision === 'accepted' ? 'approve' : 'reject', newValue: { status: decision } });
  }
  return { changed: rows.length, skipped: list.length - rows.length };
}

export interface EvidenceFilters { status?: string; level?: string; page?: number }

/** The desk's list: fifty to a page, the sources waiting for review first by default. */
export async function evidenceList(db: DB, f: EvidenceFilters = {}) {
  const conds: any[] = [];
  const status = f.status && f.status in EVIDENCE_STATUS_LABEL ? f.status : '';
  if (status) conds.push(eq(w.payEvidence.status, status));
  if (f.level && isLevel(f.level)) conds.push(eq(w.payEvidence.level, f.level));
  const where = conds.length ? and(...conds) : undefined;
  const page = Math.max(1, Math.min(1000, Math.trunc(Number(f.page) || 1)));
  const [rows, [{ n }]] = await Promise.all([
    db.select().from(w.payEvidence).where(where)
      .orderBy(asc(w.payEvidence.level), asc(w.payEvidence.departmentCode), asc(w.payEvidence.currency), asc(w.payEvidence.id))
      .limit(PAGE).offset((page - 1) * PAGE),
    db.select({ n: sql<number>`count(*)::int` }).from(w.payEvidence).where(where),
  ]);
  return { rows, total: Number(n), page, pages: Math.max(1, Math.ceil(Number(n) / PAGE)) };
}

/** How many sources stand in each state. */
export async function evidenceCounts(db: DB): Promise<Record<'proposed' | 'accepted' | 'rejected', number>> {
  const rows: any[] = await db.select({ status: w.payEvidence.status, n: sql<number>`count(*)::int` }).from(w.payEvidence).groupBy(w.payEvidence.status);
  const out = { proposed: 0, accepted: 0, rejected: 0 };
  for (const r of rows) if (r.status in out) (out as any)[r.status] = Number(r.n);
  return out;
}

/** Bands whose approved figure is past its review date, or no longer backed by current evidence: the desk's "look again" list. */
export async function staleApprovals(db: DB, today: string = istToday()) {
  const scales: any[] = await db.select().from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.status, 'approved'));
  const ev = await bandsEvidence(db, scales.map((x) => ({ level: x.level, departmentCode: x.departmentCode })));
  return scales.map((x) => ({
    scale: x,
    support: judge({ currency: x.currency, period: x.period, minMinor: Number(x.minMinor), maxMinor: x.maxMinor == null ? null : Number(x.maxMinor) },
      ev.get(bandKey({ level: x.level, departmentCode: x.departmentCode })) ?? [], today, x.reviewBy ?? null),
  })).filter((x) => x.support.state === 'stale' || (x.scale.reviewBy && x.scale.reviewBy < today));
}
