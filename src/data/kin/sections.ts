// Karate India Network: the corporate division, affiliation, Launch & Growth,
// education, partnerships, knowledge and the institutional pages (owner's
// specification of 3 December 2026).
//
// Written to the specification's limits: no guaranteed protection or health
// result, no statutory CSR status, no government recognition, no franchise or
// revenue promise, no fees or validity periods that have not been approved,
// and no partner named before a partnership is confirmed.

export interface KinBlock { heading: string; body?: string; points?: string[] }
export interface KinPage {
  slug: string;
  title: string;
  /** Under 160 characters: the page's description. */
  description: string;
  lead: string;
  blocks: KinBlock[];
  note?: string;
  /** Programme paths to link at the foot of the page. */
  related?: string[];
}

// ── Corporate division (/corporate) ─────────────────────────────────────────
export const KIN_CORPORATE: KinPage[] = [
  {
    slug: 'karate', title: 'Corporate Karate',
    description: 'Structured Karate programmes for employees at every level: on-site or multi-location training, corporate Karate clubs and executive programmes.',
    lead: 'Structured Karate for employees at every level of experience, delivered at the workplace or nearby and planned around working patterns.',
    blocks: [
      { heading: 'What it includes', points: ['On-site training at your premises', 'Multi-location programmes across offices or plants', 'Instructor deployment, with supervision and reporting', 'Regular weekly programmes', 'Corporate Karate clubs run by and for employees', 'Executive programmes for senior leaders', 'Internal grading where applicable', 'Employee participation management and reports', 'Corporate competitions'] },
      { heading: 'How a programme is shaped', body: 'Each programme starts from your locations, working hours, number of participants and aims. We propose a schedule, an instructor arrangement and a way of reporting participation; nothing is charged before you agree a proposal.' },
    ],
    related: ['/course/corporate/corporate-karate', '/course/corporate/executive-karate', '/course/corporate/corporate-karate-clubs'],
  },
  {
    slug: 'self-defence', title: 'Workplace self-defence',
    description: 'Workplace safety awareness, personal safety and women\'s self-defence programmes for organisations, taught as awareness, avoidance and practical fundamentals.',
    lead: 'Personal-safety programmes for employees: awareness first, then avoidance, de-escalation and practical defensive fundamentals.',
    blocks: [
      { heading: 'Programmes', points: ['General workplace safety awareness', 'Personal safety at work and while travelling', 'Women\'s self-defence, with women instructors on request', 'Situational awareness', 'Conflict avoidance and de-escalation', 'Confidence development', 'Safe movement and practical defensive fundamentals', 'Workshops for teams and departments'] },
      { heading: 'How it is taught', body: 'Sessions are practical and scaled to the group. Participants practise with pads and partners under supervision; anyone with an injury or condition is given an alternative.' },
    ],
    note: 'No course can guarantee protection from violence. These programmes build awareness and confidence and teach practical fundamentals; they are not presented as making anyone safe.',
    related: ['/course/corporate/employee-self-defence', '/course/corporate/womens-workplace-self-defence'],
  },
  {
    slug: 'wellness', title: 'Corporate wellness',
    description: 'Karate-based wellness activity for employees: movement, mobility, coordination, concentration, discipline and stress-management activities.',
    lead: 'Regular, enjoyable activity drawn from Karate training, for employees of every fitness level.',
    blocks: [
      { heading: 'What it covers', points: ['Physical activity suited to the group', 'Mobility and posture habits', 'Coordination', 'Concentration and breathing', 'Discipline and routine', 'Stress-management activities', 'Healthy movement habits for desk-based work', 'Employee engagement'] },
      { heading: 'Formats', body: 'Short sessions at the start or end of the day, lunchtime classes, or a series of workshops.' },
    ],
    note: 'These are activity programmes, not medical or therapeutic treatment. Anyone with a health condition should consult a doctor before taking part.',
    related: ['/course/corporate/employee-wellness'],
  },
  {
    slug: 'leadership', title: 'Leadership and team development',
    description: 'Leadership and team programmes built on Karate practice: discipline, decision-making, focus, accountability, respect, coordination and resilience.',
    lead: 'Programmes that use Karate practice to explore how people lead, decide and work together.',
    blocks: [
      { heading: 'Themes', points: ['Discipline', 'Decision-making', 'Focus', 'Accountability', 'Respect', 'Team coordination', 'Communication', 'Resilience', 'Professional development'] },
      { heading: 'Format', body: 'Practical sessions followed by structured reflection, for leadership groups or whole teams. Exercises are scaled so that no one needs prior Karate experience.' },
    ],
    related: ['/course/corporate/leadership-development', '/course/corporate/corporate-team-development'],
  },
  {
    slug: 'sports', title: 'Corporate sports',
    description: 'Corporate Karate sports programmes: employee leagues, corporate championships, inter-company competitions, annual programmes and corporate sports clubs.',
    lead: 'Karate as part of your organisation\'s sports programme, from a club to an annual championship.',
    blocks: [
      { heading: 'What we organise', points: ['Corporate sports programmes', 'Employee Karate leagues', 'Corporate championships', 'Inter-company competitions', 'Annual sports programmes', 'Corporate sports clubs', 'Competition administration and officials'] },
    ],
    related: ['/course/corporate/corporate-championships', '/course/corporate/corporate-sports-development'],
  },
  {
    slug: 'affiliation', title: 'Corporate affiliation',
    description: 'A structured pathway for corporate organisations to take part in the Karate India Network ecosystem: profile, employee programmes and events.',
    lead: 'A structured pathway for an organisation to take part in the Karate India Network ecosystem.',
    blocks: [
      { heading: 'What affiliation can include', points: ['A corporate institutional profile, published with your consent', 'Employee programme management', 'Organisation-level participation', 'Corporate training initiatives', 'Participation in applicable events', 'Publishing your corporate Karate activity', 'Coordination of institutional programmes'] },
      { heading: 'How to apply', body: 'Corporate affiliation follows the affiliation process: application, documents, verification and approval. The annual fee is on the Corporate affiliation page.' },
    ],
  },
  {
    slug: 'csr', title: 'Corporate social responsibility',
    description: 'Collaboration opportunities for CSR programmes: rural Karate, athlete support, women\'s safety education, school sport, scholarships and inclusion.',
    lead: 'Collaboration on community programmes through Karate, proposed and agreed with your CSR team.',
    blocks: [
      { heading: 'Areas for collaboration', points: ['Rural Karate development', 'Support for underprivileged athletes', 'Women\'s safety education', 'School sports development', 'Community sports infrastructure', 'Athlete scholarships', 'Instructor development', 'Inclusive sports participation', 'Community development programmes'] },
      { heading: 'How a collaboration starts', body: 'Send a project enquiry with the region, the people you wish to reach and the scale you have in mind. We prepare a proposal with the programme, its delivery and its reporting.' },
    ],
    note: 'Karate India Network does not represent itself as a registered CSR implementing agency. Whether a collaboration qualifies under your CSR policy and the law is for your organisation to determine; we provide the documentation you ask for.',
  },
  {
    slug: 'partnerships', title: 'Corporate partnerships',
    description: 'Partnership pathways for corporations, sports brands, equipment makers, technology, healthcare, hospitality, education, media and insurance companies.',
    lead: 'Pathways for organisations whose work connects with Karate and sport.',
    blocks: [
      { heading: 'Who we partner with', points: ['Corporations', 'Sports brands', 'Equipment manufacturers', 'Technology companies', 'Healthcare organisations', 'Hospitality companies', 'Educational organisations', 'Infrastructure companies', 'Media organisations', 'Insurance companies', 'Professional service organisations'] },
    ],
    note: 'Partners are named on this site only once a partnership is confirmed.',
  },
  {
    slug: 'sponsorship', title: 'Corporate sponsorship',
    description: 'Sponsorship of championships, leagues, athletes, academies, equipment, community programmes, scholarships and institutional initiatives.',
    lead: 'Sponsorship that supports Karate\'s athletes, programmes and events.',
    blocks: [
      { heading: 'What can be sponsored', points: ['Championships', 'Leagues', 'Athletes', 'Academies', 'Equipment', 'Community programmes', 'Scholarships', 'Institutional initiatives'] },
      { heading: 'The National Karate League', body: 'The National Karate League is organised by MMAKF, which publishes its sponsorship packages, each with what it includes and how to apply, on the league\'s official site.' },
    ],
    note: 'Only confirmed commercial partners are published.',
  },
  {
    slug: 'delivery', title: 'Corporate delivery models',
    description: 'How corporate programmes are delivered: one-time workshops, short programmes, recurring sessions, annual engagement and multi-location deployment.',
    lead: 'The ways a programme can be delivered, from a single workshop to a year-round engagement.',
    blocks: [
      { heading: 'Models', points: ['One-time workshops', 'Short-term programmes', 'Recurring employee programmes', 'Annual corporate engagement', 'Multi-location deployment', 'Dedicated instructor arrangements', 'Customised enterprise programmes', 'Institutional consultation'] },
      { heading: 'Choosing a model', body: 'Most organisations start with a workshop or a short programme and continue with a recurring programme once they have seen participation. Multi-location and dedicated-instructor arrangements suit larger organisations.' },
    ],
  },
];

