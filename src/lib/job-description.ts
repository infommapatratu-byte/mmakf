// The context every job page gives around a post's own text.
//
// Owner, 28 November 2026: "the description is negligible; there should be
// sufficient description". A post's own fields (description, responsibilities,
// qualifications, experience, skills) are what HR approved for it. Around them
// the page now explains, from the post's structured fields, what its team does,
// what its level means, how and where the work is done, and how applying and
// selection work at MMAKF.
//
// Every sentence here is true of every post it is shown on. None promises pay,
// benefits, a date or an outcome: pay comes only from the approved figure on
// the post, and where there is none the page says "to be confirmed".

/** What each department does, keyed by department code. */
export const DEPARTMENT_ABOUT: Record<string, string> = {
  ADMIN: 'Administration and operations keeps the federation running day to day: offices, records, correspondence, schedules and the support every other team relies on.',
  HR: 'Human resources recruits, onboards and looks after the federation’s people: vacancies, selection, staff records, policies and the questions staff bring.',
  FINANCE: 'Finance and accounts looks after the federation’s money: fees and receipts, payments, budgets, payroll, audit and the books.',
  LEGAL: 'Legal and compliance keeps the federation within the law and its own rules: contracts, policies, data protection, safeguarding and disputes.',
  ANALYTICS: 'Business intelligence and analytics turns the federation’s records into figures its leaders can act on: membership, events, programmes and finance.',
  IT: 'Information technology and cybersecurity builds and protects the federation’s platform — the website, member accounts, payments and data — and the devices its staff use.',
  AI: 'Artificial intelligence and research builds the federation’s AI tools and studies how they help members and staff. Anything AI drafts for the public is published only after a named person approves it.',
  EDUCATION: 'Education, training and development designs and runs the federation’s courses for students, instructors, officials and staff.',
  SPORTSCI: 'Sports science and athlete development supports athletes’ training, conditioning, testing and progression.',
  INSTRUCTION: 'Karate instruction and coaching teaches Karate-Do in classes, schools and programmes, from a first lesson to black belt and beyond.',
  OFFICIALS: 'Refereeing, judging and technical officials trains, grades and assigns the referees and judges who run the federation’s competitions.',
  EVENTS: 'Events and tournament management plans and runs championships, gradings, camps and seminars: venues, schedules, entries, results and safety.',
  INTERNATIONAL: 'International relations handles the federation’s dealings with organisations and institutions outside India.',
  COMMS: 'Marketing, communications and public relations tells the federation’s story: the website, social media, the press and campaigns.',
  PARTNERSHIPS: 'Partnerships, sponsorships and fundraising builds the federation’s relationships with sponsors, partners and supporters.',
  PROCUREMENT: 'Procurement and supply chain buys what the federation needs — equipment, uniforms and services — fairly and on record.',
  FACILITIES: 'Infrastructure and facilities looks after the federation’s buildings, training halls and equipment.',
  MEDICAL: 'Medical and athlete welfare looks after the health and safety of athletes and members, in training and at events.',
  REGIONAL: 'Regional, state and district administration runs the federation in the states and districts: clubs, members, local events and offices.',
  SECURITY: 'Security, protection and risk keeps members, visitors, staff and premises safe, within the law.',
  SALES: 'Sales and business development finds the companies, public bodies and institutions that bring MMAKF programmes to their people, and agrees the terms.',
  PROGRAMMES: 'Programmes for corporates, government and institutions delivers Karate-Do, self-defence, wellbeing and team-building programmes to companies, public bodies, schools and universities.',
  GOVT: 'Government relations and liaison works with ministries, departments and public bodies on the federation’s programmes and permissions.',
  GLOBE: 'MMAKF Globe brings Karate-Do, self-defence, wellbeing and team-building programmes to universities, schools and institutes outside India, working in collaboration with each institution.',
};

