// The Knowledge Centre's moderation engine.
//
// The owner, 10 November 2026: "review need not be checked manually for all;
// create an engine that does moderation." Every article sent for review is
// read by these rules first:
//
//   BLOCK   it goes back to the author at once, with the reasons, and is not
//           published: personal data, abuse, link shorteners or raw IP
//           links, guaranteed jobs or results, a near-copy of a live article,
//           no references.
//   REVIEW  a person decides: medical or psychological claims, earnings,
//           licence or degree claims, anything that may identify a child,
//           spam patterns, a video outside the federation's media library,
//           credentials the register does not show, a very short article.
//   PASS    every rule passes and the article is published by the engine.
//
// The rules are plain and readable on purpose: an author told "returned" can
// see exactly which sentence did it, and the office can see why the engine
// published what it did. Pure functions; no database here.

import { youtubeId } from './markdown-lite';

export type Severity = 'block' | 'review' | 'note';

export interface Finding {
  rule: string;
  severity: Severity;
  message: string;
  /** The words that triggered it, as written, at most 80 characters. */
  excerpt?: string;
}

export interface ModerationInput {
  title: string;
  summary: string | null;
  bodyMarkdown: string;
  references: Array<{ title: string; url?: string | null }>;
  authorCredentials?: string | null;
}

export interface ModerationContext {
  /** Other live articles, for the near-copy check. */
  existing?: Array<{ slug: string; title: string; bodyMarkdown: string }>;
  /** YouTube ids registered and published in the federation's media library. */
  libraryVideoIds?: Set<string>;
  /** The author's grade as the register records it, if they are a member. */
  authorGrade?: string | null;
}

export interface ModerationResult {
  verdict: 'publish' | 'review' | 'return';
  findings: Finding[];
  checkedAt: string;
  version: number;
}

export const MODERATION_VERSION = 1;
export const ENGINE_NAME = 'MMAKF editorial rules (automatic check)';

/** What the engine checks, in plain words, for the writing page and the office. */
export const MODERATION_RULES: Array<{ severity: Severity; text: string }> = [
  { severity: 'block', text: 'No personal data: no phone numbers, private email addresses, Aadhaar or PAN numbers.' },
  { severity: 'block', text: 'No abusive or obscene language.' },
  { severity: 'block', text: 'No link shorteners or links to bare IP addresses.' },
  { severity: 'block', text: 'No guarantee of a job, income, selection, medal or grade.' },
  { severity: 'block', text: 'Not a copy of an article already published.' },
  { severity: 'block', text: 'At least one reference.' },
  { severity: 'review', text: 'Medical or psychological claims go to a person.' },
  { severity: 'review', text: 'Earnings, licence and degree claims go to a person (MMAKF grants no WKF, SGFI or SAI licence and no degree).' },
  { severity: 'review', text: 'Anything that may identify a child by name and age goes to a person.' },
  { severity: 'review', text: 'A video not in the federation’s media library goes to a person.' },
  { severity: 'review', text: 'Credentials the register does not show for the author go to a person.' },
  { severity: 'review', text: 'Spam patterns, and articles shorter than 800 characters, go to a person.' },
];

const clip = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 80);

function firstMatch(re: RegExp, text: string): string | null {
  const m = re.exec(text);
  return m ? clip(m[0]) : null;
}

// Whole words only, so a word inside another word never trips the rule.
const ABUSE = [
  'fuck', 'fucking', 'fucker', 'motherfucker', 'shit', 'bullshit', 'bitch', 'bastard', 'asshole', 'cunt', 'dickhead',
  'slut', 'whore', 'retard', 'retarded',
  'madarchod', 'maderchod', 'behenchod', 'bhenchod', 'benchod', 'chutiya', 'chutiye', 'gandu', 'bhosdike', 'bhosdi', 'randi', 'harami', 'kamina', 'kamine',
];
// Unicode-aware edges: a letter with a diacritic is part of the word, so the
// karate style Shitō-ryū is never read as an obscenity.
const ABUSE_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${ABUSE.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

const PHONE_RE = /(?<![\d/])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![\d/])/;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g;
const AADHAAR_RE = /(?<!\d)\d{4}[\s-]\d{4}[\s-]\d{4}(?!\d)|(?<![\d.])\d{12}(?![\d.])/;
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/;

const SHORTENERS = ['bit.ly', 'tinyurl.com', 'goo.gl', 't.co', 'cutt.ly', 'rb.gy', 'is.gd', 'ow.ly', 'shorturl.at', 'tiny.cc', 'rebrand.ly', 'buff.ly', 'lnkd.in'];
const URL_RE = /\bhttps?:\/\/[^\s)<>"']+/gi;