// ── Affiliation (/affiliation) ──────────────────────────────────────────────
export interface KinAffiliation {
  key: string;
  title: string;
  description: string;
  purpose: string;
  eligibility: string[];
  benefits: string[];
  requirements: string[];
  documents: string[];
}

export const KIN_AFFILIATION_STEPS = [
  { t: 'Application', d: 'Submit the application form for your category.' },
  { t: 'Documents', d: 'Provide the documents listed for your category.' },
  { t: 'Payment', d: 'The annual fee shown for your category is paid once the office has reviewed your application.' },
  { t: 'Verification', d: 'The office checks your documents and, where relevant, your instructors and premises.' },
  { t: 'Approval', d: 'You are told the decision and its reasons.' },
  { t: 'Digital certificate', d: 'An approved affiliation receives a digital certificate that anyone can verify.' },
  { t: 'Profile publication', d: 'Your profile appears in the network directory only with your consent.' },
  { t: 'Renewal', d: 'Affiliations are renewed on the terms stated on the certificate.' },
] as const;

export const KIN_AFFILIATIONS: KinAffiliation[] = [
  { key: 'individual', title: 'Individual affiliation', description: 'Affiliation for practitioners who want to be part of the Karate India Network community.',
    purpose: 'For a practitioner who wants a recognised place in the network: a profile, access to programmes and events, and a record of their participation.',
    eligibility: ['Anyone practising Karate', 'Applicants under 18 apply with a parent or guardian'],
    benefits: ['A network profile, published only with consent', 'Access to network programmes and events', 'Updates on opportunities'],
    requirements: ['A completed application', 'Accurate personal details'],
    documents: ['Proof of identity', 'For applicants under 18, a guardian\'s consent'] },
  { key: 'athlete', title: 'Athlete affiliation', description: 'Affiliation for competing athletes: a network profile, event access and a record of participation.',
    purpose: 'For athletes who compete or intend to, so that their participation is recorded and they hear of events and opportunities.',
    eligibility: ['Practitioners who compete or train to compete', 'Applicants under 18 apply with a parent or guardian'],
    benefits: ['A record of network participation', 'Information on events and athlete-development opportunities', 'A profile in the directory, only with consent'],
    requirements: ['A completed application', 'Details of club and grade'],
    documents: ['Proof of identity and date of birth', 'Proof of grade, if any', 'For applicants under 18, a guardian\'s consent'] },
  { key: 'instructor', title: 'Instructor affiliation', description: 'Affiliation for Karate instructors: a verified profile, professional development and opportunities.',
    purpose: 'For instructors who want a verified place in the network, access to professional development and visibility to institutions seeking instructors.',
    eligibility: ['Practising Karate instructors'],
    benefits: ['A verified instructor profile, with consent', 'Access to professional development', 'Visibility for instructor opportunities'],
    requirements: ['A completed application', 'Details of grade, teaching experience and where you teach'],
    documents: ['Proof of identity', 'Proof of grade', 'Evidence of teaching experience', 'A first-aid certificate, if held', 'Police verification, where required for work with children'] },
  { key: 'coach', title: 'Coach affiliation', description: 'Affiliation for competition coaches: a verified profile and coaching development.',
    purpose: 'For coaches who prepare athletes for competition and want a verified place in the network and access to coaching development.',
    eligibility: ['Practising competition coaches'],
    benefits: ['A verified coach profile, with consent', 'Access to coaching development', 'Information on events and athlete programmes'],
    requirements: ['A completed application', 'Coaching experience and the athletes or teams coached'],
    documents: ['Proof of identity', 'Proof of grade', 'Evidence of coaching experience', 'Police verification, where required for work with children'] },
  { key: 'academy', title: 'Academy affiliation', description: 'Affiliation for Karate academies: an institutional profile, development support and network participation.',
    purpose: 'For academies that want a recognised place in the network, institutional development support and access to programmes and events.',
    eligibility: ['Operating Karate academies'],
    benefits: ['An academy profile in the directory, with consent', 'Access to Launch & Growth support', 'Participation in network programmes and events'],
    requirements: ['A completed application', 'Details of the academy, its chief instructor, students and premises'],
    documents: ['Registration or ownership documents, if registered', 'Proof of the chief instructor\'s grade', 'Proof of premises', 'Safeguarding policy, if held'] },
  { key: 'club', title: 'Club affiliation', description: 'Affiliation for Karate clubs: a club profile and participation in network programmes and events.',
    purpose: 'For clubs that want a place in the network and access to its programmes, events and development support.',
    eligibility: ['Operating Karate clubs'],
    benefits: ['A club profile, with consent', 'Access to programmes and events', 'Development support'],
    requirements: ['A completed application', 'Details of the club, its instructor and members'],
    documents: ['Club registration, if registered', 'Proof of the instructor\'s grade', 'Proof of training venue'] },
  { key: 'dojo', title: 'Dojo affiliation', description: 'Affiliation for dojos: a dojo profile and participation in network programmes and events.',
    purpose: 'For dojos that want a place in the network and access to its programmes and events.',
    eligibility: ['Operating dojos'],
    benefits: ['A dojo profile, with consent', 'Access to programmes and events'],
    requirements: ['A completed application', 'Details of the dojo, its instructor and members'],
    documents: ['Proof of the instructor\'s grade', 'Proof of premises'] },
  { key: 'district', title: 'District affiliation', description: 'Affiliation for district-level Karate organisations: coordination and programme development.',
    purpose: 'For district-level organisations that coordinate clubs and programmes in their district.',
    eligibility: ['Organisations coordinating Karate at district level'],
    benefits: ['Recognition of the district organisation in the network, with consent', 'Programme development support', 'Coordination with network events'],
    requirements: ['A completed application', 'Details of office-bearers and member clubs'],
    documents: ['Registration documents', 'List of office-bearers', 'List of member clubs'] },
  { key: 'state', title: 'State affiliation', description: 'Affiliation for state-level Karate organisations: coordination and programme development.',
    purpose: 'For state-level organisations that coordinate districts, clubs and programmes in their state.',
    eligibility: ['Organisations coordinating Karate at state level'],
    benefits: ['Recognition of the state organisation in the network, with consent', 'Programme development support', 'Coordination with network events'],
    requirements: ['A completed application', 'Details of office-bearers, districts and clubs'],
    documents: ['Registration documents', 'List of office-bearers', 'List of districts and clubs'] },
  { key: 'school', title: 'School affiliation', description: 'Affiliation for schools running Karate: a school profile, programme support and events.',
    purpose: 'For schools that run Karate programmes and want programme support and access to network events.',
    eligibility: ['Schools running or planning a Karate programme'],
    benefits: ['A school profile, with consent', 'Programme and instructor support', 'Access to inter-school events'],
    requirements: ['A completed application', 'Details of the school and its programme'],
    documents: ['School registration or recognition documents', 'Name of the programme coordinator', 'Safeguarding policy'] },
  { key: 'college', title: 'College affiliation', description: 'Affiliation for colleges running Karate: a college profile, club support and events.',
    purpose: 'For colleges that run a Karate club or programme.',
    eligibility: ['Colleges running or planning a Karate club or programme'],
    benefits: ['A college profile, with consent', 'Club and programme support', 'Access to network events'],
    requirements: ['A completed application', 'Details of the college and its programme'],
    documents: ['College registration or affiliation documents', 'Name of the sports officer or coordinator'] },
  { key: 'university', title: 'University affiliation', description: 'Affiliation for universities running Karate: a university profile, club and athlete support.',
    purpose: 'For universities that run Karate clubs, coaching and athlete development.',
    eligibility: ['Universities running or planning Karate programmes'],
    benefits: ['A university profile, with consent', 'Club, coaching and athlete support', 'Access to network events'],
    requirements: ['A completed application', 'Details of the university and its programme'],
    documents: ['University registration documents', 'Name of the director of physical education or sports officer'] },
  { key: 'institutional', title: 'Institutional affiliation', description: 'Affiliation for other institutions running Karate programmes: profile and programme support.',
    purpose: 'For institutions other than schools, colleges and companies (such as sports academies, training schools or community organisations) that run Karate programmes.',
    eligibility: ['Institutions running or planning Karate programmes'],
    benefits: ['An institutional profile, with consent', 'Programme support', 'Access to network events'],
    requirements: ['A completed application', 'Details of the institution and its programme'],
    documents: ['Registration documents', 'Name of the responsible person'] },
  { key: 'corporate', title: 'Corporate affiliation', description: 'Affiliation for companies: a corporate profile, employee programmes and event participation.',
    purpose: 'For companies that run or plan employee Karate programmes and want to take part in the network.',
    eligibility: ['Companies and public-sector organisations'],
    benefits: ['A corporate profile, with consent', 'Employee programme management', 'Participation in applicable events'],
    requirements: ['A completed application', 'Details of the organisation and its programme'],
    documents: ['Company registration documents', 'Name of the programme coordinator'] },
];

