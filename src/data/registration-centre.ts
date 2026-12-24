// The Registration Centre: one place to start any registration with MMAKF.
//
// Owner's brief (MMAKF — Registration UX unification, received 28 November
// 2026): "Create one central Registration Centre accessible from the main
// navigation and homepage." And: "All entry points must use the same
// underlying workflow and identity records" — so this is a SIGNPOST, not a new
// form. Every choice below opens a workflow the federation already runs; none
// duplicates one.
//
// Owner's master corrective brief, 23 December 2026, section 04: "Replace the
// enormous dropdown with six clear entry points. 1. Learn Karate 2. Compete
// 3. Teach and Officiate 4. Join the Network 5. Partner With Us 6. Work With
// Us. Each opens relevant choices only. Include search for users who already
// know the service they need." And: "Do not make people repeat decisions they
// have already made": every link carries its choice into the form (?role=,
// ?level=, ?kind=, ?audience=) or opens the programme's own page.
//
// Every choice keeps the key it had in the drop-down of 30 November, so a
// ?go=<key> or ?t=<key> link made for it still goes straight to its form. The
// five old group keys (?c=people and so on) open the nearest of the six.
//
// Event service providers register at /partners/apply (src/db/event-ops.ts) and
// follow their verification at /my/partner.
// tests/registration-centre.test.ts checks every href against the routes.

export interface RegistrationType {
  /** Stable: old ?go=<key> and ?t=<key> links use it. */
  key: string;
  label: string;
  detail: string;
  href: string;
  /** Other words people search with. Never shown. */
  keywords?: string;
}

export type RegistrationPathKey = 'learn' | 'compete' | 'teach' | 'network' | 'partner' | 'work';

export interface RegistrationPath {
  key: RegistrationPathKey;
  title: string;
  summary: string;
  types: RegistrationType[];
}

