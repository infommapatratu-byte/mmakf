// What each role application on /join asks, beyond the role, the scope and
// the free evidence note.
//
// Owner, 3 December 2026: "all forms are also not containing the appropriate
// sections". A referee and an athlete were asked the same thing: "Evidence".
// Now each role gets its own short section: a referee their licence and the
// competitions they have refereed, an instructor where they teach and their
// first-aid certificate, an athlete their club and events.
//
// Every question is optional (src/lib/detail-fields.ts) and none of them is a
// requirement: the federation has not set evidence requirements for any role
// (EVIDENCE_REQUIREMENTS_NOT_SET in src/db/onboarding.ts), and a reviewer
// decides. The answers are filed with the application's evidence, under the
// question's own label, so the reviewer's queue (/admin/onboarding) shows them
// as asked.
import { opt, GRADE_OPTIONS, type DetailField } from '@/lib/detail-fields';

export interface RoleDetails { heading: string; fields: DetailField[] }

const GRADE: DetailField = { name: 'grade', label: 'Your grade', kind: 'select', options: GRADE_OPTIONS };
const CLUB: DetailField = { name: 'club', label: 'Club or dojo', kind: 'text', max: 160 };
const MEMBER_NO: DetailField = { name: 'memberNo', label: 'Your MMAKF member number, if you have one', kind: 'text', max: 40 };

export const ROLE_DETAILS: Readonly<Record<string, RoleDetails>> = {
  INSTRUCTOR: {
    heading: 'About your teaching',
    fields: [
      GRADE, MEMBER_NO,
      { name: 'teachingYears', label: 'Years teaching', kind: 'number', max: 80 },
      { name: 'teachesAt', label: 'Where you teach now', kind: 'text', max: 200 },
      { name: 'firstAid', label: 'First-aid certificate', kind: 'select', options: opt(['current', 'Current'], ['expired', 'Expired'], ['none', 'None yet']) },
    ],
  },
  EXAMINER: {
    heading: 'About your grading experience',
    fields: [
      GRADE, MEMBER_NO,
      { name: 'gradeYear', label: 'Year you were awarded that grade', kind: 'number', max: 2100 },
      { name: 'gradings', label: 'Gradings you have examined or assisted at', kind: 'text', max: 400, help: 'Where, and roughly how many.' },
    ],
  },
  REFEREE: {
    heading: 'About your refereeing',
    fields: [
      GRADE, MEMBER_NO,
      { name: 'licence', label: 'Refereeing licence or grade, and who issued it', kind: 'text', max: 200 },
      { name: 'competitions', label: 'Competitions you have refereed', kind: 'text', max: 400,
        help: 'The most recent few, with the level: district, state, national or international.' },
    ],
  },
  JUDGE: {
    heading: 'About your judging',
    fields: [
      GRADE, MEMBER_NO,
      { name: 'licence', label: 'Judging licence or grade, and who issued it', kind: 'text', max: 200 },
      { name: 'competitions', label: 'Competitions you have judged', kind: 'text', max: 400,
        help: 'The most recent few, with the level: district, state, national or international.' },
    ],
  },
  ATHLETE: {
    heading: 'About your karate',
    fields: [
      GRADE, CLUB, MEMBER_NO,
      { name: 'events', label: 'Events you compete in', kind: 'select', options: opt(['kata', 'Kata'], ['kumite', 'Kumite'], ['both', 'Both']) },
      { name: 'level', label: 'Highest level you have competed at', kind: 'select', options: opt(
        ['none', 'Not yet competed'], ['district', 'District'], ['state', 'State'], ['national', 'National'], ['international', 'International'],
      ) },
    ],
  },
  MEMBER: {
    heading: 'About your karate',
    fields: [GRADE, CLUB],
  },
};

export function roleDetails(role: unknown): RoleDetails | null {
  return typeof role === 'string' && Object.prototype.hasOwnProperty.call(ROLE_DETAILS, role) ? ROLE_DETAILS[role] : null;
}
