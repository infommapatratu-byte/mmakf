// What a signed-in person can reach, in one place.
//
// THE COMPLAINT THIS ANSWERS. After signing in, the masthead still said "Sign in"
// and "Register", and nothing anywhere said what this account could now open.
// An office officer, a coach who is also a member, a staff member on the
// payroll, an institution's contact and a seller each had their own area — /my,
// /admin, /employee, /learn/portal, /portal/seller — and the only way to find
// one was to already know its address. The role-aware catalogue at /portal
// existed and nothing linked to it either.
//
// ONE FUNCTION, THREE PLACES. The public masthead's account menu, the
// operations bar's account menu and the "Your sections" panel on /my are all
// drawn from accountAreas(), so they cannot disagree about what this account
// reaches.
//
// THE MENU IS NOT THE CONTROL. Every destination re-checks on the server, as
// every page in this repository does. Facts here only decide what is OFFERED;
// they are read fail-closed (absent means "not offered").

export interface ViewerFacts {
  /** The credential belongs to an individual (not a shared office credential). */
  attributable: boolean;
  /** The account is linked to a member record. */
  hasPerson: boolean;
  /** A live (not ended) employment for the linked person. */
  employee: boolean;
  /** An active or invited member of a client institution. */
  institution: boolean;
  /** The account's seller row status, if it has one. */
  sellerStatus: string | null;
  /** How many admin modules this account may open. */
  adminModules: number;
  /** The first admin module this account may open — the operations landing. */
  adminHome: string | null;
  /** A staff member's name@department.mmakf.in, their MMAKF mailbox (src/db/staff-mail.ts). */
  staffMail?: string | null;
}

export interface AreaLink {
  href: string;
  label: string;
  what: string;
}

export interface AreaGroup {
  id: 'yours' | 'work';
  title: string;
  links: AreaLink[];
}

export function accountAreas(f: ViewerFacts): AreaGroup[] {
  const yours: AreaLink[] = [];
  if (f.attributable) {
    if (f.hasPerson) {
      yours.push(
        { href: '/my', label: 'Member area', what: 'Your grade, membership, entries and classes.' },
        { href: '/my/courses', label: 'My courses', what: 'Enrol, pay, and continue your lessons.' },
        { href: '/my/passport', label: 'Athlete passport', what: 'Every grade, certificate and result on record.' },
        { href: '/my/schedule', label: 'My schedule', what: 'Your classes and sessions.' },
        { href: '/my/orders', label: 'Orders and receipts', what: 'What you have paid for.' },
        { href: '/my/notifications', label: 'Notifications', what: 'Messages from the federation.' },
      );
    } else {
      yours.push({ href: '/my', label: 'Finish your member record', what: 'Link your member ID, or create your record — one step.' });
    }
    yours.push({ href: '/portal/applications', label: 'Apply for a role', what: 'Coach, referee, judge or examiner.' });
    // Every account has a password to change, or to reset by email (owner, 24 December 2026).
    yours.push({ href: '/my/security', label: 'Password and security', what: 'Change your password, or email yourself a reset link.' });
  }

  const work: AreaLink[] = [];
  if (f.adminModules > 0) {
    work.push({
      href: f.adminHome ?? '/admin',
      label: 'Federation operations',
      what: `${f.adminModules} module${f.adminModules === 1 ? '' : 's'} open to your account.`,
    });
  }
  if (f.attributable && f.staffMail) {
    work.push({ href: '/my/mail', label: 'MMAKF mail', what: `Write and send mail as ${f.staffMail}.` });
  }
  if (f.attributable && f.employee) {
    work.push({ href: '/employee', label: 'Staff area', what: 'Leave, timesheet, expenses and your team.' });
  }
  if (f.attributable && f.institution) {
    work.push({ href: '/learn/portal', label: 'Client portal', what: 'Your institution’s programmes, sessions and invoices.' });
  }
  if (f.attributable && f.sellerStatus === 'approved') {
    work.push({ href: '/portal/seller', label: 'My shop', what: 'Orders to fulfil, stock and settlements.' });
  } else if (f.attributable && f.sellerStatus) {
    work.push({ href: '/portal/listings', label: 'Seller account', what: `Your seller application is ${f.sellerStatus.replace(/_/g, ' ')}.` });
  }

  const groups: AreaGroup[] = [];
  if (yours.length) groups.push({ id: 'yours', title: 'Yours', links: yours });
  if (work.length) groups.push({ id: 'work', title: 'Your work', links: work });
  return groups;
}

/** Initials for the avatar: "Siddharth Prasad" → "SP", "sp@x.in" → "S". */
export function initialsOf(name: string | null | undefined): string {
  const clean = String(name ?? '').trim();
  if (!clean) return '?';
  const base = clean.includes('@') ? clean.split('@')[0] : clean;
  const words = base.split(/[\s._-]+/).filter(Boolean);
  const letters = words.length >= 2 ? words[0][0] + words[words.length - 1][0] : base.slice(0, 1);
  return letters.toUpperCase();
}

/** The short name shown beside the avatar: the first word, at most 14 characters. */
export function shortNameOf(name: string | null | undefined): string {
  const clean = String(name ?? '').trim();
  if (!clean) return 'Account';
  const first = clean.includes('@') ? clean.split('@')[0] : clean.split(/\s+/)[0];
  return first.length > 14 ? `${first.slice(0, 13)}…` : first;
}