// ── Launch & Growth (/launch-and-growth) ───────────────────────────────────
export interface KinArea { key: string; title: string; description: string; lead: string; services: Array<{ t: string; d: string }> }
export const KIN_GROWTH: KinArea[] = [
  { key: 'launch', title: 'Launch', description: 'Support for establishing a Karate academy: feasibility, planning, location, infrastructure, equipment, instructors, curriculum and administration.',
    lead: 'For people and organisations establishing a Karate academy.',
    services: [
      { t: 'Establishing an academy', d: 'What it takes to open an academy, step by step.' },
      { t: 'Academy feasibility', d: 'Whether a location and plan can sustain an academy.' },
      { t: 'Business planning', d: 'Costs, pricing approach and a realistic plan.' },
      { t: 'Location assessment', d: 'Catchment, access and suitability of a venue.' },
      { t: 'Infrastructure planning', d: 'Floor, mats, changing and storage.' },
      { t: 'Equipment planning', d: 'What to buy first and what can wait.' },
      { t: 'Instructor recruitment', d: 'Finding and assessing instructors.' },
      { t: 'Curriculum development', d: 'A syllabus and class structure by age and level.' },
      { t: 'Registration and administration', d: 'Enrolment, records, consent and fees.' },
      { t: 'Brand development', d: 'A name, identity and honest promotion.' },
      { t: 'Student enrolment', d: 'Open days, trial classes and first terms.' },
      { t: 'Digital platform setup', d: 'Online enrolment, attendance and payments.' },
    ] },
  { key: 'growth', title: 'Growth', description: 'Support for growing a Karate academy: expansion, multi-location operations, instructors, retention, partnerships, competition and operations.',
    lead: 'For academies ready to grow.',
    services: [
      { t: 'Academy expansion', d: 'Adding classes, programmes and capacity.' },
      { t: 'Multi-location operations', d: 'Running more than one venue well.' },
      { t: 'Instructor development', d: 'Growing the teaching team.' },
      { t: 'Student retention', d: 'Keeping students progressing and engaged.' },
      { t: 'School partnerships', d: 'Programmes with local schools.' },
      { t: 'Corporate partnerships', d: 'Programmes with local employers.' },
      { t: 'Institutional partnerships', d: 'Work with colleges and organisations.' },
      { t: 'Competition development', d: 'Preparing students for competition.' },
      { t: 'Operational management', d: 'Schedules, staff and quality.' },
      { t: 'Financial planning', d: 'Budgets, cash flow and pricing reviews.' },
      { t: 'Technology integration', d: 'Systems that save administrative time.' },
      { t: 'Organisational development', d: 'Structure and roles for a larger academy.' },
    ] },
  { key: 'professionalisation', title: 'Professionalisation', description: 'Support for running an academy professionally: procedures, student and instructor management, attendance, quality, safeguarding and governance.',
    lead: 'For academies that want to run to a professional standard.',
    services: [
      { t: 'Standard operating procedures', d: 'Written procedures for everyday operations.' },
      { t: 'Student management', d: 'Records, progress and communication.' },
      { t: 'Instructor management', d: 'Roles, supervision and development.' },
      { t: 'Attendance systems', d: 'Reliable attendance records.' },
      { t: 'Programme quality', d: 'Reviewing what is taught and how.' },
      { t: 'Financial administration', d: 'Fees, receipts and records.' },
      { t: 'Safeguarding', d: 'Policies, training and safe practice.' },
      { t: 'Documentation', d: 'Consent forms, policies and records.' },
      { t: 'Institutional governance', d: 'Decision-making and accountability.' },
      { t: 'Performance monitoring', d: 'Measures that show how the academy is doing.' },
    ] },
];

