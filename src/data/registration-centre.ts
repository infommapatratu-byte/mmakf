// The Registration Centre: one place to start any registration with MMAKF.
//
// Owner's brief (MMAKF — Registration UX unification, received 28 November
// 2026): "Create one central Registration Centre accessible from the main
// navigation and homepage. Organise it into five primary categories". And:
// "All entry points must use the same underlying workflow and identity
// records" — so this is a SIGNPOST, not a new form. Every type below opens a
// workflow the federation already runs; none duplicates one.
//
// Owner, 30 November 2026, on the five folding sections: "instead of many there
// should be one register option with roll off; improve this, it is messy". So
// the page is now ONE drop-down, "I want to register as / for", grouped by the
// five categories, and one Register button (src/pages/registration-centre.astro).
// Each type has a stable key, which is what the drop-down sends. Entries that
// were not registrations (checking a member ID, a provider's own page, press
// coverage, a delegation's travel desk) were taken out of the list; they stay
// where they always were.
//
// Event service providers register at /partners/apply (src/db/event-ops.ts) and
// follow their verification at /my/partner.
// tests/registration-centre.test.ts checks every href against the routes.

export interface RegistrationType {
  /** Stable, sent by the drop-down (?go=<key>). */
  key: string;
  label: string;
  detail: string;
  href: string;
}

export interface RegistrationCategory {
  key: 'people' | 'teams' | 'events' | 'partners' | 'institutions';
  title: string;
  summary: string;
  types: RegistrationType[];
}

