// Three hosts, one application.
//
//   www.mmakf.in     the national federation — public, discovery, trust, SEO
//   learn.mmakf.in   training, institutional engagement, client portals
//   admin.mmakf.in   internal operations
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY REWRITING RATHER THAN THREE DEPLOYMENTS
// ─────────────────────────────────────────────────────────────────────────────
//
// The federation asked for three interfaces over ONE platform: one identity,
// one database, one authorisation module, one audit trail. Three deployments
// means three builds that can drift, three sets of environment variables, and
// the standing question of which one is running the version of rbac.ts you are
// reading.
//
// So the routes live at /learn/* and /admin/* in a single app, and the
// middleware rewrites `learn.mmakf.in/schools` to `/learn/schools`. The same
// page is reachable both ways, which matters more than it sounds:
//
//   THE SUBDOMAINS DO NOT EXIST YET. No DNS record, no certificate. Everything
//   here works today on www.mmakf.in/learn/... and starts answering on
//   learn.mmakf.in the moment the record is created, with no code change and no
//   redeploy. A design that only worked once DNS was configured would be a
//   design nobody could test.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT MUST NOT BE REWRITTEN
// ─────────────────────────────────────────────────────────────────────────────
//
// /api, /_astro, /_image and anything with a file extension. The API is shared
// deliberately — one set of endpoints, one authorisation choke point — and
// rewriting /api/auth/login to /learn/api/auth/login on one host would give the
// three surfaces three different login endpoints, which is exactly the
// duplication this file exists to avoid.

export type Surface = 'public' | 'learn' | 'admin' | 'employee';

export const SURFACES: readonly Surface[] = ['public', 'learn', 'admin', 'employee'];

export const SURFACE_ORIGIN: Record<Surface, string> = {
  public: 'https://www.mmakf.in',
  learn: 'https://learn.mmakf.in',
  admin: 'https://admin.mmakf.in',
  /**
   * THE WORKFORCE SURFACE, AND WHY IT IS NOT PART OF admin.
   *
   * admin.mmakf.in is where the federation is RUN — the register, the queues,
   * the money, the credentials. employee.mmakf.in is where somebody who works
   * for MMAKF does their OWN administration: their leave, their timesheet,
   * their expenses, their team's approvals.
   *
   * They are separate because the populations barely overlap. A payroll clerk
   * and a media officer need this surface and hold no federation authority at
   * all; a state administrator holds a great deal of federation authority and
   * may not be employed by MMAKF in any capacity. Serving both from
   * admin.mmakf.in would mean an employee needs an admin login to book a day
   * off, which is how `hr:read` ends up granted to people who only wanted to
   * see their holiday balance.
   *
   * PART X is the other half of the reason: HR data must not reach ordinary
   * administrators, and the cleanest expression of that is a different door.
   */
  employee: 'https://employee.mmakf.in',
};

/** The path prefix each surface's routes live under inside src/pages. */
export const SURFACE_PREFIX: Record<Surface, string> = {
  public: '',
  learn: '/learn',
  admin: '/admin',
  employee: '/employee',
};

/**
 * Hosts that resolve to something other than the public federation.
 *
 * AN ALLOWLIST OF WHOLE HOSTS, not a rule about the leftmost label.
 *
 * The first version of this matched the first label: `h.split('.')[0]`. It was
 * written with a comment claiming it would refuse
 * `admin.mmakf.in.evil.example` — and it did not, because the leftmost label of
 * that host is, exactly, `admin`. tests/navigation.test.ts asserted the claim
 * and the claim was false.
 *
 * That is the whole reason this is an allowlist. Anyone who can register a
 * domain can put any label they like at the front of it, so a rule about the
 * front of the host is a rule an attacker writes. A rule about the WHOLE host
 * is one only DNS can satisfy.
 *
 * The localhost entries are for development, where the same code must answer
 * `learn.localhost:4321`.
 */
const SURFACE_HOSTS: Record<string, Surface> = {
  'learn.mmakf.in': 'learn',
  'admin.mmakf.in': 'admin',
  'employee.mmakf.in': 'employee',
  'learn.localhost': 'learn',
  'admin.localhost': 'admin',
  'employee.localhost': 'employee',
  'learn.127.0.0.1.nip.io': 'learn',
  'admin.127.0.0.1.nip.io': 'admin',
  'employee.127.0.0.1.nip.io': 'employee',
};

/**
 * Which surface a host is asking for.
 *
 * The port is stripped, and a trailing dot (the fully-qualified form,
 * `admin.mmakf.in.`, which resolves identically in DNS) is normalised away —
 * otherwise it would be a spelling of the admin host that this function does
 * not recognise, and an attacker-controlled way to change which surface is
 * served.
 *
 * Anything unrecognised is PUBLIC. That is the fail-safe direction: an
 * unrecognised host getting the public site is a cosmetic surprise, whereas an
 * unrecognised host getting the admin surface is an incident.
 */
export function surfaceForHost(host: string | null | undefined): Surface {
  const h = String(host ?? '')
    .toLowerCase()
    .trim()
    .split(':')[0]
    .replace(/\.$/, '');
  if (!h) return 'public';
  return SURFACE_HOSTS[h] ?? 'public';
}