/** What each level means for the person who holds it. */
export const LEVEL_SCOPE: Record<string, string> = {
  internship: 'An internship is a learning post: you work on real tasks with a named supervisor, who meets you every week and reviews your learning goals with you.',
  assistant: 'An assistant post: you carry out defined work, with guidance from your team. No experience is required.',
  associate: 'An associate post: you carry out a defined area of work on your own, with at least two years of relevant experience behind you.',
  // A post saved before the level was renamed (owner, 25 December 2026) reads as Assistant.
  entry: 'An assistant post: you carry out defined work, with guidance from your team. No experience is required.',
  executive: 'An executive post: you own a defined area of work, deliver it to the agreed standard and report on it.',
  specialist: 'A specialist post: you bring expertise the team relies on and answer for the quality of that work.',
  team_lead: 'A team-lead post: you organise a team’s daily work, keep its standard and are the first person it turns to.',
  manager: 'A manager post: you plan your area’s work, lead its people and answer for its results.',
  director: 'A director post: you lead a department, campus or region, set its direction within the federation’s plan and answer for it to the leadership.',
  vp: 'A vice-president post: you lead a line of the federation’s work across several teams, as part of its executive leadership.',
  c_suite: 'A C-suite post: you lead a function of the whole federation, or of MMAKF Globe in a region, as part of its executive leadership.',
  consultant: 'A consultant or adviser engagement: you bring expertise for a defined scope and term, under a written agreement.',
  volunteer: 'A volunteer post: you give your time to the federation’s events and programmes. It is not employment.',
};

/** How the work is arranged. */
export const ARRANGEMENT_ABOUT: Record<string, string> = {
  on_site: 'The work is done in person, at the place named above.',
  hybrid: 'Hybrid: part of the week at the place named above and part remotely, as the team agrees.',
  remote: 'Remote: you work from where you are, with the team online.',
  field: 'Field-based: the work travels — to clubs, schools, venues and partner institutions in the area named above.',
};

/** What the employment type means. */
export const EMPLOYMENT_ABOUT: Record<string, string> = {
  permanent: 'Permanent employment with the federation.',
  fixed_term: 'A fixed-term post: the term is set out in the offer letter.',
  contract: 'A contract: the scope, term and pay are set out in the offer letter.',
  consultant: 'A consultancy: the scope, term and any fee are set out in a written agreement.',
  intern: 'An internship: its length, its weekly hours and whether it is paid are stated on this page, and set out again in the offer letter.',
  apprentice: 'An apprenticeship: you learn on the job, on the terms set out in the offer letter.',
  volunteer: 'Voluntary: it is not paid employment.',
  secondment: 'A secondment: you stay employed by your own organisation and work with MMAKF for an agreed period.',
};

/** How applying works, for every post. True of the applicant desk as built. */
export const HOW_APPLYING_WORKS: readonly string[] = [
  'You apply with an MMAKF account, and follow your application on your applications page, where you can also message the recruiting team.',
  'You can hold one application at a time. To apply for another post, withdraw this one first.',
  'Updates reach you as notifications on your phone or computer. If you are selected, the offer letter comes by email.',
];

export interface RoleContext {
  team: string | null;
  level: string | null;
  work: string[];
}

/** The context sections for one post, from its structured fields. Missing fields give nothing, not a guess. */
export function roleContext(v: {
  departmentCode?: string | null;
  level?: string | null;
  workArrangement?: string | null;
  employmentType?: string | null;
}): RoleContext {
  // An internship's page sets out its length, hours, pay and terms in full, so
  // the sentences on its level and type would only say them again.
  const internship = v.level === 'internship';
  return {
    team: (v.departmentCode && DEPARTMENT_ABOUT[v.departmentCode]) || null,
    level: (!internship && v.level && LEVEL_SCOPE[v.level]) || null,
    work: [
      v.employmentType && !internship ? EMPLOYMENT_ABOUT[v.employmentType] : undefined,
      v.workArrangement ? ARRANGEMENT_ABOUT[v.workArrangement] : undefined,
    ].filter((x): x is string => Boolean(x)),
  };
}