const GUARANTEE_RE = /\bguarantee(?:d|s)?\b[^.\n]{0,50}\b(jobs?|employment|income|salary|selection|placement|medals?|black belt|grade|grading|success|results?)\b|\b(jobs?|employment|income|selection|placement)\s+guarantee(?:d)?\b|\b100\s?%\s+(job|placement|selection|success)\b/i;
const MEDICAL_RE = /\b(cures?|cured|curing)\b|\b(heals?|healing)\s+(\w+\s+){0,2}(disease|illness|injur(y|ies)|condition|disorder)s?\b|\b(treats?|treatment for|therapy for|remedy for)\s+(\w+\s+){0,2}(diabetes|cancer|depression|anxiety|asthma|arthritis|autism|adhd|disease|disorder|illness|obesity|blood pressure)\b|\b(clinically|medically|scientifically)\s+proven\b|\bdoctors?\s+recommend/i;
const EARNINGS_RE = /\b(earn|earning|earnings|income of|salary of)\b[^.\n]{0,40}(₹|\brs\.?\s?\d|\binr\b|\blakhs?\b|\bcrores?\b|per month|a month|per year|a year)/i;
const LICENCE_RE = /\b(wkf|sgfi|sai|olympic|ioc)\b[^.\n]{0,40}\b(licen[cs]e[sd]?|certified|certification|accredited|accreditation|approved)\b|\b(mmakf|the federation)\b[^.\n]{0,60}\b(degree|diploma|university)\b/i;
const CHILD_RE = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?,?\s+(?:aged\s+)?([1-9]|1[0-7])(?:\s|-)?(?:years?|yrs?)(?:\s|-)?old\b|\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?,?\s+aged\s+([1-9]|1[0-7])\b|\b[A-Z][a-z]+\s*\(\s*([1-9]|1[0-7])\s*\)/;
const PROMO_RE = /\b(buy now|limited (time )?offer|discount code|promo code|call now|order now|dm me|whats?app (me|us)( at| on)?)\b/i;
const GRADE_RE = /\b(?:(\d{1,2})(?:st|nd|rd|th)\s+(dan|kyu)|shodan|nidan|sandan|yondan|godan|rokudan|nanadan|hachidan|kudan|judan)\b/gi;

function shingles(text: string, n = 5): Set<string> {
  const words = text.toLowerCase().replace(/[^a-z0-9ऀ-ॿ\s]/g, ' ').split(/\s+/).filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + n <= words.length; i++) out.add(words.slice(i, i + n).join(' '));
  return out;
}

/** How much of `a` is repeated in `b`, 0 to 1 (containment of 5-word sequences). */
export function overlap(a: string, b: string): number {
  const sa = shingles(a);
  if (sa.size < 10) return 0;
  const sb = shingles(b);
  let hit = 0;
  for (const x of sa) if (sb.has(x)) hit++;
  return hit / sa.size;
}

