// The NKL personnel framework: departments, roles, qualification and
// appointment rules, and compensation bands — generated, not hand-listed.
//
// The brief (23 November 2026) asked for the whole event workforce — "athletes,
// coaches, team managers, referees, judges, technical officials, arbitrators,
// medical personnel, event management, technical operations, administration,
// logistics, media, security, volunteers, delegates, leadership, committees" —
// with qualifications, compensation and budget, and said: "Do not waste context
// or development effort manually enumerating hundreds of job titles; create a
// comprehensive extensible system". So roles are built from a compact table of
// templates; headcounts follow from the number of tatamis and competition
// days; and any role can be added, changed or removed at /admin/nkl-personnel.
//
// EVERY AMOUNT HERE IS PROPOSED. The brief: "Where an amount, rule or
// qualification requires formal approval or verification, clearly flag it for
// approval instead of falsely presenting it as officially approved." Nothing
// in this file is shown publicly, and a qualification listed here is a
// requirement to be verified, never a claim that anyone holds it.

export type Band = {
  key: string;
  label: string;
  dailyRupees: number;
  perDiemRupees: number;
  localRupees: number;
  roomRupees: number;
  travel: 'none' | 'train' | 'air';
  travelText: string;
  room: string;
};

export const COMPENSATION_BANDS: Band[] = [
  { key: 'V', label: 'Volunteer', dailyRupees: 0, perDiemRupees: 0, localRupees: 300, roomRupees: 1200, travel: 'none', travelText: 'Local volunteers; meals provided on duty', room: 'Dormitory, only for volunteers the organising committee brings from outside' },
  { key: 'S1', label: 'Support staff', dailyRupees: 1000, perDiemRupees: 600, localRupees: 300, roomRupees: 2000, travel: 'train', travelText: 'Train, third AC', room: 'Twin sharing' },
  { key: 'S2', label: 'Technical and operations staff', dailyRupees: 1500, perDiemRupees: 600, localRupees: 300, roomRupees: 2000, travel: 'train', travelText: 'Train, third AC', room: 'Twin sharing' },
  { key: 'O1', label: 'Licensed officials', dailyRupees: 2500, perDiemRupees: 800, localRupees: 400, roomRupees: 2500, travel: 'train', travelText: 'Train, second or third AC; economy air beyond 1,000 km', room: 'Twin sharing' },
  { key: 'O2', label: 'Senior officials', dailyRupees: 3500, perDiemRupees: 800, localRupees: 400, roomRupees: 2500, travel: 'air', travelText: 'Train, second AC, or economy air beyond 1,000 km', room: 'Twin sharing' },
  { key: 'M1', label: 'Medical professionals', dailyRupees: 5000, perDiemRupees: 1000, localRupees: 500, roomRupees: 4000, travel: 'air', travelText: 'Economy air', room: 'Single' },
  { key: 'C1', label: 'Chiefs and commission heads', dailyRupees: 6000, perDiemRupees: 1000, localRupees: 500, roomRupees: 4000, travel: 'air', travelText: 'Economy air', room: 'Single' },
  { key: 'L1', label: 'Event leadership', dailyRupees: 10000, perDiemRupees: 1200, localRupees: 600, roomRupees: 5000, travel: 'air', travelText: 'Economy air', room: 'Single' },
];

/** Planning figures for a round trip, used only to project the budget. */
export const TRAVEL_ROUND_TRIP_RUPEES: Record<Band['travel'], number> = { none: 0, train: 3500, air: 12000 };

export const DEPARTMENTS: Record<string, string> = {
  leadership: 'Leadership and governance',
  committees: 'Committees and juries',
  competition: 'Competition management',
  refereeing: 'Refereeing and judging',
  technical: 'Technical operations',
  medical: 'Medical and safety',
  athletes: 'Athlete services',
  delegations: 'Delegations and hospitality',
  logistics: 'Logistics and venue',
  media: 'Media and communications',
  security: 'Security',
  administration: 'Administration and finance',
  volunteers: 'Volunteers',
};

/** Headcount: a fixed number, or per tatami. */
type Count = number | { perTatami: number; plus?: number };

interface Template {
  key: string; department: string; title: string; band: string; count: Count; outstation: number;
  qualification: string; documents: string; appointment: string; responsibilities: string; reportsTo: string;
  /** Officiating roles also earn this per bout or session, where the federation decides to pay one. */
  perAssignmentRupees?: number;
}