export const REGISTRATION_PATHS: readonly RegistrationPath[] = [
  {
    key: 'learn',
    title: 'Learn Karate',
    summary: 'Classes and courses for you or your child, or for your school or company.',
    types: [
      { key: 'student', label: 'Join a class', detail: 'Training for yourself or your child, online or in person.', href: '/start/individual', keywords: 'student beginner child children kid son daughter parent training lesson online dojo self defence defense fitness enrol enroll admission monthly' },
      { key: 'course', label: 'A course or training programme', detail: 'Enrol in an academy course, online or in person.', href: '/courses', keywords: 'programme program enrol enroll online belt academy admission certificate' },
      { key: 'event', label: 'A seminar, camp or grading', detail: 'The federation calendar, each event with its own registration while it is open.', href: '/events', keywords: 'seminar camp grading calendar workshop event belt exam' },
      { key: 'grading-course', label: 'Dan preparation', detail: 'Brown belt and above: preparing for your Dan examination.', href: '/courses/programmes/programme.dan-preparation', keywords: 'dan black belt grading grade exam examination preparation shodan' },
      { key: 'school', label: 'Karate for a school', detail: 'The school application form.', href: '/learn/apply?audience=school', keywords: 'principal students pe physical education sports teacher' },
      { key: 'university', label: 'Karate for a college or university', detail: 'The college and university application form.', href: '/learn/apply?audience=university', keywords: 'campus students college' },
      { key: 'company', label: 'Karate for a company', detail: 'Wellbeing, self-defence and team-building for your people.', href: '/learn/apply?audience=corporate', keywords: 'corporate employees staff office workplace employer defense' },
      { key: 'government', label: 'Karate for a government or public body', detail: 'Training for personnel and trainees, and women’s self-defence.', href: '/learn/apply?audience=government', keywords: 'police public sector personnel department defense' },
      { key: 'ngo', label: 'Karate for an NGO or trust', detail: 'Classes and self-defence for the people you work with.', href: '/learn/apply?audience=ngo', keywords: 'charity trust ngo foundation society defense' },
      { key: 'community', label: 'Karate for a community organisation', detail: 'Residents’ associations, community centres, cultural bodies and youth groups.', href: '/learn/apply?audience=community', keywords: 'community residents colony neighbourhood society youth cultural religious' },
      { key: 'globe', label: 'Karate for an institution abroad', detail: 'Universities, schools and institutes outside India: the MMAKF Globe application.', href: '/learn/apply?audience=university&programme=globe', keywords: 'abroad international overseas foreign globe collaboration' },
    ],
  },
  {
    key: 'compete',
    title: 'Compete',
    summary: 'Enter a competition, or bring a team.',
    types: [
      { key: 'nkl', label: 'National Karate League', detail: 'The federation’s flagship competition: its categories, dates and how to enter.', href: '/national-karate-league', keywords: 'nkl league national championship tournament athlete' },
      { key: 'compete', label: 'Enter a competition', detail: 'Your category and the entry fee, on one page.', href: '/enter', keywords: 'athlete entry tournament championship kumite kata compete competition' },
      { key: 'team', label: 'A team or delegation', detail: 'Clubs and state associations enter their team, athletes and coaches.', href: '/compete', keywords: 'team manager delegation state club squad coach' },
      { key: 'athlete', label: 'Athlete role on my account', detail: 'Apply for the athlete role on your account.', href: '/join?role=ATHLETE#apply', keywords: 'athlete role player' },
    ],
  },
  {
    key: 'teach',
    title: 'Teach and Officiate',
    summary: 'Coaches, referees, judges and examiners.',
    types: [
      { key: 'coach', label: 'Coach or instructor', detail: 'Apply for the instructor role on your account.', href: '/join?role=INSTRUCTOR#apply', keywords: 'sensei teacher trainer instructor coaching' },
      { key: 'referee', label: 'Referee', detail: 'Apply for the referee role on your account.', href: '/join?role=REFEREE#apply', keywords: 'official umpire refereeing' },
      { key: 'judge', label: 'Judge', detail: 'Apply for the judge role on your account.', href: '/join?role=JUDGE#apply', keywords: 'official kata judging' },
      { key: 'examiner', label: 'Examiner', detail: 'Apply for the examiner role on your account.', href: '/join?role=EXAMINER#apply', keywords: 'grading examiner belt' },
      { key: 'instructor-course', label: 'Instructor development', detail: 'Shodan and above: seminars and supervised teaching.', href: '/courses/programmes/programme.instructor-development', keywords: 'teacher training certification coaching course instructor' },
    ],
  },
  {
    key: 'network',
    title: 'Join the Network',
    summary: 'Membership, and affiliation for clubs, academies, associations and institutions.',
    types: [
      { key: 'account', label: 'Membership', detail: 'Apply to be an MMAKF member, with your dojo or unit.', href: '/join?role=MEMBER#apply', keywords: 'member membership card' },
      { key: 'club', label: 'Club or dojo', detail: 'Affiliate your club and pay the first year online.', href: '/affiliate-register?level=club', keywords: 'dojo affiliation affiliate' },
      { key: 'academy', label: 'Karate academy', detail: 'Affiliate your academy.', href: '/affiliate-register?level=academy', keywords: 'academy affiliation affiliate' },
      { key: 'training-centre', label: 'Regional training centre', detail: 'Affiliate a regional training centre.', href: '/affiliate-register?level=training-centre', keywords: 'centre center affiliation affiliate regional' },
      { key: 'district', label: 'District association', detail: 'Affiliate a district association.', href: '/affiliate-register?level=district', keywords: 'district association affiliation affiliate' },
      { key: 'state', label: 'State association', detail: 'Affiliate a state association.', href: '/affiliate-register?level=state', keywords: 'state association affiliation affiliate' },
      { key: 'affiliate-school', label: 'School', detail: 'Affiliate your school with MMAKF.', href: '/affiliate-register?level=school', keywords: 'school affiliation affiliate' },
      { key: 'affiliate-college', label: 'College or university', detail: 'Affiliate your college or university.', href: '/affiliate-register?level=college', keywords: 'college university campus affiliation affiliate' },
      { key: 'affiliate-company', label: 'Company', detail: 'Affiliate your company.', href: '/affiliate-register?level=corporate', keywords: 'company corporate employer business affiliation affiliate' },
      { key: 'institution', label: 'Another institution', detail: 'Affiliate another kind of institution.', href: '/affiliate-register?level=institution', keywords: 'institution institute organisation organization affiliation affiliate' },
      { key: 'renew', label: 'Renew an affiliation', detail: 'With the code on your charter.', href: '/affiliation/renew', keywords: 'renewal charter renew annual' },
    ],
  },
  {
    key: 'partner',
    title: 'Partner With Us',
    summary: 'Sponsors, suppliers, services, sellers and the press.',
    types: [
      { key: 'sponsor', label: 'Sponsor an event', detail: 'The National Karate League’s sponsorship packages, from the title sponsorship down.', href: '/sponsorship', keywords: 'sponsorship brand advertise title sponsor nkl partner' },
      { key: 'vendor', label: 'Vendor or supplier', detail: 'Equipment, uniforms, printing, production, audio-visual, stalls and rentals for events.', href: '/partners/apply?kind=vendor', keywords: 'supplier equipment uniform printing stall exhibitor' },
      { key: 'hotel', label: 'Hotel or accommodation', detail: 'Register your property, then publish rooms for an event.', href: '/partners/apply?kind=hotel', keywords: 'accommodation stay rooms lodge hospitality' },
      { key: 'transport', label: 'Transport', detail: 'Buses, taxis, travel agencies and transfers.', href: '/partners/apply?kind=transport', keywords: 'bus taxi travel cab' },
      { key: 'catering', label: 'Food and catering', detail: 'Caterers, restaurants, kitchens, packaged food and water.', href: '/partners/apply?kind=catering', keywords: 'food caterer restaurant' },
      { key: 'fitness', label: 'Fitness and sports science', detail: 'Gyms, fitness equipment, physiotherapy, sports massage and nutrition.', href: '/partners/apply?kind=fitness', keywords: 'gym physiotherapy nutrition massage' },
      { key: 'medical', label: 'Medical', detail: 'Hospitals, clinics, ambulances and medical teams.', href: '/partners/apply?kind=medical', keywords: 'hospital clinic ambulance doctor' },
      { key: 'security', label: 'Security', detail: 'Licensed security agencies and event safety.', href: '/partners/apply?kind=security', keywords: 'guards safety' },
      { key: 'venue', label: 'Venue or infrastructure', detail: 'Arenas, halls, tatami and equipment, power and internet.', href: '/partners/apply?kind=venue', keywords: 'arena hall stadium tatami' },
      { key: 'seller', label: 'Sell in the MMAKF shop', detail: 'Apply to list your equipment and uniforms.', href: '/seller/apply', keywords: 'shop sell marketplace seller merchandise' },
      { key: 'media', label: 'Media accreditation', detail: 'Journalists, photographers, videographers and broadcasters covering MMAKF events.', href: '/partners/apply?kind=media', keywords: 'press journalist photographer reporter broadcaster news' },
    ],
  },
  {
    key: 'work',
    title: 'Work With Us',
    summary: 'Jobs, internships, volunteering and specialist work.',
    types: [
      { key: 'job', label: 'A job or internship', detail: 'Apply for a post at the federation.', href: '/careers', keywords: 'career employment vacancy internship hiring work staff' },
      { key: 'volunteer', label: 'Volunteer or event staff', detail: 'Volunteer and event-workforce posts, when they are open.', href: '/careers?level=volunteer', keywords: 'volunteer event staff helper' },
      { key: 'specialist', label: 'Specialist', detail: 'Physiotherapists, nutritionists, sports scientists and psychologists who give consultations.', href: '/specialists/apply', keywords: 'physiotherapist nutritionist psychologist sports science consultation' },
    ],
  },
];