/** The hosts that are not the public federation. Exported for the tests. */
export const NON_PUBLIC_HOSTS = Object.keys(SURFACE_HOSTS);

const NEVER_REWRITE = ['/api/', '/_astro/', '/_image', '/_actions/'];

/** Paths the rewriter must leave exactly as they are. */
export function isSharedPath(pathname: string): boolean {
  if (NEVER_REWRITE.some((p) => pathname === p.replace(/\/$/, '') || pathname.startsWith(p))) return true;
  // Anything with a file extension: /logo.png, /robots.txt, /sitemap.xml,
  // /calendar.ics. These are served identically from every host.
  return /\.[a-z0-9]+$/i.test(pathname);
}

/**
 * The internal route for a request, or null when no rewrite is needed.
 *
 * Idempotent: a path that is already prefixed is left alone, so a request to
 * learn.mmakf.in/learn/schools does not become /learn/learn/schools.
 */
export function rewriteTarget(surface: Surface, pathname: string): string | null {
  const prefix = SURFACE_PREFIX[surface];
  if (!prefix) return null;
  if (isSharedPath(pathname)) return null;
  if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return null;
  return `${prefix}${pathname === '/' ? '' : pathname}` || prefix;
}

/**
 * Turn an internal path into the address a visitor should see.
 *
 * On learn.mmakf.in, /learn/schools is written as /schools. On www, it stays
 * /learn/schools. This is what lets one navigation definition serve every host
 * without every link needing to know where it is.
 */
export function href(surface: Surface, internalPath: string): string {
  const prefix = SURFACE_PREFIX[surface];
  if (!prefix) return internalPath;
  if (internalPath === prefix) return '/';
  if (internalPath.startsWith(`${prefix}/`)) return internalPath.slice(prefix.length) || '/';
  return internalPath;
}

/** Which surface an INTERNAL path belongs to. */
export function surfaceOfPath(internalPath: string): Surface {
  if (internalPath === '/learn' || internalPath.startsWith('/learn/')) return 'learn';
  if (internalPath === '/admin' || internalPath.startsWith('/admin/')) return 'admin';
  if (internalPath === '/employee' || internalPath.startsWith('/employee/')) return 'employee';
  return 'public';
}

/**
 * A link FROM one surface TO a path that may not live on it.
 *
 * ───────────────────────────────────────────────────────────────────────────
 * WHY href() IS NOT ENOUGH, AND WHAT IT COST
 * ───────────────────────────────────────────────────────────────────────────
 *
 * href() strips this surface's prefix off a path that carries it and returns
 * anything else UNCHANGED. On the public surface that is right: every path is
 * reachable as written. On learn and admin it is a trap, because the
 * middleware PREFIXES every non-shared path on the way back in.
 *
 * So /start/individual, rendered on learn.mmakf.in, went out as a relative
 * link, returned as a request the middleware rewrote to
 * /learn/start/individual, and 404d. Two shipped that way: the individuals
 * route on /learn/request and the fee estimator on /learn.
 *
 * A path belonging to ANOTHER surface has to be linked absolutely, at that
 * surface's own origin. Same-surface paths come back exactly as href() would
 * return them, so this is a drop-in where a page links off its own surface
 * and a no-op where it does not.
 *
 * NOT folded into href() itself, deliberately: canonicalFor() is built on
 * href() and concatenates its result onto an origin, so an absolute return
 * value there would produce a canonical with two origins in it.
 */
export function linkTo(from: Surface, internalPath: string): string {
  const prefix = SURFACE_PREFIX[from];
  // The public surface prefixes nothing, so every internal path is reachable
  // as written — including /learn/… and /admin/…, which is deliberate: the
  // same page is meant to be reachable both ways.
  if (!prefix) return internalPath;
  // /api, /_astro and anything carrying a file extension are never rewritten,
  // so they are already correct as relative links.
  if (isSharedPath(internalPath)) return internalPath;
  if (internalPath === prefix || internalPath.startsWith(`${prefix}/`)) {
    return href(from, internalPath);
  }
  return SURFACE_ORIGIN[surfaceOfPath(internalPath)] + internalPath;
}

/**
 * The absolute canonical URL for a page.
 *
 * One page must advertise ONE address. A page reachable at both
 * www.mmakf.in/learn/schools and learn.mmakf.in/schools that names itself
 * differently depending on which one you arrived through is two pages competing
 * for the same content, which is the duplicate-content problem that costs a
 * site its ranking. The canonical is always the surface's own origin.
 */
export function canonicalFor(surface: Surface, internalPath: string): string {
  const path = href(surface, internalPath).replace(/\/+$/, '') || '/';
  return SURFACE_ORIGIN[surface] + (path === '/' ? '/' : path);
}

/**
 * Should crawlers index this surface?
 *
 * learn is indexable: its audience pages are how a school finds MMAKF at all,
 * and PART AN is explicit that discovery content must not be behind a login.
 * admin is not, and never will be.
 */