const IDV = 'Government photo identity and the MMAKF member ID.';
const LICENCE = 'Licence or certificate, verified by the federation against the issuing body before appointment; an unverified licence is not accepted.';

const T: Template[] = [
  // Leadership and governance
  { key: 'event-director', department: 'leadership', title: 'Event Director', band: 'L1', count: 1, outstation: 1, qualification: 'Senior federation office-holder with experience of directing national championships.', documents: IDV, appointment: 'Appointed by the President and the Executive Committee.', responsibilities: 'Overall delivery of the edition, its budget and its decisions.', reportsTo: 'President' },
  { key: 'technical-delegate', department: 'leadership', title: 'Technical Delegate', band: 'L1', count: 1, outstation: 1, qualification: 'Experienced competition official with knowledge of the WKF Competition Rules in force.', documents: `${IDV} ${LICENCE}`, appointment: 'Appointed by the Executive Committee.', responsibilities: 'Ensures the rules are applied; signs off categories, draws and results.', reportsTo: 'Event Director' },
  { key: 'competition-director', department: 'leadership', title: 'Competition Director', band: 'C1', count: 1, outstation: 1, qualification: 'Experience running the field of play at national level.', documents: IDV, appointment: 'Appointed by the Event Director.', responsibilities: 'Schedule, tatamis, call room and field-of-play operations.', reportsTo: 'Event Director' },
  // Committees and juries
  { key: 'appeals-jury', department: 'committees', title: 'Appeals jury member', band: 'C1', count: 3, outstation: 1, qualification: 'Senior referee or official with no conflict of interest in the appeal heard.', documents: `${IDV} ${LICENCE}`, appointment: 'Named by the Executive Committee before the edition.', responsibilities: 'Hears protests and appeals; decisions recorded with reasons.', reportsTo: 'Technical Delegate' },
  { key: 'awards-jury', department: 'committees', title: 'Awards jury member', band: 'O2', count: 2, outstation: 1, qualification: 'Federation member of standing, without a competitor in contention for the award decided.', documents: IDV, appointment: 'Named by the federation.', responsibilities: 'Selects the jury awards (MVP, Best Coach …) and records its reasons.', reportsTo: 'Event Director' },
  { key: 'organising-committee', department: 'committees', title: 'Organising committee member', band: 'S2', count: 6, outstation: 0.3, qualification: 'Named by the host state association and the federation.', documents: IDV, appointment: 'Appointed by the Event Director with the host association.', responsibilities: 'Venue, hospitality and local arrangements.', reportsTo: 'Event Director' },
  // Competition management
  { key: 'tatami-manager', department: 'competition', title: 'Tatami manager', band: 'O2', count: { perTatami: 1 }, outstation: 1, qualification: 'Licensed referee with tatami-management experience at national level.', documents: `${IDV} ${LICENCE}`, appointment: 'Appointed by the Referee Commission.', responsibilities: 'Runs one tatami: panels, rotation, conduct of bouts.', reportsTo: 'Chief Referee', perAssignmentRupees: 0 },
  { key: 'call-room', department: 'competition', title: 'Call-room official', band: 'S2', count: { perTatami: 1 }, outstation: 0.5, qualification: 'Trained in the call-room procedure and equipment checks.', documents: IDV, appointment: 'Appointed by the Competition Director.', responsibilities: 'Calls athletes, checks protective equipment and identity.', reportsTo: 'Competition Director' },
  { key: 'weigh-in', department: 'competition', title: 'Weigh-in official', band: 'S2', count: 4, outstation: 0.5, qualification: 'Trained in the weigh-in procedure; works in pairs, with a woman official for women athletes.', documents: IDV, appointment: 'Appointed by the Competition Director.', responsibilities: 'Official weigh-in and its record.', reportsTo: 'Competition Director' },
  // Refereeing and judging
  { key: 'chief-referee', department: 'refereeing', title: 'Chief Referee', band: 'C1', count: 1, outstation: 1, qualification: 'Senior licensed referee; chairs the Referee Commission for the edition.', documents: `${IDV} ${LICENCE}`, appointment: 'Appointed by the Executive Committee.', responsibilities: 'Appoints and rotates panels, evaluates officials, reports on refereeing.', reportsTo: 'Technical Delegate' },
  { key: 'referee', department: 'refereeing', title: 'Referee (kumite)', band: 'O2', count: { perTatami: 3 }, outstation: 1, qualification: 'Kumite referee licence in force, verified; experience at state or national level.', documents: `${IDV} ${LICENCE}`, appointment: 'Appointed by the Referee Commission from verified applicants; no official referees an athlete from their own academy or state.', responsibilities: 'Conducts kumite bouts under the WKF Competition Rules.', reportsTo: 'Tatami manager', perAssignmentRupees: 0 },
  { key: 'judge', department: 'refereeing', title: 'Judge (kumite and kata)', band: 'O1', count: { perTatami: 5 }, outstation: 1, qualification: 'Judge licence in force, verified.', documents: `${IDV} ${LICENCE}`, appointment: 'Appointed by the Referee Commission; conflicts of interest declared and recorded.', responsibilities: 'Scores kumite and kata.', reportsTo: 'Tatami manager', perAssignmentRupees: 0 },
  { key: 'match-supervisor', department: 'refereeing', title: 'Match supervisor (Kansa)', band: 'O2', count: { perTatami: 1 }, outstation: 1, qualification: 'Senior referee licence in force, verified.', documents: `${IDV} ${LICENCE}`, appointment: 'Appointed by the Referee Commission.', responsibilities: 'Supervises the correct conduct of bouts.', reportsTo: 'Tatami manager' },
  { key: 'video-review', department: 'refereeing', title: 'Video review supervisor', band: 'O1', count: { perTatami: 1 }, outstation: 1, qualification: 'Licensed referee trained in video review.', documents: `${IDV} ${LICENCE}`, appointment: 'Appointed by the Referee Commission.', responsibilities: 'Reviews video requests.', reportsTo: 'Tatami manager' },
  // Technical operations
  { key: 'scorekeeper', department: 'technical', title: 'Scorekeeper', band: 'S2', count: { perTatami: 2 }, outstation: 0.5, qualification: 'Trained on the federation’s scoring system (Tatami OS).', documents: IDV, appointment: 'Appointed by the Competition Director after a practical check.', responsibilities: 'Operates the scoreboard.', reportsTo: 'Tatami manager' },
  { key: 'timekeeper', department: 'technical', title: 'Timekeeper', band: 'S2', count: { perTatami: 1 }, outstation: 0.5, qualification: 'Trained in timekeeping under the WKF rules.', documents: IDV, appointment: 'Appointed by the Competition Director.', responsibilities: 'Bout time and its signals.', reportsTo: 'Tatami manager' },
  { key: 'results-officer', department: 'technical', title: 'Results and data officer', band: 'S2', count: 2, outstation: 0.5, qualification: 'Trained on the federation’s competition system.', documents: IDV, appointment: 'Appointed by the Competition Director.', responsibilities: 'Draws, results entry and publication checks.', reportsTo: 'Technical Delegate' },
  { key: 'it-support', department: 'technical', title: 'IT and AV support', band: 'S2', count: 2, outstation: 0, qualification: 'Experience with networks, displays and streaming.', documents: IDV, appointment: 'Engaged by the organising committee.', responsibilities: 'Scoreboards, network, displays and streaming.', reportsTo: 'Competition Director' },
  { key: 'announcer', department: 'technical', title: 'Announcer', band: 'S1', count: { perTatami: 1 }, outstation: 0, qualification: 'Clear speaker, trained in competition announcing.', documents: IDV, appointment: 'Engaged by the organising committee.', responsibilities: 'Calls bouts and ceremonies.', reportsTo: 'Competition Director' },
  // Medical and safety
  { key: 'chief-medical-officer', department: 'medical', title: 'Chief Medical Officer', band: 'C1', count: 1, outstation: 0.5, qualification: 'Registered medical practitioner (MBBS or higher), sports or emergency medicine preferred.', documents: `${IDV} Medical Council registration, verified.`, appointment: 'Appointed by the Event Director.', responsibilities: 'Medical cover, injury decisions under the rules, medical records.', reportsTo: 'Event Director' },
  { key: 'doctor', department: 'medical', title: 'Tatami doctor', band: 'M1', count: { perTatami: 1 }, outstation: 0.5, qualification: 'Registered medical practitioner.', documents: `${IDV} Medical Council registration, verified.`, appointment: 'Appointed by the Chief Medical Officer.', responsibilities: 'First assessment of injuries at the tatami.', reportsTo: 'Chief Medical Officer' },
  { key: 'physiotherapist', department: 'medical', title: 'Physiotherapist', band: 'O1', count: 2, outstation: 0.5, qualification: 'Registered physiotherapist (BPT or higher).', documents: `${IDV} Registration certificate, verified.`, appointment: 'Appointed by the Chief Medical Officer.', responsibilities: 'Treatment and recovery support.', reportsTo: 'Chief Medical Officer' },
  { key: 'paramedic', department: 'medical', title: 'Paramedic / first-aider', band: 'S2', count: { perTatami: 1, plus: 1 }, outstation: 0, qualification: 'Current first-aid or paramedic certificate.', documents: `${IDV} Certificate, verified.`, appointment: 'Engaged with the ambulance provider.', responsibilities: 'First aid and transfer to hospital.', reportsTo: 'Chief Medical Officer' },
  { key: 'safeguarding', department: 'medical', title: 'Safeguarding officer', band: 'O1', count: 1, outstation: 0.5, qualification: 'Trained in child protection and safeguarding.', documents: `${IDV} Training certificate and police verification.`, appointment: 'Appointed by the Event Director.', responsibilities: 'Welfare of minors; receives concerns confidentially.', reportsTo: 'Event Director' },
  // Athlete services
  { key: 'accreditation', department: 'athletes', title: 'Accreditation officer', band: 'S1', count: 3, outstation: 0, qualification: 'Trained on the accreditation system.', documents: IDV, appointment: 'Appointed by the Competition Director.', responsibilities: 'Checks identity and issues accreditation.', reportsTo: 'Competition Director' },
  { key: 'athlete-liaison', department: 'athletes', title: 'Athlete liaison officer', band: 'S1', count: 2, outstation: 0, qualification: 'Experience as an athlete or coach.', documents: IDV, appointment: 'Appointed by the Competition Director.', responsibilities: 'Information and help for athletes and coaches.', reportsTo: 'Competition Director' },
  { key: 'ceremonies', department: 'athletes', title: 'Ceremonies and protocol officer', band: 'S1', count: 2, outstation: 0, qualification: 'Experience of sports ceremonies and protocol.', documents: IDV, appointment: 'Appointed by the Event Director.', responsibilities: 'Medal and award ceremonies, guests and protocol.', reportsTo: 'Event Director' },
  // Delegations and hospitality
  { key: 'delegation-liaison', department: 'delegations', title: 'Delegation liaison officer', band: 'S1', count: 4, outstation: 0, qualification: 'Good communication; local knowledge.', documents: IDV, appointment: 'Appointed by the organising committee.', responsibilities: 'Single contact for a group of delegations.', reportsTo: 'Organising committee' },
  { key: 'hospitality', department: 'delegations', title: 'Hospitality and accommodation coordinator', band: 'S1', count: 2, outstation: 0, qualification: 'Experience in event hospitality.', documents: IDV, appointment: 'Appointed by the organising committee.', responsibilities: 'Hotels, meals and arrivals.', reportsTo: 'Organising committee' },
  // Logistics and venue
  { key: 'venue-manager', department: 'logistics', title: 'Venue manager', band: 'C1', count: 1, outstation: 0, qualification: 'Experience managing a sports venue.', documents: IDV, appointment: 'Appointed by the organising committee.', responsibilities: 'Venue, tatami set-up, power and facilities.', reportsTo: 'Event Director' },
  { key: 'transport', department: 'logistics', title: 'Transport coordinator', band: 'S1', count: 2, outstation: 0, qualification: 'Experience in group transport.', documents: IDV, appointment: 'Appointed by the organising committee.', responsibilities: 'Airport, station and venue transfers.', reportsTo: 'Venue manager' },
  { key: 'equipment', department: 'logistics', title: 'Equipment and tatami crew', band: 'S1', count: 6, outstation: 0, qualification: 'Briefed on tatami assembly and equipment.', documents: IDV, appointment: 'Engaged by the organising committee.', responsibilities: 'Tatami, equipment and field-of-play set-up.', reportsTo: 'Venue manager' },
  // Media and communications
  { key: 'media-manager', department: 'media', title: 'Media manager', band: 'O2', count: 1, outstation: 0.5, qualification: 'Experience in sports media relations.', documents: IDV, appointment: 'Appointed by the federation.', responsibilities: 'Media accreditation, releases and interviews.', reportsTo: 'Event Director' },
  { key: 'photographer', department: 'media', title: 'Official photographer / videographer', band: 'O1', count: 2, outstation: 0.5, qualification: 'Portfolio of sports coverage.', documents: IDV, appointment: 'Engaged by the federation; images owned by the federation.', responsibilities: 'Official photographs and video.', reportsTo: 'Media manager' },
  { key: 'social-media', department: 'media', title: 'Digital and social media officer', band: 'S2', count: 1, outstation: 0, qualification: 'Experience with sports social media.', documents: IDV, appointment: 'Appointed by the media manager.', responsibilities: 'Live updates and results posts.', reportsTo: 'Media manager' },
  // Security
  { key: 'security-lead', department: 'security', title: 'Security lead', band: 'O1', count: 1, outstation: 0, qualification: 'Licensed security provider supervisor.', documents: `${IDV} Agency licence.`, appointment: 'Engaged with the security agency.', responsibilities: 'Access control and safety plan.', reportsTo: 'Venue manager' },
  { key: 'security', department: 'security', title: 'Security staff', band: 'S1', count: 8, outstation: 0, qualification: 'Provided by a licensed security agency.', documents: `${IDV} Agency deployment letter.`, appointment: 'Engaged with the security agency.', responsibilities: 'Access points and crowd safety.', reportsTo: 'Security lead' },
  // Administration and finance
  { key: 'finance-officer', department: 'administration', title: 'Finance officer', band: 'O2', count: 1, outstation: 0.5, qualification: 'Accounts experience; works under the Treasurer.', documents: IDV, appointment: 'Appointed by the Treasurer.', responsibilities: 'Payments, payouts, claims and reconciliation.', reportsTo: 'Event Director' },
  { key: 'secretariat', department: 'administration', title: 'Secretariat officer', band: 'S1', count: 2, outstation: 0.5, qualification: 'Office administration experience.', documents: IDV, appointment: 'Appointed by the General Secretary.', responsibilities: 'Correspondence, records and certificates.', reportsTo: 'Event Director' },
  // Volunteers
  { key: 'volunteer', department: 'volunteers', title: 'Volunteer', band: 'V', count: { perTatami: 6, plus: 6 }, outstation: 0, qualification: 'Over 16 (with a guardian’s consent under 18); briefed before duty.', documents: IDV, appointment: 'Accepted by the organising committee after a briefing.', responsibilities: 'Assigned duties: runners, ushers, information desks.', reportsTo: 'Volunteer coordinator' },
  { key: 'volunteer-coordinator', department: 'volunteers', title: 'Volunteer coordinator', band: 'S1', count: 1, outstation: 0, qualification: 'Experience coordinating volunteers.', documents: IDV, appointment: 'Appointed by the organising committee.', responsibilities: 'Rosters, briefings and recognition of volunteers.', reportsTo: 'Organising committee' },
];

