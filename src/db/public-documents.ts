// Official documents the public can read: the door to the governance register.
//
// governance-ops.ts registers a document, publishes a version with its text
// and a checksum, and resolves which version was in force on a date. Until
// this module, no public page showed any of it: a federation could publish its
// privacy notice and nobody outside the office could read it.
//
// Only documents that are ACTIVE, classified PUBLIC and have a version IN FORCE
// today are served. A draft, a restricted paper or a document whose versions
// have all lapsed is simply not here, and the page answers 404.
//
// The wording is the federation's. Nothing in the code writes a policy: the
// office registers the document and publishes its text at /admin/governance.

import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import * as s from './schema';
import { currentVersion } from './governance-ops';

type DB = any;

/** The privacy notice's code in the register; www.mmakf.in/privacy shows its version in force. */
export const PRIVACY_NOTICE_CODE = 'MMAKF-DOC-PRIVACY';

/** The terms of service; www.mmakf.in/terms shows its version in force. */
export const TERMS_CODE = 'MMAKF-DOC-TERMS';

/** How to ask for deletion, correction or restriction; shown on www.mmakf.in/data-deletion above the request form. */
export const DATA_RIGHTS_CODE = 'MMAKF-DOC-DATA-RIGHTS';

/**
 * The three addresses Meta's app settings ask for, and the register document
 * each one shows. A page whose document is not yet published answers 404 —
 * except /data-deletion, whose request form works from the start.
 */
export const LEGAL_PAGES = [
  { path: '/privacy-policy', code: PRIVACY_NOTICE_CODE, label: 'Privacy policy' },
  { path: '/terms', code: TERMS_CODE, label: 'Terms of service' },
  { path: '/data-deletion', code: DATA_RIGHTS_CODE, label: 'Data deletion and your rights' },
] as const;

export const CATEGORY_LABEL: Record<string, string> = {
  constitution: 'Constitution',
  byelaw: 'Bye-laws',
  policy: 'Policies',
  regulation: 'Regulations',
  form: 'Forms',
};

export interface PublishedDocument {
  code: string;
  title: string;
  category: string;
  summary: string | null;
  issuingBody: string;
  version: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  approvedOn: string | null;
  approvedUnder: string | null;
  publishedAt: Date | null;
  bodyMarkdown: string | null;
  fileUrl: string | null;
  sha256: string | null;
}

/** Today's date in India, which is the date a member reading the page means. */
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/;

/** One public document as it stands today, or null when there is nothing to show. */
export async function publishedDocument(db: DB, code: string, asOf: string = istToday()): Promise<PublishedDocument | null> {
  const c = String(code ?? '').trim();
  if (!CODE_RE.test(c)) return null;
  const doc = (await db.select().from(s.officialDocuments).where(eq(s.officialDocuments.code, c)).limit(1))[0];
  if (!doc || !doc.active || doc.classification !== 'public') return null;
  const res = await currentVersion(db, doc.code, asOf, null);
  const v: any = res.status === 'in_force' ? res.version : null;
  if (!v) return null;
  return {
    code: doc.code,
    title: doc.title,
    category: doc.category,
    summary: doc.summary ?? null,
    issuingBody: doc.issuingBody ?? 'MMAKF',
    version: v.version,
    effectiveFrom: v.effectiveFrom ?? null,
    effectiveTo: v.effectiveTo ?? null,
    approvedOn: v.approvedOn ?? null,
    approvedUnder: v.approvedUnder ?? null,
    publishedAt: v.publishedAt ?? null,
    bodyMarkdown: v.bodyMarkdown ?? null,
    fileUrl: v.fileUrl ?? null,
    sha256: v.fileSha256 ?? null,
  };
}

export interface PublishedDocumentRow {
  code: string;
  title: string;
  category: string;
  version: string;
  effectiveFrom: string | null;
}

/** Every public document with a version in force today, for the /documents index. Two queries. */
export async function publishedDocuments(db: DB, asOf: string = istToday(), limit = 200): Promise<PublishedDocumentRow[]> {
  const docs = await db.select().from(s.officialDocuments)
    .where(and(eq(s.officialDocuments.active, true), eq(s.officialDocuments.classification, 'public')))
    .orderBy(asc(s.officialDocuments.category), asc(s.officialDocuments.title))
    .limit(limit);
  if (!docs.length) return [];
  const versions = await db.select().from(s.documentVersions).where(and(
    inArray(s.documentVersions.documentId, docs.map((d: any) => d.id)),
    inArray(s.documentVersions.status, ['published', 'superseded']),
    isNotNull(s.documentVersions.effectiveFrom),
    lte(s.documentVersions.effectiveFrom, asOf),
    or(isNull(s.documentVersions.effectiveTo), gte(s.documentVersions.effectiveTo, asOf)),
  )).orderBy(desc(s.documentVersions.effectiveFrom), desc(s.documentVersions.id));
  const inForce = new Map<number, any>();
  for (const v of versions) if (!inForce.has(v.documentId)) inForce.set(v.documentId, v);
  return docs
    .filter((d: any) => inForce.has(d.id))
    .map((d: any) => ({ code: d.code, title: d.title, category: d.category, version: inForce.get(d.id).version, effectiveFrom: inForce.get(d.id).effectiveFrom ?? null }));
}