export function isIndexable(surface: Surface): boolean {
  // `employee` joins `admin` here and will never leave it. Everything behind it
  // is somebody's leave, their timesheet, their expenses and their team — and
  // the careers pages, which ARE meant to be found, live on the PUBLIC surface
  // at /careers precisely so that this one can stay closed without costing the
  // federation the one thing it wants crawled.
  return surface !== 'admin' && surface !== 'employee';
}

export interface NavItem {
  /** Internal path. Render it through href(surface, …). */
  href: string;
  label: string;
  /** Shown in the primary bar; the rest live in the fuller menu. */
  primary?: boolean;
  /**
   * A sentence describing what is behind the link. Declared at this level as
   * well as on `children` because EMPLOYEE_NAV is flat — its entries are the
   * top level, and a surface whose links carry no explanation is one a new
   * employee has to click through to understand.
   */
  note?: string;
  children?: Array<{ href: string; label: string; note?: string }>;
}

/**
 * The federation's information architecture.
 *
 * Grouped the way a national federation is actually organised — the sport, the
 * people, the competition, the network, the governance — rather than the way a
 * dojo advertises itself. The previous bar was About / Governance / Programs /
 * Schedule / Events / Affiliation / Registration / Contact, which reads as a
 * club's website: it puts a timetable and an enrolment form at the same level
 * as the constitution of a national body.
 *
 * Every href here is checked against the routes that exist by
 * tests/navigation.test.ts. A menu that offers a page nobody built is worse
 * than a shorter menu — the federation shipped six such links once already.
 */
export const PUBLIC_NAV: NavItem[] = [
  // COURSES AND SHOP COME FIRST. People arrive to train and to buy, and both
  // were hard to find: the courses sat fourth under "Training" and the shop was
  // only in the footer. Every link that was in the menu is still in it.
  {
    href: '/courses', label: 'Courses', primary: true,
    children: [
      { href: '/courses', label: 'Academy — the lifelong journey', note: 'White Belt to Judan, ten schools, courses open now' },
      { href: '/fees', label: 'Fees and payments', note: 'Every approved fee — pay online' },
      { href: '/registration-centre', label: 'Registration Centre', note: 'Learn, compete, teach, join, partner or work with us' },
      { href: '/register', label: 'Register', note: 'Your account and member record, in one form' },
      { href: '/courses/careers', label: 'Careers in Karate', note: 'Coach, referee, examiner, instructor — with sourced income' },
      { href: '/training/individual', label: 'For individuals' },
      { href: '/karate-for-schools', label: 'For schools' },
      { href: '/karate-for-corporates', label: 'For corporates' },
      { href: '/karate-for-universities', label: 'For universities' },
      { href: '/mmakf-globe', label: 'MMAKF Globe', note: 'Universities, schools and institutes worldwide' },
      // /start decides which intake runs and hands the visitor to it.
      { href: '/start', label: 'Begin an engagement' },
      { href: '/training', label: 'Training and engagement' },
      // WHO teaches: every rank shown is read from the examination register.
      { href: '/teachers', label: 'Teaching faculty', note: 'Instructors who teach through MMAKF, with their verified grades' },
      { href: '/specialists', label: 'Specialists', note: 'Consultations with verified experts' },
      { href: '/academy', label: 'Education and courses' },
    ],
  },
  { href: '/shop', label: 'Shop', primary: true },
  {
    href: '/clubs', label: 'Clubs', primary: true,
    children: [
      // /clubs is the SEARCH (affiliated today, with timings); /dojos is the
      // REGISTER, which also lists lapsed units.
      { href: '/clubs', label: 'Find a club', note: 'Search by city, PIN code, age group or discipline' },
      { href: '/affiliate-register', label: 'Affiliate and pay', note: 'Clubs, academies, schools, colleges, companies, associations' },
      { href: '/affiliation/renew', label: 'Renew an affiliation', note: 'With the code on your charter' },
      { href: '/affiliation', label: 'How affiliation works' },
      { href: '/dojos', label: 'Affiliation register', note: 'Is a club affiliated today? Includes lapsed units' },
      { href: '/facilities', label: 'Headquarters' },
    ],
  },
  {
    href: '/shotokan', label: 'The sport', primary: true,
    children: [
      { href: '/shotokan', label: 'Shotokan' },
      // Karate is more than Shotokan: every major style, each profile published
      // only after a named reviewer approves it (src/db/styles.ts).
      { href: '/styles', label: 'Karate styles', note: 'Gōjū-ryū, Shitō-ryū, Wadō-ryū, Kyokushin and more' },
      { href: '/martial-arts', label: 'Martial arts directory', note: 'Karate, judo, taekwondo, wushu and traditions from around the world' },
      { href: '/encyclopaedia', label: 'Encyclopaedia', note: 'Every technique, kata, kumite principle and term, A to Z' },
      { href: '/shotokan/kihon', label: 'Kihon library', note: 'Stances, punches, blocks, strikes and kicks' },
      // FOUR PAGES THAT WERE BUILT AND LINKED FROM NOWHERE.
      //
      // /shotokan/techniques, /shotokan/kata, /shotokan/competition and
      // /shotokan/live all answer 200, and all reach the sitemap — classifyRoute()
      // calls a static public route public whether or not anything links to it.
      // A SITEMAP ENTRY IS A NOMINATION, NOT A RECOMMENDATION: a page nothing
      // links to is crawled last, ranked lowest, and cannot be found by a reader
      // at all. This is the federation's most search-valuable content — its whole
      // documented technical library — and the menu did not know it existed.
      { href: '/shotokan/techniques', label: 'All techniques A–Z', note: 'Every documented technique, alphabetically' },
      { href: '/kata', label: 'Kata library' },
      // NOT a duplicate of /kata. That page explains the twenty-six forms; this
      // one maps them onto the technique library — which documented technique each
      // form contains. The labels have to say so, or the menu offers the same word
      // twice and a reader picks the wrong one.
      { href: '/shotokan/kata', label: 'Kata in the technical library', note: 'Which documented techniques each form contains' },
      { href: '/shotokan/kumite', label: 'Kumite library', note: 'Partner practice, tactics and competition' },
      { href: '/shotokan/competition', label: 'WKF competition rules', note: 'The kumite ruleset MMAKF competes under' },
      { href: '/shotokan/stances', label: 'Stances', note: 'Dachi-waza, compared side by side' },
      { href: '/shotokan/terminology', label: 'Terminology' },
      { href: '/shotokan/videos', label: 'Videos', note: 'Kata, kihon and kumite recordings' },
      { href: '/shotokan/live', label: 'Live technical sessions', note: 'How a live class is reviewed and mapped into the curriculum' },
      { href: '/belt-system', label: 'Grades and belts' },
      { href: '/regulations', label: 'Regulations' },
    ],
  },
  {
    href: '/competitions', label: 'Competition', primary: true,
    children: [
      { href: '/competitions', label: 'Competitions' },
      // Owner, 30 November 2026: online registration is the athlete's one page (/enter), not the team desk.
      { href: '/enter', label: 'Online registration' },
      { href: '/compete', label: 'Team registration' },
      { href: '/events', label: 'Calendar of events' },
      { href: '/rankings', label: 'Rankings' },
      { href: '/athletes', label: 'Athletes' },
      { href: '/officials', label: 'Officials' },
    ],
  },
  {
    href: '/about', label: 'About', primary: true,
    children: [
      { href: '/about', label: 'About MMAKF' },
      { href: '/governance', label: 'Governance' },
      { href: '/people', label: 'People' },
      // One search across every public register of people, and the levels from national to club.
      { href: '/directory', label: 'Directory — find anyone', note: 'Instructors, coaches, officials, black belts, athletes by weight, clubs' },
      // /governance is the constitution, /people the technical leadership, /team the desks that run the office.
      { href: '/team', label: 'Federation team', note: 'The departments and officers who run MMAKF day to day' },
      // A vacancy is an advertisement: public on purpose.
      { href: '/careers', label: 'Careers', note: 'Working for the federation, and posts currently advertised' },
      { href: '/network', label: 'Network' },
      { href: '/documents', label: 'Documents' },
      // /verify answers "is this certificate real?"; /black-belts "who holds a Dan grade?".
      { href: '/verify', label: 'Verify a credential' },
      { href: '/black-belts', label: 'Black Belt register', note: 'Every active Dan grade, derived from the federation’s own records' },
      { href: '/press', label: 'Media and press' },
      // "Support" opens a conversation with the office (/support); the office's address is /contact.
      { href: '/support', label: 'Support' },
      { href: '/contact', label: 'Contact the federation' },
    ],
  },
];