export function moderateArticle(input: ModerationInput, ctx: ModerationContext = {}, now: Date = new Date()): ModerationResult {
  const findings: Finding[] = [];
  const add = (rule: string, severity: Severity, message: string, excerpt?: string | null) =>
    findings.push({ rule, severity, message, ...(excerpt ? { excerpt } : {}) });

  const refText = input.references.map((r) => `${r.title} ${r.url ?? ''}`).join('\n');
  const prose = [input.title, input.summary ?? '', input.bodyMarkdown, input.authorCredentials ?? ''].join('\n');
  const all = `${prose}\n${refText}`;

  // ── Block ──
  const abuse = firstMatch(ABUSE_RE, all);
  if (abuse) add('abuse', 'block', 'Remove the abusive or obscene word.', abuse);

  const phone = firstMatch(PHONE_RE, prose);
  if (phone) add('personal_phone', 'block', 'Remove the phone number: articles carry no personal contact details. Readers reach the federation through its own pages.', phone);
  for (const m of all.matchAll(EMAIL_RE)) {
    if (!/^mmakf\.in$/i.test(m[1])) { add('personal_email', 'block', 'Remove the email address: only the federation’s own addresses (@mmakf.in) may appear.', clip(m[0])); break; }
  }
  const aadhaar = firstMatch(AADHAAR_RE, prose);
  if (aadhaar) add('identity_number', 'block', 'Remove the identity number (it looks like an Aadhaar number).', aadhaar);
  const pan = firstMatch(PAN_RE, prose);
  if (pan) add('identity_number', 'block', 'Remove the identity number (it looks like a PAN).', pan);

  const urls = [...all.matchAll(URL_RE)].map((m) => m[0]);
  for (const u of urls) {
    let host = '';
    try { host = new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { continue; }
    if (SHORTENERS.includes(host)) { add('link_shortener', 'block', 'Give the full address instead of a shortened link, so readers can see where it goes.', clip(u)); break; }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) { add('ip_link', 'block', 'Link to a named website, not a bare IP address.', clip(u)); break; }
  }

  const guarantee = firstMatch(GUARANTEE_RE, prose);
  if (guarantee) add('guarantee', 'block', 'Remove the guarantee: the federation promises no job, income, selection, medal or grade.', guarantee);

  if (!input.references.length) add('no_references', 'block', 'Add at least one reference.');

  for (const other of ctx.existing ?? []) {
    const o = overlap(input.bodyMarkdown, other.bodyMarkdown);
    if (o >= 0.5) { add('duplicate', 'block', `Most of this text is already published in “${other.title}”. Link to it instead of repeating it.`); break; }
    if (o >= 0.25) { add('near_duplicate', 'review', `Much of this text repeats “${other.title}”.`); break; }
  }

  // ── Review ──
  const medical = firstMatch(MEDICAL_RE, prose);
  if (medical) add('medical_claim', 'review', 'A medical or health claim: a person checks it, and health matters should point the reader to a qualified professional.', medical);
  const earnings = firstMatch(EARNINGS_RE, prose);
  if (earnings) add('earnings_claim', 'review', 'Mentions earnings: a person checks that nothing is promised.', earnings);
  const licence = firstMatch(LICENCE_RE, prose);
  if (licence) add('licence_claim', 'review', 'Mentions a licence, accreditation or degree: MMAKF grants no WKF, SGFI or SAI licence and no degree, so a person checks the wording.', licence);
  const child = firstMatch(CHILD_RE, prose);
  if (child) add('child_identity', 'review', 'May identify a child by name and age: a person checks consent.', child);

  const links = urls.length + (input.bodyMarkdown.match(/\]\(\//g) ?? []).length;
  const words = input.bodyMarkdown.split(/\s+/).filter(Boolean).length;
  if (links > 20 || (words > 0 && links > Math.max(3, words / 40))) add('many_links', 'review', 'Unusually many links for the length of the article.');
  const letters = input.bodyMarkdown.replace(/[^A-Za-z]/g, '');
  const upper = input.bodyMarkdown.replace(/[^A-Z]/g, '').length;
  if (letters.length >= 200 && upper / letters.length > 0.4) add('shouting', 'review', 'Much of the text is in capital letters.');
  const shout = firstMatch(/[!?]{4,}/, prose);
  if (shout) add('punctuation', 'review', 'Repeated exclamation or question marks.', shout);
  const promo = firstMatch(PROMO_RE, prose);
  if (promo) add('promotion', 'review', 'Reads like an advertisement.', promo);
  const lines = input.bodyMarkdown.split('\n').map((l) => l.trim()).filter((l) => l.length > 20);
  const seen = new Map<string, number>();
  for (const l of lines) seen.set(l, (seen.get(l) ?? 0) + 1);
  if ([...seen.values()].some((n) => n >= 3)) add('repetition', 'review', 'The same line appears three or more times.');

  if (input.bodyMarkdown.trim().length < 800) add('short', 'review', 'A short article (under 800 characters): a person takes a look.');

  for (const line of input.bodyMarkdown.split('\n')) {
    const t = line.trim();
    if (!/^<?https?:\/\/\S+>?$/.test(t)) continue;
    const id = youtubeId(t);
    if (id && !(ctx.libraryVideoIds?.has(id))) { add('video_unlisted', 'review', 'A video that is not in the federation’s media library: a person checks it is the federation’s own or used with permission.', clip(t)); break; }
  }

  const creds = input.authorCredentials ?? '';
  const claimed = [...creds.matchAll(GRADE_RE)].map((m) => m[0].toLowerCase());
  if (claimed.length) {
    const held = (ctx.authorGrade ?? '').toLowerCase();
    const shown = claimed.every((c) => held && (held.includes(c) || c.includes(held)));
    if (!shown) add('credentials', 'review', `The credentials name a grade (${claimed.join(', ')}) the register does not show for this author.`);
  }

  const verdict = findings.some((f) => f.severity === 'block') ? 'return'
    : findings.some((f) => f.severity === 'review') ? 'review' : 'publish';
  return { verdict, findings, checkedAt: now.toISOString(), version: MODERATION_VERSION };
}

/** The findings as one message for the author or the office. */
export function findingsText(r: ModerationResult): string {
  if (!r.findings.length) return 'Every automatic check passed.';
  return r.findings.map((f) => `${f.severity === 'block' ? 'Must change' : 'For a person to check'}: ${f.message}${f.excerpt ? ` (“${f.excerpt}”)` : ''}`).join('\n');
}
