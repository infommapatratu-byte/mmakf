// What each kind of affiliating body is asked on /affiliate-register, beyond
// the name, place and contact everyone gives.
//
// Owner, 3 December 2026: "all forms are also not containing the appropriate
// sections". A state association and a school were asked exactly what a dojo
// was asked: a name, a city and a responsible person. Now each level gets its
// own section: a club its chief instructor and students, a school its board
// and principal, an association its office-bearers and clubs.
//
// Every question here is optional (src/lib/detail-fields.ts). The answers are
// kept in the application's stored payload under `affiliationDetails` and are
// shown to the office on /admin/applications/[id]. Nothing here states a
// requirement for affiliation: the office decides.
import { opt, INSTRUCTOR_GRADE_OPTIONS, detailAnswers, type DetailField } from '@/lib/detail-fields';

export interface AffiliationForm {
  /** The heading of the level's own section. */
  heading: string;
  /** "Name of the club or institution", in this level's words. */
  nameLabel: string;
  /** "Responsible person", in this level's words. */
  contactLabel: string;
  fields: DetailField[];
}

const SCHOOL_BOARDS = opt(
  ['cbse', 'CBSE'], ['cisce', 'CISCE (ICSE and ISC)'], ['state', 'State board'],
  ['ib', 'International Baccalaureate'], ['cambridge', 'Cambridge (CAIE)'], ['nios', 'NIOS'], ['other', 'Another board'],
);

const YEAR_FOUNDED: DetailField = { name: 'foundedYear', label: 'Year founded', kind: 'number', max: 2100 };
const REGISTRATION: DetailField = {
  name: 'registrationNo', label: 'Registration number, if registered', kind: 'text', max: 80,
  help: 'As a society, trust, company or firm.',
};

const DOJO_FIELDS: DetailField[] = [
  { name: 'chiefInstructor', label: 'Chief instructor', kind: 'text', max: 120 },
  { name: 'chiefInstructorGrade', label: 'Chief instructor’s grade', kind: 'select', options: INSTRUCTOR_GRADE_OPTIONS },
  { name: 'chiefInstructorMemberNo', label: 'Chief instructor’s MMAKF member number, if any', kind: 'text', max: 40 },
  { name: 'style', label: 'Style taught', kind: 'text', max: 80, help: 'For example Shotokan.' },
  { name: 'students', label: 'Students training now', kind: 'number', max: 100_000 },
  { name: 'venue', label: 'Where you train', kind: 'text', max: 200, help: 'Your own dojo, a school hall, a community centre…' },
  YEAR_FOUNDED,
  REGISTRATION,
];

