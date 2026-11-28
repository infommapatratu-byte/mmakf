// The Registration Centre: one place to start any registration with MMAKF.
//
// Owner's brief (MMAKF — Registration UX unification, received 28 November
// 2026): "Create one central Registration Centre accessible from the main
// navigation and homepage. Organise it into five primary categories … Show only
// these five categories initially. Reveal specific registration types after the
// user selects a category." And: "All entry points must use the same underlying
// workflow and identity records" — so this is a SIGNPOST, not a new form. Every
// type below opens a workflow the federation already runs; none duplicates one.
//
// Event service providers register at /partners/apply (src/db/event-ops.ts) and
// follow their verification at /my/partner.
// tests/registration-centre.test.ts checks every href against the routes.

export interface RegistrationType {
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
      { label: 'Student or member', detail: 'Join a class for yourself or your child: admission and membership.', href: '/start/individual' },
      { label: 'MMAKF account', detail: 'Your account and member record, in one form.', href: '/register' },
      { label: 'Athlete', detail: 'Apply for the athlete role on your account.', href: '/join?role=ATHLETE#apply' },
      { label: 'Coach or instructor', detail: 'Apply for the instructor role on your account.', href: '/join?role=INSTRUCTOR#apply' },
      { label: 'Referee', detail: 'Apply for the referee role on your account.', href: '/join?role=REFEREE#apply' },
      { label: 'Judge', detail: 'Apply for the judge role on your account.', href: '/join?role=JUDGE#apply' },
      { label: 'Examiner', detail: 'Apply for the examiner role on your account.', href: '/join?role=EXAMINER#apply' },
      { label: 'Specialist', detail: 'Coaches, referees, sports scientists, physiotherapists, nutritionists and psychologists who give consultations.', href: '/specialists/apply' },
      { label: 'Check a member ID', detail: 'Verify any MMAKF member ID against the national register.', href: '/registration#verify' },
    ],
  },
  {
    key: 'teams',
    title: 'Teams & Organisations',
    summary: 'Clubs, academies, associations, team managers and delegations.',
    types: [
      { label: 'Club or dojo', detail: 'Affiliate your club and pay the first year online.', href: '/affiliate-register?level=club' },
      { label: 'Karate academy', detail: 'Affiliate your academy.', href: '/affiliate-register?level=academy' },
      { label: 'Regional training centre', detail: 'Affiliate a regional training centre.', href: '/affiliate-register?level=training-centre' },
      { label: 'District association', detail: 'Affiliate a district association.', href: '/affiliate-register?level=district' },
      { label: 'State association', detail: 'Affiliate a state association.', href: '/affiliate-register?level=state' },
      { label: 'Team or delegation entry', detail: 'Clubs and state associations enter their team, athletes and coaches for a competition.', href: '/compete' },
      { label: 'Delegation rooms, travel and credentials', detail: 'For a delegation’s manager: hotel rooms, transfers and members’ credentials.', href: '/my/event-travel' },
      { label: 'Renew an affiliation', detail: 'With the code on your charter.', href: '/affiliation/renew' },
    ],
  },
  {
    key: 'events',
    title: 'Events & Education',
    summary: 'Tournaments, gradings, seminars, courses and certification.',
    types: [
      { label: 'Tournaments, gradings and seminars', detail: 'The federation calendar, with each event’s own registration while it is open.', href: '/events' },
      { label: 'National Karate League', detail: 'The league’s events and entries.', href: '/national-karate-league' },
      { label: 'Courses and training programmes', detail: 'Enrol in an academy course, online or in person.', href: '/courses' },
      { label: 'Instructor development', detail: 'Courses on the path to teaching and certification.', href: '/courses?category=instructor-development#enrol' },
      { label: 'Grading preparation', detail: 'Courses that prepare you for your next grade.', href: '/courses?category=grading-preparation#enrol' },
      { label: 'Jobs and internships', detail: 'Apply for a post at the federation.', href: '/careers' },
      { label: 'Volunteers and event staff', detail: 'Volunteer and event-workforce posts, when they are open.', href: '/careers?level=volunteer' },
    ],
  },
  {
    key: 'partners',
    title: 'Partners & Services',
    summary: 'Sellers, event service providers, sponsors and partners.',
    types: [
      { label: 'Event vendors and suppliers', detail: 'Equipment, uniforms, printing, production, audio-visual, stalls and rentals for events.', href: '/partners/apply?kind=vendor' },
      { label: 'Hotels and accommodation', detail: 'Register your property, then publish rooms for an event.', href: '/partners/apply?kind=hotel' },
      { label: 'Transport', detail: 'Buses, taxis, travel agencies and transfers.', href: '/partners/apply?kind=transport' },
      { label: 'Food and catering', detail: 'Caterers, restaurants, kitchens, packaged food and water.', href: '/partners/apply?kind=catering' },
      { label: 'Medical and security', detail: 'Hospitals, clinics, ambulances, medical teams and licensed security agencies.', href: '/partners/apply?kind=medical' },
      { label: 'Venues and infrastructure', detail: 'Arenas, halls, tatami and equipment, power and internet.', href: '/partners/apply?kind=venue' },
      { label: 'Sell in the MMAKF shop', detail: 'Apply to list your equipment and uniforms.', href: '/seller/apply' },
      { label: 'Your provider page', detail: 'Verification, the events you serve and, for hotels, your rooms.', href: '/my/partner' },
    ],
  },
  {
    key: 'institutions',
    title: 'Institutions & Media',
    summary: 'Schools, colleges, universities, companies, institutions abroad and the press.',
    types: [
      { label: 'School', detail: 'Karate in your school, and school affiliation.', href: '/karate-for-schools' },
      { label: 'College or university', detail: 'Karate on your campus, and college affiliation.', href: '/karate-for-universities' },
      { label: 'Company', detail: 'Wellbeing, self-defence and team-building programmes for your people.', href: '/karate-for-corporates' },
      { label: 'Institutions abroad: MMAKF Globe', detail: 'Universities, schools and institutes outside India, in collaboration.', href: '/mmakf-globe' },
      { label: 'Other institution', detail: 'Affiliate another kind of institution.', href: '/affiliate-register?level=institution' },
      { label: 'Media accreditation', detail: 'Journalists, photographers, videographers and broadcasters covering MMAKF events.', href: '/partners/apply?kind=media' },
      { label: 'Media and press', detail: 'Press coverage and the federation’s official channels.', href: '/press' },
    ],
  },
];

export function registrationCategory(key: string | null | undefined): RegistrationCategory | null {
  return REGISTRATION_CATEGORIES.find((c) => c.key === key) ?? null;
}
