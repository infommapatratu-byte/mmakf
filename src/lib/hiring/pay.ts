// Pay held against the market: is an approved figure backed by current,
// reviewed evidence? Pure, so the desk, the approval act and the tests read
// the same answer.
//
// Owner's specification of 25 December 2026 (Hiring.md, Compensation):
// "Research comparable role, seniority, location and engagement using
// multiple current sources. Store links, dates, currency, period, confidence
// and review date. Flag stale bands and hold unsupported figures for review.
// Separate fixed pay, variable range including zero, commission, benefits,
// target and attainable maximum."
//
//   EVIDENCE is a source's range for a comparable role: its link, the date the
//   source gives, currency, period, confidence. Gathered evidence counts only
//   once a named person accepts it (a draft is never a fact).
//   SUPPORTED means at least two accepted, current sources in the figure's own
//   currency, and a figure whose top sits within the sources' range (or no
//   more than a tenth above its highest point). Above that it is UNSUPPORTED;
//   wholly below every source's low end it is BELOW MARKET. Either way it is
//   held for a person's review: approving it needs a written reason.
//   STALE means the band's review date has passed, or its newest accepted
//   source is more than 18 months old.
//
// No figure lives in this file. Bands and evidence are rows in the database.

export const EVIDENCE_MIN_SOURCES = 2;
export const EVIDENCE_MAX_AGE_MONTHS = 18;
/** How far above the highest source a figure may sit and still be called supported. */
export const EVIDENCE_TOLERANCE = 0.1;
/** A band's review date, counted from the day its evidence is accepted. */
export const REVIEW_AFTER_MONTHS = 6;

export const CONFIDENCE = ['high', 'medium', 'low'] as const;
export type Confidence = (typeof CONFIDENCE)[number];
export const PERIODS = ['month', 'year'] as const;
export type PayPeriod = (typeof PERIODS)[number];

export interface Evidence {
  currency: string;
  period: string;
  lowMinor: number | null;
  highMinor: number | null;
  medianMinor?: number | null;
  /** As the source dates itself: YYYY, YYYY-MM or YYYY-MM-DD; null when undated. */
  sourceDate: string | null;
  confidence: string;
  status: string;
}

export interface Figure {
  currency: string | null;
  period: string | null;
  minMinor: number | null;
  maxMinor: number | null;
}

export type SupportState = 'supported' | 'unsupported' | 'below' | 'thin' | 'none' | 'awaiting' | 'stale';

export const SUPPORT_LABEL: Record<SupportState, string> = {
  supported: 'Backed by market evidence',
  unsupported: 'Above the market evidence',
  below: 'Below the market evidence',
  thin: 'Only one accepted source',
  none: 'No market evidence',
  awaiting: 'Evidence gathered, waiting for review',
  stale: 'Evidence out of date',
};

export interface Support {
  state: SupportState;
  /** Accepted, current sources in the figure's currency. */
  sources: number;
  /** Gathered sources nobody has reviewed yet. */
  awaiting: number;
  /** The accepted sources' range, in the figure's period. */
  lowMinor: number | null;
  highMinor: number | null;
  text: string;
}

/** A source's amount in another period: month and year convert; anything else does not. */
export function inPeriod(amount: number, from: string, to: string): number | null {
  if (from === to) return amount;
  if (from === 'month' && to === 'year') return amount * 12;
  if (from === 'year' && to === 'month') return Math.round(amount / 12);
  return null;
}

/** Months between a source's own date and today; null when it gives none. */
export function ageMonths(sourceDate: string | null | undefined, today: string): number | null {
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(String(sourceDate ?? ''));
  const t = /^(\d{4})-(\d{2})/.exec(today);
  if (!m || !t) return null;
  return (Number(t[1]) - Number(m[1])) * 12 + (Number(t[2]) - Number(m[2] ?? '1'));
}

/** "a month", "a year", "an hour": the period as a reader says it. */
export function perPhrase(period: string | null | undefined): string {
  const p = String(period ?? '');
  if (!p) return '';
  if (p === 'engagement') return 'for the engagement';
  return `${/^[aeiouh]/.test(p) && p !== 'year' ? 'an' : 'a'} ${p}`;
}

export const money = (minor: number, currency: string) => {
  const major = minor / 100;
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(major);
  } catch {
    return `${currency} ${Math.round(major).toLocaleString('en-US')}`;
  }
};

/**
 * Whether a figure is backed by the evidence. `reviewBy` is the band's review
 * date (YYYY-MM-DD), when it has one; `today` is YYYY-MM-DD.
 */
