// Why somebody is creating an account, read from where they are going next.
//
// Owner, 23 December 2026 (the master corrective brief, issues 1, 2, 5, 6 and
// 7): a person who chose a course, filled a basket, opened a competition entry,
// a team desk or a role application, and then pressed "Create an account", was
// shown the whole catalogue again and made to choose a training course. The
// account form now asks only what the purpose needs:
//
//   course       arrived from one course or fee: that course is shown as a
//                summary, with "Change programme" folded away;
//   extra-class  an extra class is bought by a student already enrolled on its
//                course, so it is never chosen here and carries no admission;
//   competition  /enter/<code>: the athlete's details, then categories and the
//                entry fee; no training course;
//   team         /compete…: the team manager's own account; no training course;
//   role         an application (instructor, official, specialist, partner,
//                affiliation, careers): the person's account; no course;
//   basket       /checkout or the shop: the basket is kept and paid at checkout;
//   payment      an invoice or a payment link;
//   other        any other page on the site the person was on;
//   general      nowhere in particular: a learner, who chooses a course (owner,
//                8 November 2026: "nothing is free").
//
// The destination is a path on this site that the page has already checked
// (register.astro safeNext); nothing here trusts an amount, and nothing
// personal travels in it. Pure: unit-tested in tests/registration-intent.test.ts.

export type Purpose = 'course' | 'extra-class' | 'competition' | 'team' | 'role' | 'basket' | 'payment' | 'other' | 'general';

export interface FeeRef { code: string; href: string; anchor: string; extraClass: boolean }

export interface Intent {
  purpose: Purpose;
  /** The fee the person arrived from (course or extra class). */
  feeCode: string | null;
  /** The competition's code, for /enter/<code> and /compete/<code>. */
  eventCode: string | null;
  /** The role asked for on /join?role=…, upper case. */
  role: string | null;
}

const ROLE_PATHS = ['/join', '/specialists', '/partners/apply', '/careers', '/teachers', '/accreditation', '/affiliate-register', '/affiliation', '/officials/apply', '/apply'];
const under = (path: string, p: string) => path === p || path.startsWith(`${p}/`);

/**
 * The purpose behind a destination. `fees` are the fees the form could offer,
 * each with the address its own "Register to pay" or "Enrol" button sends to
 * (so an exact match finds it) and its anchor on /fees.
 */
