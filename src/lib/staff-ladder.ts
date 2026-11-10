// The staff ladder: intern to C-level, and what each grade may do.
//
// The owner, 9 November 2026: "more than 5,000 full-time employees, apart from
// a crore students … many profile types of access … from assistant or intern
// to C-level."
//
// TWO QUESTIONS, ANSWERED SEPARATELY.
//   · WHICH WORK — the FUNCTION (finance, help desk, competitions…). Each
//     function is one existing role in src/lib/rbac.ts, so this file invents no
//     permission: it only chooses among the ones the federation already defined.
//   · HOW MUCH OF IT — the GRADE, 1 to 10. rbac.ts applies gradeAllows() to
//     every action the role confers:
//        1  Intern ............ sees the function's work; changes only their own tasks
//        2  Assistant ......... also answers help-desk tickets
//        3–5 Executive to
//            Assistant Manager  does the work: records, edits, enters, schedules
//        6+ Manager and above . also approves, publishes, issues, decides, pays out
//   Personal details (person:read_pii) start at grade 3, bulk exports at 6.
//
// NOT ON THE LADDER, deliberately: safeguarding and medical officers, examiners,
// referees and judges, and the elected offices. Those are appointments of a
// named individual for a reason, not a level anyone reaches by promotion, and
// they are granted one by one on the Accounts page.

import type { Role } from '@/lib/rbac';

export interface StaffGrade {
  rank: number;
  key: string;
  band: string;
  label: string;
  examples: string;
  may: string;
}

export const STAFF_GRADES: StaffGrade[] = [
  { rank: 1, key: 'intern', band: 'G1', label: 'Intern', examples: 'Intern, apprentice, volunteer', may: 'Sees the work of their function. Changes only their own tasks.' },
  { rank: 2, key: 'assistant', band: 'G2', label: 'Assistant / Trainee', examples: 'Office assistant, trainee, help-desk assistant', may: 'Sees the work and answers help-desk tickets. Changes no records.' },
  { rank: 3, key: 'executive', band: 'G3', label: 'Executive / Associate', examples: 'Executive, associate, operator, clerk', may: 'Does the work: records, edits, enters results, schedules. Approves nothing.' },
  { rank: 4, key: 'senior_executive', band: 'G4', label: 'Senior Executive / Coordinator', examples: 'Senior executive, coordinator, team lead', may: 'As executive, for a team.' },
  { rank: 5, key: 'assistant_manager', band: 'G5', label: 'Assistant Manager', examples: 'Assistant manager, deputy manager', may: 'As executive; prepares decisions for a manager.' },
  { rank: 6, key: 'manager', band: 'G6', label: 'Manager', examples: 'Manager, district manager', may: 'The full authority of the function in their area: approves, publishes, issues.' },
  { rank: 7, key: 'senior_manager', band: 'G7', label: 'Senior Manager', examples: 'Senior manager, state manager', may: 'As manager, over a larger area.' },
  { rank: 8, key: 'head', band: 'G8', label: 'Head of Department / General Manager', examples: 'Head of department, general manager, state head', may: 'The function in full; usually national or state-wide.' },
  { rank: 9, key: 'director', band: 'G9', label: 'Director / Vice President', examples: 'Director, vice president, national head', may: 'The function in full, nationally.' },
  { rank: 10, key: 'c_level', band: 'G10', label: 'C-level', examples: 'CEO, COO, CFO, CTO, CHRO, CMO', may: 'Executive office: the whole federation\'s operations, nationally.' },
];

export const gradeOf = (rank: number | null | undefined) => STAFF_GRADES.find((g) => g.rank === Number(rank)) ?? null;

/** How a grade narrows a role: kept in rbac.ts beside can(), re-exported here. */
export { gradeAllows } from '@/lib/rbac';

export interface StaffFunction {
  key: string;
  label: string;
  /** The role this work is, and the role it becomes from a grade upward (a director's role). */
  role: Role;
  seniorRole?: { fromGrade: number; role: Role };
  /** Where the binding sits: chosen by the granter within these. */
  scopes: Array<'national' | 'state' | 'district'>;
}

export const STAFF_FUNCTIONS: StaffFunction[] = [
  { key: 'member_services', label: 'Member services and help desk', role: 'SUPPORT_AGENT', scopes: ['national', 'state', 'district'] },
  { key: 'training_operations', label: 'Training operations (classes, programmes, bookings, registers)', role: 'TRAINING_OPERATIONS', seniorRole: { fromGrade: 8, role: 'TRAINING_DIRECTOR' }, scopes: ['national', 'state', 'district'] },
  { key: 'coaching', label: 'Coaching workforce (coach hiring and assignment)', role: 'COACH_MANAGER', scopes: ['national', 'state'] },
  { key: 'competitions', label: 'Competitions and events', role: 'COMPETITION_ADMIN', scopes: ['national', 'state', 'district'] },
  { key: 'academy', label: 'Academy and course content (LMS)', role: 'EDUCATION_OFFICER', scopes: ['national', 'state'] },
  { key: 'communications', label: 'Media, communications and website', role: 'MEDIA_OFFICER', scopes: ['national', 'state'] },
  { key: 'finance', label: 'Finance and accounts', role: 'FINANCE_OFFICER', scopes: ['national', 'state'] },
  { key: 'hr', label: 'Human resources', role: 'HR_OFFICER', scopes: ['national', 'state'] },
  { key: 'schools', label: 'Schools programme', role: 'SCHOOL_PROGRAM_MANAGER', scopes: ['national', 'state', 'district'] },
  { key: 'corporate', label: 'Corporate programme', role: 'CORPORATE_PROGRAM_MANAGER', scopes: ['national', 'state'] },
  { key: 'universities', label: 'Universities programme', role: 'UNIVERSITY_PROGRAM_MANAGER', scopes: ['national', 'state'] },
  { key: 'audit', label: 'Audit and compliance (read-only by nature)', role: 'AUDITOR', scopes: ['national', 'state'] },
  { key: 'state_office', label: 'State office administration', role: 'STATE_ADMIN', scopes: ['state'] },
  { key: 'district_office', label: 'District office administration', role: 'DISTRICT_ADMIN', scopes: ['district'] },
  { key: 'executive_office', label: 'Executive office (general management)', role: 'TRAINING_DIRECTOR', seniorRole: { fromGrade: 10, role: 'FEDERATION_ADMIN' }, scopes: ['national'] },
];

export const functionOf = (key: string) => STAFF_FUNCTIONS.find((f) => f.key === key) ?? null;

/** The role a function is held as at a grade. */
export function roleFor(fn: StaffFunction, grade: number): Role {
  return fn.seniorRole && grade >= fn.seniorRole.fromGrade ? fn.seniorRole.role : fn.role;
}