export interface RegistrationHelp extends RegistrationType {
  keywords: string;
  /** The words that name this way back, for ranking a search. Never shown. */
  names: string;
}

/**
 * For someone who has started already (brief, section 04: "Already
 * registered? Sign in / Continue an application / Resume registration / Pay an
 * outstanding invoice / Recover your account / Contact support"). Signing in
 * and resuming a registration share one link while both lead to your own
 * page: the fees still due, with a way to pay each, and your courses and entries.
 */
export const REGISTRATION_HELP: readonly RegistrationHelp[] = [
  { key: 'signin', label: 'Already registered? Sign in or resume a registration', detail: 'Your MMAKF page: fees still due, your courses and your competition entries.', href: '/my', keywords: 'sign signin login log account member page dashboard resume continue unfinished', names: 'sign signin login log resume' },
  { key: 'continue', label: 'Continue an application', detail: 'An application you began: open it with its reference and access code.', href: '/start#resume', keywords: 'continue application draft reference access code saved', names: 'continue draft' },
  // Signed out, /my is the sign-in page: ?next brings the person back to their fees after it.
  { key: 'pay', label: 'Pay an outstanding fee or invoice', detail: 'Fees due on your account. An invoice from MMAKF has its own payment link.', href: '/my?next=%2Fmy%23fd-h#fd-h', keywords: 'pay payment fee fees invoice due dues outstanding balance', names: 'pay payment fee invoice dues' },
  { key: 'recover', label: 'Recover your account', detail: 'Forgotten your password, or lost access to your email or phone.', href: '/account/recover', keywords: 'recover forgot forgotten password reset locked access account', names: 'recover forgot forgotten password reset' },
  { key: 'support', label: 'Contact support', detail: 'Ask the MMAKF office.', href: '/support', keywords: 'support help contact question office problem', names: 'support help contact' },
];

/** The five group keys of the old drop-down, for links made before 24 December 2026. */
const OLD_GROUPS: Record<string, RegistrationPathKey> = {
  people: 'learn', teams: 'network', events: 'learn', partners: 'partner', institutions: 'learn',
};

export function registrationPath(key: string | null | undefined): RegistrationPath | null {
  if (!key) return null;
  const k = Object.prototype.hasOwnProperty.call(OLD_GROUPS, key) ? OLD_GROUPS[key] : key;
  return REGISTRATION_PATHS.find((p) => p.key === k) ?? null;
}