export function intentFrom(next: string, fees: FeeRef[] = []): Intent {
  const none: Intent = { purpose: 'general', feeCode: null, eventCode: null, role: null };
  if (!next || !next.startsWith('/') || next.startsWith('//')) return none;
  let url: URL;
  try { url = new URL(next, 'https://x.invalid'); } catch { return none; }
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const anchor = url.hash.replace(/^#/, '');

  // One fee: its own button's address, /fees with its anchor, or a course page
  // with ?enrol=<code>, where the enrol window (src/components/EnrolDialog.astro)
  // sends a newcomer who chose an option and reopens it after they sign in.
  const enrol = url.searchParams.get('enrol');
  const fee = fees.find((f) => f.href === next)
    ?? (path === '/fees' && anchor ? fees.find((f) => f.anchor === anchor) : undefined)
    ?? (enrol ? fees.find((f) => f.code === enrol) : undefined);
  if (fee) return { ...none, purpose: fee.extraClass ? 'extra-class' : 'course', feeCode: fee.code };

  const code = (p: string) => decodeURIComponent(path.slice(p.length + 1).split('/')[0] ?? '') || null;
  if (under(path, '/enter')) return { ...none, purpose: 'competition', eventCode: code('/enter') };
  if (under(path, '/compete')) return { ...none, purpose: 'team', eventCode: code('/compete') };
  if (ROLE_PATHS.some((p) => under(path, p))) {
    const role = (url.searchParams.get('role') ?? '').toUpperCase().replace(/[^A-Z_]/g, '').slice(0, 40) || null;
    return { ...none, purpose: 'role', role };
  }
  if (path === '/checkout' || under(path, '/shop')) return { ...none, purpose: 'basket' };
  if (under(path, '/pay') || under(path, '/receipt')) return { ...none, purpose: 'payment' };
  // Where a learner chooses a course: the account form asks for one.
  if (path === '/' || path === '/fees' || path === '/programs' || path === '/training' || under(path, '/courses') || under(path, '/my') || path === '/registration-centre') return none;
  return { ...none, purpose: 'other' };
}

/**
 * Whether the account form asks for a training course: only for a learner. An extra class is bought
 * by a student already enrolled, so a newcomer who arrives from one chooses the course itself first.
 */
export const asksForCourse = (i: Intent) => i.purpose === 'course' || i.purpose === 'general' || i.purpose === 'extra-class';

/** What the form calls the person whose details it takes. */
export function personHeading(i: Intent): { legend: string; help: string } {
  switch (i.purpose) {
    case 'competition': return { legend: 'The athlete', help: 'The person who will compete — you, or your child.' };
    case 'course':
    case 'general':
    case 'extra-class': return { legend: 'The learner', help: 'The person who will train — you, or your child.' };
    default: return { legend: 'About you', help: 'Your own details, as on your identity documents.' };
  }
}

/** The three steps, in plain words, for the side of the form and the confirmation. */
export function stepsFor(i: Intent, courseLabel?: string | null): { title: string; steps: string[]; afterSignIn: string } {
  switch (i.purpose) {
    case 'course':
      return {
        title: 'Enrol',
        steps: ['Fill in this form. Your account and member record are made together.', 'Sign in, right on the next screen.', `Pay for ${courseLabel ?? 'your course'} online. A new student's first course payment also carries the one-time admission, shown as its own line.`],
        afterSignIn: `Next: pay for ${courseLabel ?? 'your course'}.`,
      };
    case 'extra-class':
      return {
        title: 'Extra classes',
        steps: ['Extra classes are for students already enrolled on the course.', 'Enrolled? Sign in and pay for them from Fees.', 'New? Create your account and choose your course first.'],
        afterSignIn: 'Next: choose your course.',
      };
    case 'competition':
      return {
        title: 'Enter the competition',
        steps: ['Create your account: the athlete\'s details, once.', 'Sign in, right on the next screen.', 'Choose your categories and pay the entry fee. No training course is needed.'],
        afterSignIn: 'Next: your competition entry.',
      };
    case 'team':
      return {
        title: 'Register a team',
        steps: ['Create your own account as the team manager.', 'Sign in, right on the next screen.', 'Enter your athletes on the team desk for the competition you chose.'],
        afterSignIn: 'Next: the team desk.',
      };
    case 'role':
      return {
        title: 'Your application',
        steps: ['Create your account.', 'Sign in, right on the next screen.', 'Complete your application; the federation office reviews it and tells you the outcome.'],
        afterSignIn: 'Next: your application.',
      };
    case 'basket':
      return {
        title: 'Your basket',
        steps: ['Create your account. Your basket is kept.', 'Sign in, right on the next screen.', 'Check out and pay for what is in your basket.'],
        afterSignIn: 'Next: check out your basket.',
      };
    case 'payment':
      return { title: 'Your payment', steps: ['Create your account.', 'Sign in, right on the next screen.', 'Pay what you came to pay.'], afterSignIn: 'Next: your payment.' };
    case 'other':
      return { title: 'Your account', steps: ['Create your account.', 'Sign in, right on the next screen.', 'Carry on where you were.'], afterSignIn: 'Next: back to where you were.' };
    default:
      return {
        title: 'How it works',
        steps: ['Fill in this form and choose your course. Your account and member record are made together.', 'Sign in, right on the next screen.', 'Pay for your course online, with the one-time admission for a new student. Your grades and certificates follow in My MMAKF.'],
        afterSignIn: 'Next: pay for your course.',
      };
  }
}