// ── Education (/education) ──────────────────────────────────────────────────
export const KIN_EDUCATION: KinPage[] = [
  { slug: 'schools', title: 'Karate for schools', description: 'Regular Karate, after-school programmes, self-defence workshops, physical education integration, competitions and instructor deployment for schools.',
    lead: 'Programmes planned with the school, within its timetable and its safeguarding policy.',
    blocks: [{ heading: 'What we offer schools', points: ['Regular Karate programmes', 'After-school Karate', 'Self-defence workshops', 'Physical education integration', 'School competitions', 'Instructor deployment', 'Student progress management'] }],
    related: ['/course/educational/school-karate', '/course/educational/school-self-defence', '/course/educational/physical-education-integration'] },
  { slug: 'colleges', title: 'Karate for colleges', description: 'Karate clubs, student development, competitive training, institutional competitions and sports administration support for colleges.',
    lead: 'Clubs and programmes for college students, run on campus.',
    blocks: [{ heading: 'What we offer colleges', points: ['Karate clubs', 'Student development', 'Competitive training', 'Institutional competitions', 'Sports administration support'] }],
    related: ['/course/educational/college-karate', '/course/educational/student-leadership-development'] },
  { slug: 'universities', title: 'Karate for universities', description: 'University Karate development, campus clubs, inter-university participation, coaching, sports research and athlete development.',
    lead: 'University Karate development, from a campus club to an athlete pathway.',
    blocks: [{ heading: 'What we offer universities', points: ['University Karate development', 'Campus Karate clubs', 'Inter-university participation', 'Coaching programmes', 'Sports research collaboration', 'Institutional partnerships', 'Athlete development'] }],
    related: ['/course/educational/university-karate', '/course/educational/university-competition-development'] },
];

