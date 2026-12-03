// Optional, kind-specific questions on a public form: what a club, a school or
// a referee is asked beyond the details everyone gives. Shared by the
// affiliation form (src/data/affiliation-form.ts) and the role application
// (src/data/role-details.ts).
//
// Every one of these questions is OPTIONAL. An application is never blocked
// on one; an answer that is not a whole number or not one of the choices is
// reported back so the applicant can correct it, and nothing else is kept.

export interface FormOption { value: string; label: string }

export interface DetailField {
  name: string;
  label: string;
  kind: 'text' | 'number' | 'select';
  options?: FormOption[];
  help?: string;
  /** Text: the longest answer kept (default 200). Number: the largest value. */
  max?: number;
}

export const opt = (...pairs: Array<[string, string]>): FormOption[] => pairs.map(([value, label]) => ({ value, label }));

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** Every grade, from no grade to 10th Dan: ten Kyu grades down to 1st Kyu, then ten Dan grades. */
export const GRADE_OPTIONS: FormOption[] = [
  { value: 'none', label: 'No grade yet' },
  ...Array.from({ length: 10 }, (_, i) => ({ value: `kyu${10 - i}`, label: `${ordinal(10 - i)} Kyu` })),
  ...Array.from({ length: 10 }, (_, i) => ({ value: `dan${i + 1}`, label: `${ordinal(i + 1)} Dan` })),
];

/** The grades a chief instructor or head coach may hold, black belt and above, or below it. */
export const INSTRUCTOR_GRADE_OPTIONS: FormOption[] = [
  { value: 'below_dan', label: 'Below black belt' },
  ...GRADE_OPTIONS.filter((o) => o.value.startsWith('dan')),
];

export interface CleanedDetails {
  details: Record<string, string | number>;
  problems: string[];
}

/**
 * The answers to `fields` found in `body` under `prefix + name`, trimmed and
 * checked. Unknown keys are ignored, so a form cannot store anything the
 * question list does not ask.
 */
export function cleanDetails(fields: readonly DetailField[], body: Record<string, unknown>, prefix = ''): CleanedDetails {
  const details: Record<string, string | number> = {};
  const problems: string[] = [];
  for (const f of fields) {
    const raw = body[prefix + f.name];
    if (raw === undefined || raw === null) continue;
    const s = String(raw).trim();
    if (!s) continue;
    if (f.kind === 'number') {
      const n = Number(s);
      if (!Number.isInteger(n) || n < 0 || n > (f.max ?? 10_000_000)) {
        problems.push(`${f.label}: give a whole number${f.max ? ` up to ${f.max}` : ''}.`);
        continue;
      }
      details[f.name] = n;
    } else if (f.kind === 'select') {
      if (!(f.options ?? []).some((o) => o.value === s)) {
        problems.push(`${f.label}: choose one of the choices.`);
        continue;
      }
      details[f.name] = s;
    } else {
      details[f.name] = s.slice(0, f.max ?? 200);
    }
  }
  return { details, problems };
}

/** The answers in the words the applicant saw ("CBSE", "2nd Dan"), for the office. */
export function detailAnswers(fields: readonly DetailField[], details: unknown): Array<{ label: string; value: string }> {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return [];
  const d = details as Record<string, unknown>;
  const out: Array<{ label: string; value: string }> = [];
  for (const f of fields) {
    const v = d[f.name];
    if (v === undefined || v === null || v === '') continue;
    const value = f.kind === 'select' ? (f.options?.find((o) => o.value === String(v))?.label ?? String(v)) : String(v);
    out.push({ label: f.label, value });
  }
  return out;
}