export const STANDARD_RULES = {
  validity: 'For the edition only; licences and registrations must be in force on every competition day.',
  suspension: 'Removed from duty for misconduct, a conflict of interest not declared, a lapsed or withdrawn licence, or a safeguarding concern; the decision and reason are recorded.',
  verification: 'Documents checked by the federation office before appointment; nothing is presented as verified until it has been.',
};

export interface PersonnelParams { tatamis: number; days: number }

export interface GeneratedRole {
  key: string; department: string; title: string; band: string; headcount: number; days: number; outstationShare: number;
  perAssignmentRupees: number; qualification: string; documents: string; appointment: string; responsibilities: string; reportsTo: string;
  validity: string; suspension: string; verification: string;
}

export function generateRoles(params: PersonnelParams): GeneratedRole[] {
  return T.map((t) => ({
    key: t.key, department: t.department, title: t.title, band: t.band,
    headcount: typeof t.count === 'number' ? t.count : t.count.perTatami * params.tatamis + (t.count.plus ?? 0),
    days: params.days, outstationShare: t.outstation, perAssignmentRupees: t.perAssignmentRupees ?? 0,
    qualification: t.qualification, documents: t.documents, appointment: t.appointment, responsibilities: t.responsibilities, reportsTo: t.reportsTo,
    validity: STANDARD_RULES.validity, suspension: STANDARD_RULES.suspension, verification: STANDARD_RULES.verification,
  }));
}

/** Planning unit costs for medals, trophies and certificates (proposed). */
export const MATERIAL_COSTS = { medalRupees: 450, trophyRupees: 4000, certificateRupees: 40, accreditationRupees: 60 };
export const CONTINGENCY_PERCENT = 10;

/** event_officials roles (src/db/officials.ts appointOfficial) and the plan role they are paid as. */
export const APPOINTMENT_ROLE: Record<string, string> = {
  referee: 'referee', judge: 'judge', tatami_manager: 'tatami-manager', td: 'technical-delegate', technical_delegate: 'technical-delegate', medical: 'doctor',
};