export const AFFILIATION_FORMS: Readonly<Record<string, AffiliationForm>> = {
  club: {
    heading: 'About the club', nameLabel: 'Name of the club or dojo',
    contactLabel: 'Responsible person (owner or chief instructor)', fields: DOJO_FIELDS,
  },
  academy: {
    heading: 'About the academy', nameLabel: 'Name of the academy',
    contactLabel: 'Responsible person (owner or chief instructor)',
    fields: [...DOJO_FIELDS.slice(0, 5), { name: 'branches', label: 'Branches', kind: 'number', max: 1000 }, ...DOJO_FIELDS.slice(5)],
  },
  'training-centre': {
    heading: 'About the training centre', nameLabel: 'Name of the training centre',
    contactLabel: 'Responsible person (director or head coach)',
    fields: [
      { name: 'headCoach', label: 'Head coach', kind: 'text', max: 120 },
      { name: 'headCoachGrade', label: 'Head coach’s grade', kind: 'select', options: INSTRUCTOR_GRADE_OPTIONS },
      { name: 'matArea', label: 'Mat area', kind: 'text', max: 80, help: 'For example 12 m × 12 m.' },
      { name: 'capacity', label: 'Athletes it can train at once', kind: 'number', max: 10_000 },
      { name: 'residentialPlaces', label: 'Residential places, if any', kind: 'number', max: 10_000 },
      { name: 'clubsServed', label: 'Clubs it would serve', kind: 'number', max: 10_000 },
      REGISTRATION,
    ],
  },
  school: {
    heading: 'About the school', nameLabel: 'Name of the school',
    contactLabel: 'Responsible person (principal or sports coordinator)',
    fields: [
      { name: 'board', label: 'Board', kind: 'select', options: SCHOOL_BOARDS },
      { name: 'udise', label: 'UDISE+ code, if you have it', kind: 'text', max: 20 },
      { name: 'principal', label: 'Principal', kind: 'text', max: 120 },
      { name: 'students', label: 'Students in the school', kind: 'number', max: 100_000 },
      { name: 'karateNow', label: 'Who teaches karate at the school now, if anyone', kind: 'text', max: 200 },
    ],
  },
  college: {
    heading: 'About the college or university', nameLabel: 'Name of the college or university',
    contactLabel: 'Responsible person (director of physical education or sports officer)',
    fields: [
      { name: 'kind', label: 'The institution is', kind: 'select', options: opt(
        ['university', 'A university'], ['affiliated_college', 'A college affiliated to a university'],
        ['autonomous_college', 'An autonomous college'], ['institute', 'An institute (engineering, medical, management or other)'],
        ['other', 'Something else'],
      ) },
      { name: 'affiliatedTo', label: 'Affiliating university, for a college', kind: 'text', max: 160 },
      { name: 'sportsHead', label: 'Director of physical education or sports officer', kind: 'text', max: 120 },
      { name: 'students', label: 'Students enrolled', kind: 'number', max: 1_000_000 },
    ],
  },
  corporate: {
    heading: 'About the company', nameLabel: 'Company name',
    contactLabel: 'Responsible person (HR, wellness or administration)',
    fields: [
      { name: 'industry', label: 'Industry', kind: 'text', max: 120 },
      { name: 'employees', label: 'Employees', kind: 'number', max: 10_000_000 },
      { name: 'gstin', label: 'GSTIN, for the invoice', kind: 'text', max: 15 },
    ],
  },
  district: {
    heading: 'About the district association', nameLabel: 'Name of the district association',
    contactLabel: 'Responsible person (president or secretary)',
    fields: [
      { name: 'district', label: 'District', kind: 'text', max: 100 },
      { name: 'president', label: 'President', kind: 'text', max: 120 },
      { name: 'secretary', label: 'Secretary', kind: 'text', max: 120 },
      { name: 'clubs', label: 'Clubs in the district', kind: 'number', max: 10_000 },
      REGISTRATION,
    ],
  },
  state: {
    heading: 'About the state association', nameLabel: 'Name of the state association',
    contactLabel: 'Responsible person (president or general secretary)',
    fields: [
      { name: 'president', label: 'President', kind: 'text', max: 120 },
      { name: 'generalSecretary', label: 'General secretary', kind: 'text', max: 120 },
      { name: 'districts', label: 'Districts with a district association or club', kind: 'number', max: 1000 },
      { name: 'clubs', label: 'Clubs in the state', kind: 'number', max: 100_000 },
      REGISTRATION,
    ],
  },
  institution: {
    heading: 'About the institution', nameLabel: 'Name of the institution',
    contactLabel: 'Responsible person',
    fields: [
      { name: 'kind', label: 'Kind of institution', kind: 'text', max: 120, help: 'For example a sports academy, a training school or a hostel.' },
      { name: 'head', label: 'Head of the institution', kind: 'text', max: 120 },
      { name: 'people', label: 'People in the institution', kind: 'number', max: 10_000_000 },
    ],
  },
};

export function affiliationForm(levelKey: unknown): AffiliationForm | null {
  return typeof levelKey === 'string' && Object.prototype.hasOwnProperty.call(AFFILIATION_FORMS, levelKey) ? AFFILIATION_FORMS[levelKey] : null;
}

/** The level's own answers, from a stored application payload, in the words the applicant saw. */
export function affiliationAnswers(payload: Record<string, unknown> | null | undefined): Array<{ label: string; value: string }> {
  const form = affiliationForm(payload?.affiliationLevel);
  return form ? detailAnswers(form.fields, payload?.affiliationDetails) : [];
}