// ── Partnerships (/partnerships) ────────────────────────────────────────────
export const KIN_PARTNERSHIPS: KinPage[] = [
  { slug: 'corporate', title: 'Corporate partnerships', description: 'Partnerships with companies on employee programmes, sponsorship and community initiatives in Karate.', lead: 'Companies working with us on employee programmes, sponsorship and community initiatives.', blocks: [{ heading: 'Areas', points: ['Employee programmes', 'Sponsorship', 'Community initiatives', 'Events'] }] },
  { slug: 'institutional', title: 'Institutional partnerships', description: 'Partnerships with institutions developing Karate programmes, instructors and events together.', lead: 'Institutions developing Karate programmes with us.', blocks: [{ heading: 'Areas', points: ['Programme development', 'Instructor deployment', 'Events', 'Research'] }] },
  { slug: 'equipment', title: 'Equipment partnerships', description: 'Partnerships with makers and suppliers of Karate and sports equipment.', lead: 'Makers and suppliers of Karate and sports equipment.', blocks: [{ heading: 'Areas', points: ['Equipment for programmes and events', 'Quality and safety standards', 'Supply for academies'] }] },
  { slug: 'technology', title: 'Technology partnerships', description: 'Partnerships with technology companies on platforms, analysis and digital services for Karate.', lead: 'Technology for programmes, events and administration.', blocks: [{ heading: 'Areas', points: ['Registration and administration platforms', 'Performance analysis', 'Digital learning', 'Event technology'] }] },
  { slug: 'educational', title: 'Educational partnerships', description: 'Partnerships with schools, colleges, universities and education organisations.', lead: 'Education organisations working with us on programmes and research.', blocks: [{ heading: 'Areas', points: ['School and campus programmes', 'Teacher development', 'Research collaboration'] }] },
  { slug: 'sports-development', title: 'Sports development partnerships', description: 'Partnerships with organisations developing sport and athletes in India.', lead: 'Organisations developing sport and athletes.', blocks: [{ heading: 'Areas', points: ['Athlete development', 'Coach development', 'Competition structures', 'Facilities'] }] },
  { slug: 'healthcare', title: 'Healthcare partnerships', description: 'Partnerships with healthcare organisations on athlete welfare, medical cover and sports medicine.', lead: 'Healthcare organisations supporting athlete welfare.', blocks: [{ heading: 'Areas', points: ['Medical cover at events', 'Sports medicine and physiotherapy', 'Health education'] }] },
  { slug: 'hospitality', title: 'Hospitality partnerships', description: 'Partnerships with hotels and hospitality companies hosting athletes, delegations and events.', lead: 'Hotels and hospitality companies hosting athletes and events.', blocks: [{ heading: 'Areas', points: ['Accommodation for delegations', 'Event hospitality', 'Catering'] }] },
  { slug: 'media', title: 'Media partnerships', description: 'Partnerships with media organisations covering Karate, events and athletes.', lead: 'Media organisations covering Karate and its events.', blocks: [{ heading: 'Areas', points: ['Event coverage', 'Broadcast and streaming', 'Editorial content'] }] },
  { slug: 'government', title: 'Government and public-sector collaboration', description: 'Collaboration with government and public-sector bodies on sport, education and community programmes.', lead: 'Collaboration with public bodies on sport, education and community programmes.', blocks: [{ heading: 'Areas', points: ['School and youth programmes', 'Community sport', 'Women\'s safety education', 'Events'] }], note: 'Karate India Network does not claim government recognition or statutory authority; collaborations are described only once agreed.' },
  { slug: 'community', title: 'Community development partnerships', description: 'Partnerships with community organisations and NGOs bringing Karate to more people.', lead: 'Community organisations and NGOs bringing Karate to more people.', blocks: [{ heading: 'Areas', points: ['Community programmes', 'Inclusive participation', 'Local instructor development'] }] },
  { slug: 'international', title: 'International collaboration', description: 'Collaboration with organisations outside India on exchange, education and events.', lead: 'Collaboration with organisations outside India.', blocks: [{ heading: 'Areas', points: ['Exchange and camps', 'Coach and official education', 'Events'] }] },
];