/**
 * The actions a visitor comes to take, in the order they are offered: register,
 * find a course and its fee, buy from the shop, affiliate. MMAKF trains students
 * and governs the sport, and the buttons serve both. Requesting training for an
 * institution and verifying a credential stay one tap away in the menu.
 */
export const PUBLIC_ACTIONS = [
  // The header's Register opens the Registration Centre, which leads to every
  // registration the federation runs (owner's brief, 28 November 2026).
  { href: '/registration-centre', label: 'Register' },
  { href: '/courses', label: 'Courses and fees' },
  { href: '/shop', label: 'Shop' },
  { href: '/affiliate-register', label: 'Affiliate' },
];

export const LEARN_NAV: NavItem[] = [
  { href: '/learn/schools', label: 'Schools', primary: true },
  { href: '/learn/corporates', label: 'Corporates', primary: true },
  { href: '/learn/universities', label: 'Universities', primary: true },
  { href: '/learn/government', label: 'Government', primary: true },
  { href: '/learn/communities', label: 'Communities', primary: true },
  { href: '/learn/individuals', label: 'Individuals', primary: true },
  { href: '/learn/coaches', label: 'Coaches', primary: true },
];

/**
 * THE WORKFORCE SURFACE — employee.mmakf.in.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THERE IS NO `action` ON THESE ENTRIES, UNLIKE ADMIN_GROUPS
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Every page here is SELF-SERVICE. What gates them is not an RBAC action but
 * whether the caller has a live employment at all — which is a fact about a row
 * in `employments`, not about a role grant.
 *
 * That distinction is the whole reason this surface exists. Line management
 * changes weekly; minting a `MANAGER` role would mean a role grant every time
 * somebody's reporting line moved, and a stale grant is somebody still
 * approving their old team's leave. `src/db/workforce.ts` resolves the caller's
 * own employment from `users.personId` and reads `managerPersonId` off the row.
 *
 * The two pages that ARE action-gated say so in their own frontmatter: the HR
 * register and the hiring console live on the ADMIN surface behind `hr:read`
 * and `hiring:read`, because those read other people's records.
 *
 * `note` on each entry is what the page will actually show somebody who has no
 * employment — the surface must not be a wall of dead links for a federation
 * officer who happens not to be an employee.
 */