export const REGISTRATION_CATEGORIES: readonly RegistrationCategory[] = [
  {
    key: 'people',
    title: 'People & Membership',
    summary: 'Students, members, athletes, coaches, referees, judges and examiners.',
    types: [
      { key: 'student', label: 'Student: join a class', detail: 'Training for yourself or your child, online or in person.', href: '/start/individual' },
      { key: 'account', label: 'My MMAKF account', detail: 'Your account and member record, in one form.', href: '/register' },
      { key: 'compete', label: 'Athlete: enter a competition', detail: 'Your category and the entry fee, on one page.', href: '/enter' },
      { key: 'athlete', label: 'Athlete role on my account', detail: 'Apply for the athlete role on your account.', href: '/join?role=ATHLETE#apply' },
      { key: 'coach', label: 'Coach or instructor', detail: 'Apply for the instructor role on your account.', href: '/join?role=INSTRUCTOR#apply' },
      { key: 'referee', label: 'Referee', detail: 'Apply for the referee role on your account.', href: '/join?role=REFEREE#apply' },
      { key: 'judge', label: 'Judge', detail: 'Apply for the judge role on your account.', href: '/join?role=JUDGE#apply' },
      { key: 'examiner', label: 'Examiner', detail: 'Apply for the examiner role on your account.', href: '/join?role=EXAMINER#apply' },
      { key: 'specialist', label: 'Specialist', detail: 'Physiotherapists, nutritionists, sports scientists and psychologists who give consultations.', href: '/specialists/apply' },
    ],
  },
  {
    key: 'teams',
    title: 'Teams & Organisations',
    summary: 'Clubs, academies, associations, team managers and delegations.',
    types: [
      { key: 'club', label: 'Club or dojo', detail: 'Affiliate your club and pay the first year online.', href: '/affiliate-register?level=club' },
      { key: 'academy', label: 'Karate academy', detail: 'Affiliate your academy.', href: '/affiliate-register?level=academy' },
      { key: 'training-centre', label: 'Regional training centre', detail: 'Affiliate a regional training centre.', href: '/affiliate-register?level=training-centre' },
      { key: 'district', label: 'District association', detail: 'Affiliate a district association.', href: '/affiliate-register?level=district' },
      { key: 'state', label: 'State association', detail: 'Affiliate a state association.', href: '/affiliate-register?level=state' },
      { key: 'team', label: 'Team or delegation for a competition', detail: 'Clubs and state associations enter their team, athletes and coaches.', href: '/compete' },
      { key: 'renew', label: 'Renew an affiliation', detail: 'With the code on your charter.', href: '/affiliation/renew' },
    ],
  },
  {
    key: 'events',
    title: 'Events & Education',
    summary: 'Tournaments, gradings, seminars, courses and certification.',
    types: [
      { key: 'course', label: 'A course or training programme', detail: 'Enrol in an academy course, online or in person.', href: '/courses' },
      { key: 'event', label: 'A seminar, grading or event', detail: 'The federation calendar, each event with its own registration while it is open.', href: '/events' },
      { key: 'instructor-course', label: 'Instructor development', detail: 'Courses on the path to teaching and certification.', href: '/courses?category=instructor-development#enrol' },
      { key: 'grading-course', label: 'Grading preparation', detail: 'Courses that prepare you for your next grade.', href: '/courses?category=grading-preparation#enrol' },
      { key: 'job', label: 'A job or internship', detail: 'Apply for a post at the federation.', href: '/careers' },
      { key: 'volunteer', label: 'Volunteer or event staff', detail: 'Volunteer and event-workforce posts, when they are open.', href: '/careers?level=volunteer' },
    ],
  },
  {
    key: 'partners',
    title: 'Partners & Services',
    summary: 'Sponsors, sellers and event service providers.',
    types: [
      { key: 'sponsor', label: 'Sponsor an event', detail: 'The National Karate League’s sponsorship packages, from the title sponsorship down.', href: '/sponsorship' },
      { key: 'vendor', label: 'Vendor or supplier', detail: 'Equipment, uniforms, printing, production, audio-visual, stalls and rentals for events.', href: '/partners/apply?kind=vendor' },
      { key: 'hotel', label: 'Hotel or accommodation', detail: 'Register your property, then publish rooms for an event.', href: '/partners/apply?kind=hotel' },
      { key: 'transport', label: 'Transport', detail: 'Buses, taxis, travel agencies and transfers.', href: '/partners/apply?kind=transport' },
      { key: 'catering', label: 'Food and catering', detail: 'Caterers, restaurants, kitchens, packaged food and water.', href: '/partners/apply?kind=catering' },
      { key: 'fitness', label: 'Fitness and sports science', detail: 'Gyms, fitness equipment, physiotherapy, sports massage and nutrition.', href: '/partners/apply?kind=fitness' },
      { key: 'medical', label: 'Medical', detail: 'Hospitals, clinics, ambulances and medical teams.', href: '/partners/apply?kind=medical' },
      { key: 'security', label: 'Security', detail: 'Licensed security agencies and event safety.', href: '/partners/apply?kind=security' },
      { key: 'venue', label: 'Venue or infrastructure', detail: 'Arenas, halls, tatami and equipment, power and internet.', href: '/partners/apply?kind=venue' },
      { key: 'seller', label: 'Sell in the MMAKF shop', detail: 'Apply to list your equipment and uniforms.', href: '/seller/apply' },
    ],
  },
  {
    key: 'institutions',
    title: 'Institutions & Media',
    summary: 'Schools, colleges, companies, public bodies, NGOs, institutions abroad and the press.',
    types: [
      // Register opens the form itself (owner, 3 December 2026: "application
      // for school ... not to form"); each form asks that kind of applicant
      // its own questions (WIZARD_STEPS, src/db/applications.ts).
      { key: 'school', label: 'School', detail: 'Karate in your school: the school application form.', href: '/learn/apply?audience=school' },
      { key: 'university', label: 'College or university', detail: 'Karate on your campus: the college and university application form.', href: '/learn/apply?audience=university' },
      { key: 'company', label: 'Company', detail: 'Wellbeing, self-defence and team-building programmes for your people: the company application form.', href: '/learn/apply?audience=corporate' },
      { key: 'government', label: 'Government or public body', detail: 'Training for personnel, trainees and women’s self-defence: the public-sector application form.', href: '/learn/apply?audience=government' },
      { key: 'ngo', label: 'NGO, trust or community', detail: 'Classes and self-defence for the people you work with.', href: '/learn/apply?audience=ngo' },
      { key: 'globe', label: 'Institution abroad (MMAKF Globe)', detail: 'Universities, schools and institutes outside India, in collaboration: the MMAKF Globe application.', href: '/learn/apply?audience=university&programme=globe' },
      { key: 'institution', label: 'Affiliate a school, college or institution', detail: 'Affiliation with MMAKF: choose the kind of institution, then its own questions and the first year’s fee.', href: '/affiliate-register' },
      { key: 'media', label: 'Media accreditation', detail: 'Journalists, photographers, videographers and broadcasters covering MMAKF events.', href: '/partners/apply?kind=media' },
    ],
  },
];

export function registrationCategory(key: string | null | undefined): RegistrationCategory | null {
  return REGISTRATION_CATEGORIES.find((c) => c.key === key) ?? null;
}

/** One registration type by its key (what the drop-down sends), or null. */
export function registrationType(key: string | null | undefined): RegistrationType | null {
  for (const c of REGISTRATION_CATEGORIES) for (const t of c.types) if (t.key === key) return t;
  return null;
}