// ── The institution (/we) ───────────────────────────────────────────────────
export const KIN_VALUES = [
  { t: 'Respect', d: 'For the teacher, the training partner, the opponent and the art.' },
  { t: 'Discipline', d: 'The habit of doing the right thing consistently, in training and outside it.' },
  { t: 'Practice', d: 'Progress comes from regular, correct practice over years.' },
  { t: 'Development', d: 'Every practitioner, instructor and institution can keep improving.' },
  { t: 'Responsibility', d: 'For safety, for those we teach, and for the standards we keep.' },
  { t: 'Community', d: 'Karate is learned and passed on among people.' },
  { t: 'Continuity', d: 'What is learned well is handed on to the next generation.' },
];

export const KIN_WORK = [
  { t: 'Training', d: 'Programmes for individuals, from foundation to advanced practice.', href: '/course/individual' },
  { t: 'Professional development', d: 'For instructors, coaches and officials.', href: '/course/professional' },
  { t: 'Educational programmes', d: 'With schools, colleges and universities.', href: '/education' },
  { t: 'Corporate development', d: 'Programmes for organisations and their people.', href: '/corporate' },
  { t: 'Institutional development', d: 'For academies, communities and regions.', href: '/launch-and-growth' },
  { t: 'Affiliation', d: 'A structured place in the network.', href: '/affiliation' },
  { t: 'Competition', d: 'Events and athlete development.', href: '/events' },
  { t: 'Research', d: 'Knowledge and educational resources.', href: '/knowledge' },
  { t: 'Community development', d: 'Karate for more people, in more places.', href: '/partnerships/community' },
];

// ── Knowledge (/knowledge) ──────────────────────────────────────────────────
export const KIN_KNOWLEDGE_TOPICS = [
  'Karate fundamentals', 'Traditional Karate', 'Kata', 'Kumite', 'Coaching methodologies', 'Competition rules',
  'Technical terminology', 'Sports science', 'Athlete development', 'Strength and conditioning', 'Sports psychology',
  'Instructor development', 'Academy administration', 'Sports management', 'Institutional development',
  'Research publications', 'Educational resources',
];