/** One choice by its key, or null. */
export function registrationType(key: string | null | undefined): RegistrationType | null {
  for (const p of REGISTRATION_PATHS) for (const t of p.types) if (t.key === key) return t;
  return null;
}

/** The entry point a choice sits under. */
export function pathOfType(key: string | null | undefined): RegistrationPath | null {
  return REGISTRATION_PATHS.find((p) => p.types.some((t) => t.key === key)) ?? null;
}

// ── Search ──────────────────────────────────────────────────────────────────
//
// People type what they want in their own words: "referee registration",
// "karate classes for my son", "jobs", "forgot password". So: accents and
// possessives are folded away; words that say nothing about the service
// (register, registration, for, my, karate...) are dropped while another word
// is left; a plural finds its singular ("referees", "classes"); a longer form
// finds its stem ("volunteering", "enroll"); and a choice that matches more of
// the words, or matches them in its name, comes first.

export interface RegistrationHit extends RegistrationType {
  /** The entry point, or 'help' for the ways back of "Already started?". */
  path: RegistrationPathKey | 'help';
  pathTitle: string;
}

export const SEARCH_LIMIT = 12;

const FILLER = new Set([
  'a', 'an', 'and', 'as', 'at', 'be', 'become', 'can', 'do', 'for', 'form', 'how', 'i', 'in', 'is', 'it', 'join', 'karate',
  'me', 'mmakf', 'my', 'near', 'need', 'of', 'on', 'or', 'our', 'please', 'register', 'registering', 'registration',
  'registrations', 'apply', 'applying', 'application', 'the', 'to', 'want', 'we', 'with', 'you', 'your',
]);

/** Lower-case words, accents folded, possessives dropped. */
export function searchWords(v: string): string[] {
  return v
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** The word as typed, and without a plural ending: referees → referee, classes → class, universities → university. */
function forms(w: string): string[] {
  const out: string[] = [];
  if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) {
    out.push(w.slice(0, -1));
    if (/es$/.test(w)) out.push(w.slice(0, -2));
    if (/ies$/.test(w)) out.push(`${w.slice(0, -3)}y`);
  }
  // A stem shorter than three letters would find too much ("fees" → "fe" → "federation").
  return [w, ...out.filter((f) => f.length >= 3)];
}

/** Does query word `w` find word `h` of a choice? */
function finds(w: string, h: string): boolean {
  if (forms(w).some((f) => h.startsWith(f))) return true;
  // A longer form of a word of five letters or more: volunteering → volunteer, enroll → enrol.
  return h.length >= 5 && w.startsWith(h);
}

/**
 * Search the choices and the ways back. Returns at most SEARCH_LIMIT hits,
 * best first, and how many more there were.
 */
export function searchRegistrations(query: string | null | undefined): { hits: RegistrationHit[]; more: number } {
  const all = searchWords(String(query ?? '').slice(0, 80));
  const kept = all.filter((w) => !FILLER.has(w) && !/^\d+$/.test(w));
  const q = kept.length ? kept : all;
  if (!q.length) return { hits: [], more: 0 };

  const entries: Array<{ t: RegistrationHit; hay: string[]; name: string[]; help: boolean }> = [];
  for (const p of REGISTRATION_PATHS) {
    for (const t of p.types) {
      entries.push({
        t: { ...t, path: p.key, pathTitle: p.title },
        hay: searchWords(`${t.label} ${t.detail} ${t.keywords ?? ''} ${p.title}`),
        name: searchWords(`${t.label} ${t.key}`),
        help: false,
      });
    }
  }
  for (const h of REGISTRATION_HELP) {
    entries.push({
      t: { ...h, path: 'help', pathTitle: 'Already started?' },
      hay: searchWords(`${h.label} ${h.detail} ${h.keywords}`),
      name: searchWords(`${h.label} ${h.names}`),
      help: true,
    });
  }

  const scored = entries
    .map((e, i) => ({
      e, i,
      matched: q.filter((w) => e.hay.some((h) => finds(w, h))).length,
      named: q.filter((w) => e.name.some((h) => finds(w, h))).length,
    }))
    .filter((s) => s.matched > 0);
  if (!scored.length) return { hits: [], more: 0 };
  // Show the choices that match the most words: every word when some choice
  // matches them all, otherwise the closest. Those named by the words first.
  const best = Math.max(...scored.map((s) => s.matched));
  const shown = scored
    .filter((s) => s.matched === best)
    .sort((a, b) => b.named - a.named || a.i - b.i);
  return { hits: shown.slice(0, SEARCH_LIMIT).map((s) => s.e.t), more: Math.max(0, shown.length - SEARCH_LIMIT) };
}