export const EMPLOYEE_NAV: NavItem[] = [
  { href: '/employee', label: 'My work', primary: true },
  { href: '/employee/leave', label: 'Leave', primary: true, note: 'Request time off and see your balance' },
  { href: '/employee/timesheet', label: 'Timesheet', primary: true, note: 'Record and submit your working time' },
  { href: '/employee/expenses', label: 'Expenses', primary: true, note: 'Claim what you spent on federation business' },
  { href: '/employee/pay', label: 'Pay terms', primary: true, note: 'Your variable pay, milestones and appeals' },
  { href: '/employee/team', label: 'My team', primary: true, note: 'Approvals waiting on you' },
];

export const LEARN_ACTIONS = [
  { href: '/learn/apply', label: 'Start an application' },
  { href: '/learn/portal', label: 'Client portal' },
];

/**
 * The admin modules, grouped.
 *
 * `action` is the RBAC action that gates the module. The navigation is FILTERED
 * BY IT — a finance officer does not see safeguarding in the menu, and a
 * training administrator does not see the disciplinary register. The check is
 * repeated on the page itself; hiding a link is a courtesy, not a control.
 */
export interface AdminModule {
  href: string;
  label: string;
  action: string;
  /** Shown to anyone holding ANY of these (instead of `action`). */
  anyOf?: string[];
  note?: string;
}

export interface AdminGroup {
  label: string;
  modules: AdminModule[];
}

/** Anyone holding one of these has something the approval centre can show them. */
export const APPROVAL_CENTRE_ACTIONS = [
  'hiring:read', 'feeframework:read', 'profilechange:decide', 'hr:write', 'competition:read',
  'content:write', 'person:read_pii', 'certificate:issue', 'role:grant', 'duplicate:review',
  // 28 November 2026: premium batches, specialists and their rates, event partners.
  'program:write', 'finance:write', 'marketplace:verify', 'competition:write',
];

