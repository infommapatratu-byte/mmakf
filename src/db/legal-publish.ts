// Publishing the three legal pages in one press (owner, 28 November 2026:
// "I approve all ... still there is no one button approval").
//
// The drafts are the federation's own (src/data/*-draft.ts), written with AI
// help and saying so in their last line. Until now, publishing one meant
// opening the governance desk, loading the draft into two forms, registering
// the document and then publishing a version. Here it is one press on the
// approval centre, through the SAME governance functions (registerDocument,
// publishVersion), so every rule they enforce still applies:
//   · only a national content:write holder may publish;
//   · a text that still holds a [[blank]] is refused;
//   · the version is hashed, dated and kept unchanged for ever.
//
// Two kinds of blank:
//   · "approved by [[name and office of the person approving it]] on
//     [[date of approval]]" is filled from the person pressing the button and
//     today's date. An email address is never printed: an account without a
//     name shows its title, or "the MMAKF federation office".
//   · every other blank (the grievance officer, how long records are kept, the
//     refund rule) is a decision only MMAKF can make. The approval centre asks
//     for those in plain fields beside the button, and nothing is guessed.

import { eq } from 'drizzle-orm';
import * as s from './schema';
import type { AuditContext } from './federation';
import { LEGAL_PAGES, publishedDocument, istToday } from './public-documents';
import { registerDocument, publishVersion } from './governance-ops';
import { describeDeciders } from './deciders';
import { PRIVACY_NOTICE_DRAFT } from '@/data/privacy-notice-draft';
import { TERMS_DRAFT } from '@/data/terms-draft';
import { DATA_RIGHTS_DRAFT } from '@/data/data-rights-draft';

type DB = any;
interface Draft { code: string; title: string; category: string; version: string; summary: string; bodyMarkdown: string }

const DRAFTS: Record<string, Draft> = Object.fromEntries(
  [PRIVACY_NOTICE_DRAFT, TERMS_DRAFT, DATA_RIGHTS_DRAFT].map((d: any) => [d.code, d as Draft]),
);
const APPROVER_BLANK = '[[name and office of the person approving it]]';
const DATE_BLANK = '[[date of approval]]';

export class LegalPublishError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'LegalPublishError'; }
}
export const isLegalPublishError = (e: unknown): e is LegalPublishError => e instanceof LegalPublishError;

export interface LegalBlank {
  /** b0, b1 … in the order the blanks appear. */
  id: string;
  /** What to write, from the blank itself: "How long they are kept". */
  label: string;
  /** Where it goes, from the line it sits on: "Medical declarations". */
  context: string;
}

const cap = (x: string) => (x ? x[0].toUpperCase() + x.slice(1) : x);

/** The decisions a draft still needs, in order; the approver's name and the date are not among them. */
export function decisionBlanks(markdown: string): LegalBlank[] {
  const out: LegalBlank[] = [];
  let i = 0;
  for (const line of String(markdown ?? '').split('\n')) {
    const re = /\[\[[^\]]*\]\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      const blank = m[0];
      if (blank === APPROVER_BLANK || blank === DATE_BLANK) continue;
      const context = line.slice(0, m.index).replace(/\[\[[^\]]*\]\]/g, '').replace(/\*\*/g, '')
        .replace(/^[-*#>\s]+/, '').replace(/[\s:;,.–—-]+$/, '').trim();
      out.push({ id: `b${i++}`, label: cap(blank.slice(2, -2).trim()), context });
    }
  }
  return out;
}

export interface LegalWaiting {
  code: string;
  label: string;
  path: string;
  title: string;
  blanks: LegalBlank[];
  /** The draft as it stands, for reading before pressing Publish. */
  bodyMarkdown: string;
}

/** The legal pages with nothing published yet, each with the decisions it still needs. */
export async function legalWaiting(db: DB, asOf: string = istToday()): Promise<LegalWaiting[]> {
  const out: LegalWaiting[] = [];
  for (const page of LEGAL_PAGES) {
    const draft = DRAFTS[page.code];
    if (!draft) continue;
    if (await publishedDocument(db, page.code, asOf)) continue;
    out.push({ code: page.code, label: page.label, path: page.path, title: draft.title, blanks: decisionBlanks(draft.bodyMarkdown), bodyMarkdown: draft.bodyMarkdown });
  }
  return out;
}

/** "28 November 2026", the federation's date. */
function longDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Who approved, as the published page will say it — never an email address. */
async function approverText(db: DB, ctx: AuditContext): Promise<string> {
  const id = (ctx.principal as any)?.userId;
  const who = Number.isInteger(id) ? (await describeDeciders(db, [id])).get(id) : null;
  const office = who?.title && who.title !== 'Super administrator' ? who.title : null;
  const name = who?.name && !String(who.name).includes('@') ? String(who.name) : null;
  if (name && office) return `${name}, ${office}`;
  if (name) return `${name}, for the federation`;
  if (office) return `the ${office} of MMAKF`;
  return 'the MMAKF federation office';
}

function answerText(v: unknown, label: string): string {
  const t = String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) throw new LegalPublishError('missing', `Fill in "${label}" before publishing.`);
  if (t.length > 300) throw new LegalPublishError('too_long', `"${label}" can be up to 300 characters.`);
  if (/[<>]|\[\[|\]\]/.test(t)) throw new LegalPublishError('bad_input', `"${label}" cannot contain < > or double square brackets.`);
  return t;
}

/**
 * Publish one legal page from its draft: register the document if it is not
 * on the register yet, fill the blanks, and publish version 1.0 in force from
 * today. Refuses if the page is already published.
 */
export async function publishLegalDraft(db: DB, ctx: AuditContext, code: string, answers: Record<string, unknown> = {}, now: Date = new Date()) {
  const draft = DRAFTS[String(code)];
  const page = LEGAL_PAGES.find((p) => p.code === String(code));
  if (!draft || !page) throw new LegalPublishError('unknown', 'There is no such legal page to publish.');
  const today = istToday(now);
  if (await publishedDocument(db, page.code, today)) throw new LegalPublishError('already_published', `${page.label} is already published.`);

  // Fill the decisions in order, each occurrence with its own answer.
  const blanks = decisionBlanks(draft.bodyMarkdown);
  const filled = blanks.map((b) => answerText(answers[b.id], b.context ? `${b.context}: ${b.label}` : b.label));
  let k = 0;
  let body = draft.bodyMarkdown.replace(/\[\[[^\]]*\]\]/g, (blank) => {
    if (blank === APPROVER_BLANK || blank === DATE_BLANK) return blank;
    return filled[k++] ?? blank;
  });
  body = body.split(APPROVER_BLANK).join(await approverText(db, ctx)).split(DATE_BLANK).join(longDate(today));

  const [doc] = await db.select().from(s.officialDocuments).where(eq(s.officialDocuments.code, page.code)).limit(1);
  if (!doc) {
    await registerDocument(db, ctx, { code: page.code, title: draft.title, category: draft.category, summary: draft.summary, classification: 'public' });
  } else if (!doc.active || doc.classification !== 'public') {
    throw new LegalPublishError('not_public', `${page.label} is on the register but not active and public. Correct it on the governance desk first.`);
  }
  const result = await publishVersion(db, ctx, {
    documentCode: page.code,
    version: draft.version,
    content: { bodyMarkdown: body },
    effectiveFrom: today,
    approvedOn: today,
    approvedUnder: 'Approved and published from the approval centre',
  }, now);
  return { code: page.code, path: page.path, label: page.label, version: draft.version, sha256: result.sha256 };
}