export function payBacking(figure: Figure, evidence: readonly Evidence[], today: string, reviewBy?: string | null): Support {
  const currency = String(figure.currency ?? '').toUpperCase();
  const period = String(figure.period ?? '');
  // Only sources in the figure's own currency can ever back it, so only they are waiting on a reviewer for it.
  const awaiting = evidence.filter((e) => e.status === 'proposed' && e.currency.toUpperCase() === currency).length;
  const usable = evidence.filter((e) => e.status === 'accepted' && e.currency.toUpperCase() === currency)
    .map((e) => ({
      low: e.lowMinor == null ? null : inPeriod(e.lowMinor, e.period, period),
      high: e.highMinor == null ? null : inPeriod(e.highMinor, e.period, period),
      age: ageMonths(e.sourceDate, today),
    }))
    .filter((e) => e.low != null || e.high != null);
  const current = usable.filter((e) => e.age == null || e.age <= EVIDENCE_MAX_AGE_MONTHS);
  const lows = current.map((e) => e.low).filter((x): x is number => x != null);
  const highs = current.map((e) => e.high ?? e.low).filter((x): x is number => x != null);
  const lowMinor = lows.length ? Math.min(...lows) : null;
  const highMinor = highs.length ? Math.max(...highs) : null;
  const range = lowMinor != null && highMinor != null ? `${money(lowMinor, currency)}–${money(highMinor, currency)} ${perPhrase(period)}` : '';
  const base = { sources: current.length, awaiting, lowMinor, highMinor };

  if (!usable.length) {
    return awaiting
      ? { ...base, state: 'awaiting', text: `${awaiting} ${awaiting === 1 ? 'source' : 'sources'} gathered: accept or reject ${awaiting === 1 ? 'it' : 'them'} before the figure counts as backed.` }
      : { ...base, state: 'none', text: 'No accepted market evidence in this currency and period: add at least two current sources.' };
  }
  if ((reviewBy && reviewBy < today) || !current.length) {
    return { ...base, state: 'stale', text: reviewBy && reviewBy < today ? `The review date (${reviewBy}) has passed: look at the evidence again.` : `Every accepted source is more than ${EVIDENCE_MAX_AGE_MONTHS} months old: add current ones.` };
  }
  if (current.length < EVIDENCE_MIN_SOURCES) {
    return { ...base, state: 'thin', text: `One accepted source (${range}): add another before the figure counts as backed.` };
  }
  const top = figure.maxMinor ?? figure.minMinor;
  if (top == null) return { ...base, state: 'none', text: 'There is no figure to check.' };
  if (highMinor != null && top > highMinor * (1 + EVIDENCE_TOLERANCE)) {
    return { ...base, state: 'unsupported', text: `The top of the figure, ${money(top, currency)}, is above every accepted source (${range}). Approving it needs a written reason.` };
  }
  if (lowMinor != null && top < lowMinor) {
    return { ...base, state: 'below', text: `The whole figure is below every accepted source (${range}). Approving it needs a written reason.` };
  }
  return { ...base, state: 'supported', text: `Within the accepted evidence: ${current.length} sources, ${range}.` };
}

/** Today plus the review interval, as YYYY-MM-DD. */
export function reviewDateFrom(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + REVIEW_AFTER_MONTHS, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// ─── A post's pay, in its parts ─────────────────────────────────────────────

/** The parts of pay a post may have beyond its fixed range. */
export interface PayParts {
  /** Variable pay runs from zero to this; zero delivery can mean zero variable pay. */
  variableMaxMinor?: number | null;
  /** What the variable pay is paid for, and how it is judged. */
  variableBasis?: string | null;
  commission?: string | null;
  benefits?: string | null;
  /** Fixed plus variable at the expected standard of delivery. */
  targetMinor?: number | null;
  /** The most the post can earn in the period. */
  maxAttainableMinor?: number | null;
}

/** What is wrong with a post's pay parts; empty when they hang together. */
export function payPartsProblems(fixed: Figure, parts: PayParts): string[] {
  const out: string[] = [];
  const fixedTop = fixed.maxMinor ?? fixed.minMinor;
  const v = parts.variableMaxMinor ?? null;
  if (v != null && v < 0) out.push('Variable pay cannot be negative.');
  if (v != null && v > 0 && !String(parts.variableBasis ?? '').trim()) out.push('Say what the variable pay is paid for, and how delivery is judged.');
  if (parts.targetMinor != null && fixed.minMinor != null && parts.targetMinor < fixed.minMinor) out.push('The target cannot be below the fixed pay.');
  if (parts.maxAttainableMinor != null && parts.targetMinor != null && parts.maxAttainableMinor < parts.targetMinor) out.push('The attainable maximum cannot be below the target.');
  if (parts.maxAttainableMinor != null && fixedTop != null && v != null && parts.maxAttainableMinor > fixedTop + v && !String(parts.commission ?? '').trim()) {
    out.push('The attainable maximum is more than fixed plus variable pay: say what commission makes up the difference.');
  }
  return out;
}

/** The plain-words lines a job page shows for the parts, in a fixed order. */
export function payPartsLines(currency: string, period: string, parts: PayParts): Array<{ label: string; text: string }> {
  const out: Array<{ label: string; text: string }> = [];
  const per = period ? ` ${perPhrase(period)}` : '';
  if (parts.variableMaxMinor != null && parts.variableMaxMinor > 0) {
    out.push({ label: 'Variable pay', text: `${money(0, currency)} to ${money(parts.variableMaxMinor, currency)}${per}, on what you deliver${parts.variableBasis ? `: ${parts.variableBasis.trim()}` : ''}. With no qualifying delivery it can be nothing.` });
  }
  if (String(parts.commission ?? '').trim()) out.push({ label: 'Commission', text: String(parts.commission).trim() });
  if (parts.targetMinor != null) out.push({ label: 'At target', text: `${money(parts.targetMinor, currency)}${per}, fixed and variable together.` });
  if (parts.maxAttainableMinor != null) out.push({ label: 'Most you can earn', text: `${money(parts.maxAttainableMinor, currency)}${per}.` });
  if (String(parts.benefits ?? '').trim()) out.push({ label: 'Benefits', text: String(parts.benefits).trim() });
  return out;
}