export const ADMIN_GROUPS: AdminGroup[] = [
  {
    label: 'Command',
    modules: [
      // Owner, 27 November 2026: every approval in one place, first in the menu.
      { href: '/admin/approval-centre', label: 'Approval centre', action: 'hiring:decide', anyOf: APPROVAL_CENTRE_ACTIONS, note: 'Everything waiting for your approval' },
      { href: '/admin/command', label: 'Command centre', action: 'content:read' },
      // Was "Approval queue", one line below "Approval centre" and beside
      // "Approvals" further down: three names for three different screens
      // (owner, 6 December 2026). This one is membership applications, event
      // entries and unit submissions.
      { href: '/admin/queue', label: 'Registrations and submissions', action: 'content:read' },
      { href: '/admin/report', label: 'Reports', action: 'report:read' },
      // Where people ask for karate, the trend ahead (Holt), and the states short of clubs (src/db/demand.ts).
      { href: '/admin/demand', label: 'Demand', action: 'report:read' },
      // Owner, 6 December 2026: "there is no analytics" in the admin panel.
      { href: '/admin/analytics', label: 'Analytics', action: 'report:read', note: 'Website traffic and the last 30 days in numbers' },
      { href: '/admin/activity', label: 'Activity', action: 'audit:read', note: 'Every new order, payment, application and enquiry' },
      { href: '/admin/security', label: 'Security', action: 'audit:read', note: 'Two-step sign-in, sessions, alerts, restricted mode' },
      { href: '/admin/mail', label: 'Mail', action: 'mail:oversee', note: 'Staff mailboxes and every message sent from the portal' },
    ],
  },
  {
    // Owner, 29 November 2026: "where people are applying, I can't see hiring
    // and recruitment dashboard". It sat eighth in the People card, folded
    // under "9 more". Now it is its own card, second on the home page.
    label: 'Hiring and recruitment',
    modules: [
      { href: '/admin/hiring', label: 'Recruitment dashboard', action: 'hiring:read', note: 'Vacancies, applicants and offers' },
      { href: '/admin/hiring?view=applications', label: 'Job applications — who applied', action: 'hiring:read' },
      { href: '/admin/hiring?view=vacancies&status=pending', label: 'Vacancies awaiting approval', action: 'hiring:read' },
      { href: '/admin/hiring?view=vacancies', label: 'All vacancies', action: 'hiring:read' },
      { href: '/admin/onboarding', label: 'Role applications (instructors, officials)', action: 'role:grant' },
    ],
  },
  {
    label: 'Training and engagement',
    modules: [
      { href: '/admin/applications', label: 'Applications', action: 'engagement:read' },
      // Women's Self-Defence Premium Small-Batch: enquiries, batches, places (src/db/womens-premium.ts).
      { href: '/admin/womens-premium', label: "Women's premium batches", action: 'program:write' },
      // The chain the registers either side of this entry cannot show, because
      // the answer spans five tables and the most important part of it is a
      // NEGATIVE join: the applications that reached no quotation at all. Gated
      // on engagement:read because the chain starts at an application; the
      // quotation, money and membership bands inside it are gated separately
      // and say which action would open them.
      { href: '/admin/pipeline', label: 'Pipeline', action: 'engagement:read' },
      { href: '/admin/leads', label: 'Leads and CRM', action: 'engagement:read' },
      // Courses, lessons and their videos (the academy engine's authoring door).
      { href: '/admin/academy', label: 'Academy courses', action: 'content:write' },
      // Live classes: schedule, attendance, the class's questions, links and papers.
      { href: '/admin/live-classes', label: 'Live classes', action: 'content:write' },
      // Knowledge Centre articles: written, reviewed by a second person, published with references.
      { href: '/admin/knowledge', label: 'Knowledge Centre articles', action: 'content:write' },
      // Karate style profiles: drafted with AI assistance, public only once a named reviewer approves each one.
      { href: '/admin/styles', label: 'Karate style profiles', action: 'content:write' },
      // Certificates issued before this system: imported with their original numbers.
      { href: '/admin/legacy-certificates', label: 'Belt & certificate records', action: 'certificate:issue' },
      { href: '/admin/programs', label: 'Programmes', action: 'program:read' },
      // Reading the pricing RULES, which is a different authority from reading
      // a quotation computed under them — and a different one again from
      // writing or publishing them. See the three feeframework:* actions.
      { href: '/admin/fees', label: 'Fee framework', action: 'feeframework:read' },
      // The prices checkout charges (fee_schedule): load, approve, archive.
      { href: '/admin/fee-register', label: 'Fee register (prices charged)', action: 'feeframework:read' },
      { href: '/admin/quotes', label: 'Quotes and proposals', action: 'quote:read' },
      { href: '/admin/bookings', label: 'Bookings and calendar', action: 'booking:read' },
      { href: '/admin/venues', label: 'Venues', action: 'venue:read' },
      // WHEN, as opposed to where. Gated on 'schedule:read' rather than
      // 'venue:read' because a club administrator must reach its own timetable
      // without holding the venue register — the whole point of the scheduling
      // wave being that a club sets its own hours without asking the federation.
      { href: '/admin/teaching', label: 'Teaching timetable (who teaches)', action: 'coach:assign' },
      { href: '/admin/schedules', label: 'Schedules and seasons', action: 'schedule:read' },
      // THE FIRST WEEK, as opposed to every subsequent edit. Listed separately
      // because the full editor is eleven expert forms and a club secretary
      // opening it for the first time cannot use them — which is why, months
      // after the engine shipped, only the headquarters had schedule rows.
      { href: '/admin/schedules/start', label: 'Publish a club’s week', action: 'schedule:write' },
      // WHEN AND WHERE, room by room, plus the register at each class. Gated on
      // 'attendance:read' rather than 'schedule:read' because its load-bearing
      // half is attendance: the grid is a convenience, and recording who was at
      // a class is what src/db/grading.ts counts when deciding whether a
      // candidate may be examined.
      { href: '/admin/timetable', label: 'Timetable and registers', action: 'attendance:read' },
      { href: '/admin/attendance', label: 'Attendance', action: 'attendance:read' },
    ],
  },
  {
    label: 'Finance',
    modules: [
      // What the federation took, what it cost to take it, and what is still
      // outstanding. Gated on finance:read, which is a different authority from
      // reading the pricing rules above: a treasurer reads the money and does
      // not set the prices, and whoever sets the prices does not need the
      // turnover.
      { href: '/admin/finance', label: 'Money dashboard', action: 'finance:read' },
      // WHAT the money was for, as opposed to how much of it arrived. Its own
      // entry rather than a tab on the dashboard, because the question it
      // answers — which programmes carry the federation — is the one a
      // committee asks, and a report nobody can find is a report that gets
      // recreated by hand in a spreadsheet with a "student membership" column
      // in it.
      { href: '/admin/revenue', label: 'Revenue by category', action: 'finance:read' },
      { href: '/admin/reconciliation', label: 'Reconciliation', action: 'finance:read' },
      // Money received at the desk or before online payment: a numbered receipt for the student.
      { href: '/admin/recorded-payments', label: 'Record a payment and give a receipt', action: 'finance:read' },
      // The refund engine's door (money-safety FINDING 3, 28 November 2026).
      { href: '/admin/refunds', label: 'Refunds', action: 'finance:read' },
      // Marketing coupons and private scholarship awards (src/db/offers.ts).
      // Gated on concession:read: everyone who may create a coupon or award a
      // scholarship holds it, including the safeguarding officer who decides
      // need-based awards and holds no fee-framework action.
      { href: '/admin/offers', label: 'Coupons and scholarships', action: 'concession:read' },
      // OTHER ORGANISATIONS' FEES, and gated on its own action rather than on
      // finance:* — note who does not hold it: every institution role. A client
      // reading the market evidence behind their own quotation would be reading
      // MMAKF's pricing preparation. The label says "other federations" in the
      // menu itself, because a menu entry reading "Benchmarks" beside "Fee
      // framework" invites exactly the misreading the register is built to stop.
      { href: '/admin/benchmarks', label: 'Other federations’ fees', action: 'benchmark:read' },
    ],
  },
  {
    label: 'People',
    modules: [
      // Sign-ins of every kind — members, instructors, unit administrators,
      // staff, national administrators — and the roles they hold.
      { href: '/admin/accounts', label: 'Accounts and access', action: 'user:read' },
      // One person's whole record for the office: details from the membership
      // form, family, fees, payments and receipts, sign-in (src/db/member-records.ts).
      { href: '/admin/records', label: 'Member records — learners, applicants, staff', action: 'person:read' },
      { href: '/admin/staff-access', label: 'Staff access ladder (intern to C-level)', action: 'user:read' },
      { href: '/admin/coaches', label: 'Coaches', action: 'coach:read' },
      { href: '/admin/membership', label: 'Members', action: 'membership:read' },
      // The establishment — who holds which post in the federation office.
      // Gated on 'team:read' and not on 'person:read': this is a register of
      // JOBS, and the authority to see the org chart is not the authority to
      // read a member's record. The screen's own publish control is gated
      // separately again, on 'team:publish'.
      { href: '/admin/team', label: 'Federation team', action: 'team:read' },
      // THE WORKFORCE. Gated on `hr:read` and `hiring:read`, neither of which is
      // in NATIONAL_FULL — so these two entries are invisible to a
      // FEDERATION_ADMIN, which is PART X working as designed rather than a
      // navigation oversight. Until migration 0058 those actions guarded no
      // table at all.
      //
      // Recruitment is separate from HR deliberately: a hiring manager reads a
      // vacancy and sits on a panel, and must not thereby be able to read the
      // leave history and exit reason of everybody already employed.
      { href: '/admin/hr', label: 'Human resources', action: 'hr:read', note: 'Establishment, employment, leave policy' },
      { href: '/admin/pay-records', label: 'Pay records', action: 'hr:read', note: 'Incentive plans, milestones, reviews and appeals' },
      // Recruitment and role applications moved to their own card, "Hiring and recruitment" (29 November 2026).
      // Two records that may be one person. Gated on its own action rather than
      // on 'person:write': every dojo administrator holds that so they can
      // correct a telephone number, and deciding that two national identity
      // records describe one human being is a different kind of act.
      // Who may act for a child, and what they may see of them. Its own action
      // rather than 'person:write': a dojo administrator holds that to correct a
      // telephone number, and attaching an adult to a child's record is not the
      // same kind of act. SAFEGUARDING_OFFICER holds this and almost nothing
      // else, which is the point.
      { href: '/admin/guardianships', label: 'Guardianships', action: 'guardian:verify' },
      { href: '/admin/duplicates', label: 'Duplicate records', action: 'duplicate:review' },
      // Changes to the fields where an unreviewed edit silently changes an
      // outcome — a date of birth is a competition age category, a name is what
      // an issued certificate says. Separated from 'person:write' for the same
      // reason as the row above.
      { href: '/admin/profile-changes', label: 'Profile changes', action: 'profilechange:decide' },
      // Requests to delete, correct or restrict personal data, from
      // www.mmakf.in/data-deletion (src/db/data-requests.ts).
      { href: '/admin/data-requests', label: 'Data requests — deletion and correction', action: 'person:read_pii' },
      { href: '/admin/governance', label: 'Governance', action: 'content:read' },
    ],
  },
  {
    label: 'Sport',
    modules: [
      { href: '/admin/competition', label: 'Competitions', action: 'competition:read' },
      // Open registration for seminars, camps, training, courses, and a
      // competition's officials and delegations (src/db/event-registrations.ts).
      { href: '/admin/event-registrations', label: 'Event registrations', action: 'competition:read' },
      // Providers, hotels and rooms, travel, credentials (QR) and incidents, per event (src/db/event-ops.ts).
      { href: '/admin/event-ops', label: 'Event operations', action: 'competition:write' },
      // The National Karate League (docs/NKL-IMPLEMENTATION-PLAN.md): series settings,
      // participation policy, delegations, withdrawals and substitutions, weigh-in.
      { href: '/admin/nkl', label: 'National Karate League', action: 'competition:read' },
      // The league across the website: the homepage's first screen, the strip, the NKL link and invitations (src/db/campaigns.ts, 0145).
      { href: '/admin/nkl-campaign', label: 'NKL campaign', action: 'competition:read' },
      // Sponsors, co-sponsors and partners of an event, and its sponsorship packages (src/db/sponsors.ts, 0127).
      { href: '/admin/sponsors', label: 'Sponsors and partners', action: 'competition:read' },
      // Every tatami at once, the schedule engine and the Tatami OS operator screens.
      { href: '/admin/control-room', label: 'Control room and tatamis', action: 'competition:read' },
      // The ranking engine's door: rulesets drafted, approved, tables computed from final results and published.
      { href: '/admin/rankings', label: 'Rankings', action: 'competition:read' },
      { href: '/admin/grading', label: 'Grading', action: 'grading:read' },
      // The technical knowledge library and its review queue. Gated on
      // 'technical:read' rather than 'content:read', because deciding that a
      // third party's video meets MMAKF's technical standard — and that MMAKF
      // may lawfully show it — is not the same authority as editing federation
      // copy. A media officer holds content:* and does not appear here.
      { href: '/admin/technical-library', label: 'Technical library', action: 'technical:read' },
    ],
  },
  {
    label: 'Operations',
    modules: [
      { href: '/admin/tasks', label: 'Tasks', action: 'task:read' },
      { href: '/admin/support', label: 'Support desk', action: 'support:read' },
      // Verify specialists, approve their rates, record consultation payments (src/db/specialists.ts).
      { href: '/admin/specialists', label: 'Specialists', action: 'marketplace:verify', anyOf: ['marketplace:verify', 'finance:write'] },
      // Members' WhatsApp messages, the automatic answers, and office replies.
      { href: '/admin/whatsapp', label: 'WhatsApp desk', action: 'support:read' },
      // The WhatsApp Cloud API keys, entered from the portal and kept encrypted
      // (src/db/integration-settings.ts). role:grant, because whoever holds the
      // keys can message every member in the federation's name.
      { href: '/admin/integrations', label: 'API connections — WhatsApp and Meta', action: 'role:grant' },
      // Offers and features switched on for everyone, a state or one account (src/db/activations.ts).
      { href: '/admin/activations', label: 'Offers and access — by region or account', action: 'role:grant' },
      // How the federation answers "what did the system do on our behalf?"
      // without reading TypeScript.
      { href: '/admin/workflows', label: 'Automations', action: 'workflow:read' },
      // Delivery, not composition. There is no screen anywhere that sends a
      // notification by hand — every message is derived from a domain event
      // that already happened — so this module reads and never writes, and it
      // is gated on notification:read rather than notification:send.
      { href: '/admin/notifications', label: 'Notification delivery', action: 'notification:read' },
      // The communication policy (14 November 2026): WhatsApp first, email
      // reserved; the daily email quota and the message consumption report.
      { href: '/admin/communications', label: 'Communications: WhatsApp and email', action: 'notification:read' },
      // TWO ENTRIES, NOT ONE, and they are different jobs. `/admin/listings` is
      // the item review queue — an editorial act, worked by whoever decides
      // whether a gi may be advertised. `/admin/marketplace` is the console:
      // seller applications, verification, held commission, disputes, brand
      // authorisations. Folding them under one label sent everybody looking for
      // a seller's record to a list of unreviewed photographs.
      // The federation's own shop: products, sizes, prices in rupees, stock, publishing.
      { href: '/admin/shop-catalogue', label: 'Shop: products and stock', action: 'shop:read' },
      { href: '/admin/shop-purchasing', label: 'Shop: suppliers and purchase orders', action: 'shop:read' },
      // The international shop (drizzle/0084): countries, currencies, delivery,
      // taxes and payment methods abroad; merchandising; reviews; statistics;
      // and the buying guides awaiting a named reviewer.
      { href: '/admin/shop-international', label: 'Shop: selling abroad', action: 'shop:read' },
      { href: '/admin/shop-merchandising', label: 'Shop: merchandising', action: 'shop:read' },
      { href: '/admin/shop-reviews', label: 'Shop: reviews and questions', action: 'shop:read' },
      { href: '/admin/shop-insights', label: 'Shop: what buyers look for', action: 'shop:read' },
      { href: '/admin/shop-guides', label: 'Shop: buying guides', action: 'content:read' },
      { href: '/admin/marketplace', label: 'Marketplace console', action: 'marketplace:read' },
      { href: '/admin/listings', label: 'Item review', action: 'marketplace:review' },
    ],
  },
  {
    label: 'Assurance',
    modules: [
      // The source register and the federation's own instruments, in one place
      // and drawn as two registers. Gated on 'policy:read' rather than on
      // 'content:read': editorial authority over the website is not authority
      // over what MMAKF's rules are, and folding the two would put the policy
      // register in front of everybody who can edit a page.
      { href: '/admin/policy', label: 'Policy Centre', action: 'policy:read' },
      { href: '/admin/cases', label: 'Cases', action: 'safeguarding:read' },
      // RELABELLED. This entry said "Audit trail" and pointed at the two-person
      // approval queue, which reads no audit event at all — so anybody looking
      // for the federation's record of its own decisions was sent to a list of
      // pending requests and found nothing. Two different screens with two
      // different jobs.
      { href: '/admin/approvals', label: 'Two-person control', action: 'audit:read', note: 'Acts that need a second person to agree' },
      { href: '/admin/audit', label: 'Audit log', action: 'audit:read' },
    ],
  },
];

/** Every module a principal may reach, grouped, with empty groups dropped. */
export function adminNavFor(
  can: (action: string) => boolean
): AdminGroup[] {
  return ADMIN_GROUPS
    .map((g) => ({ ...g, modules: g.modules.filter((m) => (m.anyOf?.length ? m.anyOf.some((a) => can(a)) : can(m.action))) }))
    .filter((g) => g.modules.length > 0);
}
