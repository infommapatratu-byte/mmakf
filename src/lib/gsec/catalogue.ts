// KIN Global Security's catalogue: its areas of work, the ten statuses a
// service can have and the moves between them, and every service it is
// planning (owner's directive, 24 December 2026; records kept privately,
// docs/security D-005, D-007, D-010, D-015, COMPLIANCE.md, FEATURE_MATRIX.md).
//
// WHAT THIS IS. The definitions only: what each service would be, what it
// would need before it could be offered lawfully, and what it would never do.
// Where a service stands in each place is not here but in
// gsec_service_availability (src/db/gsec-public.ts); every service starts at
// Research.
//
// WHAT IT MUST NEVER BE. An offer. Everything is written as what would be,
// because nothing is offered: no price, no promise of a result, no claim of a
// licence, a certification, an office, a team, a partner or a customer. Each
// service's words are public only while a director's approval covers their
// SHA-256 (src/lib/gsec/copy.ts): editing a service here takes its page out of
// public view until it is approved again. These drafts are readable in the
// public repository before approval, as the shop guides are (D-015).

export const GSEC_STATUSES = [
  'research', 'planned', 'under_development', 'partner_onboarding', 'awaiting_authorisation',
  'available', 'temporarily_unavailable', 'expired', 'suspended', 'discontinued',
] as const;
export type GsecStatus = (typeof GSEC_STATUSES)[number];

/**
 * What each status means, in the words the public reads. Every one but
 * Available says the service is not offered, and none says more than is
 * recorded: an application, for instance, is shown as made only when its
 * authority and reference are recorded (setServiceStatus).
 */
export const STATUS_INFO: Record<GsecStatus, { label: string; meaning: string; brief: string }> = {
  research: { label: 'Research', meaning: 'Under consideration. Not offered, and it may never be.', brief: 'Not offered' },
  planned: { label: 'Planned', meaning: 'A decision to work towards offering it is recorded. Not offered.', brief: 'Not offered' },
  under_development: { label: 'Under development', meaning: 'Work to make it possible has started. Not offered.', brief: 'Not offered' },
  partner_onboarding: { label: 'Partner onboarding', meaning: 'It needs a delivery partner; none is contracted. Not offered.', brief: 'Not offered; no partner is contracted' },
  awaiting_authorisation: { label: 'Awaiting authorisation', meaning: 'An application for the licence or approval it needs has been made and not yet decided. Not offered.', brief: 'Not offered' },
  available: { label: 'Available', meaning: 'Offered where shown, with the licences, insurance and people it needs recorded.', brief: 'Offered where shown' },
  temporarily_unavailable: { label: 'Temporarily unavailable', meaning: 'Paused. Not offered at present.', brief: 'Not offered' },
  expired: { label: 'Expired', meaning: 'A licence, insurance or contract it needs has ended. Not offered.', brief: 'Not offered' },
  suspended: { label: 'Suspended', meaning: 'Stopped while it is reviewed. Not offered.', brief: 'Not offered' },
  // True whether or not the service was ever offered: it is reached from every status before an offer too.
  discontinued: { label: 'Discontinued', meaning: 'Work towards it has stopped. Not offered.', brief: 'Not offered' },
};

/**
 * Where a status may move to. Paused, expired and suspended describe a service
 * that was offered, so they are reached only from Available; and Available
 * itself is refused until the compliance records exist (availabilityGate,
 * src/db/gsec-public.ts, and the guard in drizzle/0158).
 */
export const STATUS_FLOW: Record<GsecStatus, readonly GsecStatus[]> = {
  research: ['planned', 'under_development', 'partner_onboarding', 'awaiting_authorisation', 'discontinued'],
  planned: ['research', 'under_development', 'partner_onboarding', 'awaiting_authorisation', 'discontinued'],
  under_development: ['research', 'planned', 'partner_onboarding', 'awaiting_authorisation', 'discontinued'],
  partner_onboarding: ['research', 'planned', 'under_development', 'awaiting_authorisation', 'discontinued'],
  awaiting_authorisation: ['research', 'planned', 'under_development', 'partner_onboarding', 'available', 'discontinued'],
  available: ['temporarily_unavailable', 'expired', 'suspended', 'discontinued'],
  temporarily_unavailable: ['available', 'expired', 'suspended', 'discontinued'],
  expired: ['awaiting_authorisation', 'discontinued'],
  suspended: ['available', 'research', 'discontinued'],
  discontinued: ['research'],
};

/** A service that needs a licence stays at these until the compliance module records its licences (COMPLIANCE.md). */
export const REGULATED_STATUSES: readonly GsecStatus[] = ['research', 'awaiting_authorisation', 'discontinued'];

/**
 * Statuses at which a service page may be indexed by search engines (D-015):
 * from Planned, never at Research. Judged by its status in India, which is the
 * status the page states (src/lib/gsec/views.ts indexableService).
 */
export const INDEXABLE_STATUSES: readonly GsecStatus[] = ['planned', 'under_development', 'partner_onboarding', 'awaiting_authorisation', 'available', 'temporarily_unavailable'];

export type GsecDivisionCode = 'PRO' | 'INT' | 'INV' | 'VER' | 'CDD' | 'CYB' | 'AER' | 'MAR' | 'CRI' | 'ACA' | 'RND';
export interface GsecDivision { code: GsecDivisionCode; slug: string; name: string; summary: string }

export const GSEC_DIVISIONS: GsecDivision[] = [
  { code: 'PRO', slug: 'protection', name: 'Physical and executive protection', summary: 'Protection of people, homes, events and workplaces, which would need a licence in each state.' },
  { code: 'INT', slug: 'intelligence', name: 'KIN Global Intelligence', summary: 'Open-source research and analysis of risk. No intelligence powers, no access to any government agency’s information, and no surveillance of anyone.' },
  { code: 'INV', slug: 'investigations', name: 'Investigations', summary: 'Lawful fact-finding from records and documents, with consent where it concerns a person.' },
  { code: 'VER', slug: 'verification', name: 'Employment and workforce verification', summary: 'Background checks, only with the consent of the person checked.' },
  { code: 'CDD', slug: 'due-diligence', name: 'Corporate due diligence', summary: 'Checks on companies, their owners and their directors from public registers.' },
  { code: 'CYB', slug: 'cybersecurity', name: 'Cybersecurity', summary: 'Assessments and examinations of systems an organisation owns or is authorised to have tested.' },
  { code: 'AER', slug: 'aviation-and-space', name: 'Aviation and space', summary: 'Security advice for aviation and satellite services.' },
  { code: 'MAR', slug: 'maritime', name: 'Maritime, underwater and deep ocean', summary: 'Security advice and assessments at sea and under it.' },
  { code: 'CRI', slug: 'critical-infrastructure', name: 'Underground and critical infrastructure', summary: 'Resilience assessments for essential services, with their operators.' },
  { code: 'ACA', slug: 'academy', name: 'Security Academy', summary: 'Courses in security awareness.' },
  { code: 'RND', slug: 'research', name: 'Security technology and research', summary: 'Research on security technology and practice.' },
];

export const GSEC_AUDIENCES = ['individuals', 'families', 'business', 'enterprise', 'government'] as const;
export type GsecAudience = (typeof GSEC_AUDIENCES)[number];

export interface GsecService {
  code: string;
  division: GsecDivisionCode;
  slug: string;
  name: string;
  /** What it would be, in one or two plain sentences. Nothing here is offered. */
  wouldBe: string;
  audiences: GsecAudience[];
  /** Enquiries about other people (D-010): never on an audience page, never indexed, and it takes nothing until its safeguards exist. */
  sensitive: boolean;
  /** Needs a licence from a regulator before it could be offered. */
  regulated: boolean;
  /** Has a public page. A service defined but not public is kept here for its definition only. */
  public: boolean;
  /** How it would be delivered. */
  delivery: string;
  /** What would have to exist, and be recorded, before it could be offered. */
  needs: string[];
  /** What it would never do, or could never promise. */
  limits: string[];
}

// Phrases shared by several services. Each is a sentence on every page that uses it.
const PSARA = 'A private security agency licence from the Controlling Authority of each state where it would be provided (Private Security Agencies (Regulation) Act, 2005)';
const OFFICERS = 'Trained protection officers whose backgrounds are verified';
const GUARDS = 'Trained guards and supervisors whose backgrounds are verified';
const INSURANCE = 'Insurance for the work';
const NO_GUARANTEE = 'No protection can promise that no harm will come: it would lower the risk and plan the response.';
const PRO_NEVER = 'No armed protection would be offered or arranged. Protection would never include evicting, recovering money or property from, confronting, following or watching another person.';
const CONSENT = 'The written consent of the person being checked, given after they are told what is checked and why (Digital Personal Data Protection Act, 2023)';
const LEGAL_REVIEW = 'A legal review of the service';
const SAFEGUARDS = 'Safeguards that check the purpose, the authority and the consent behind every request, and refuse one made to harm or control someone';
const NO_DATABASES = 'No access to police, telecom, bank or other government databases would be claimed or used.';
const NO_SURVEILLANCE = 'No following, watching or tracking of anyone, no interception of communications, and no call records.';
const VER_POLICE = 'No access to police or other government databases. Police verification or a police clearance certificate would be obtained from the police by the person or the employer.';
const VER_SOURCES = 'Every report would say where each finding came from.';
const VER_CORRECT = 'The person checked would be told what will be checked, would see the findings, and could correct them before anyone relies on them.';
const VER_AADHAAR = 'No Aadhaar number would be asked for, copied or kept.';
const CDD_SOURCES = 'From public registers, court records, regulators’ orders and sanctions lists. Anything else about a person only with that person’s consent.';
const CDD_HONEST = 'Never posing as someone else, and never seeking confidential information from a company’s staff, former staff or advisers.';
const ANALYSTS = 'Qualified analysts';
const DATA_LICENCES = 'Licences for any paid registry, sanctions or data sources used';
const OPEN_SOURCES = 'From lawful, open sources only.';
const NOT_CERT_IN = 'KIN Global Security is not empanelled by CERT-In and holds no certification.';
const SIGNED_SCOPE = 'Only systems the client owns or is authorised to have tested, under a signed scope.';
const PROTECTED_SYSTEMS = 'Never a system declared a protected system under section 70 of the Information Technology Act, 2000 without the authorisation that declaration requires.';
const AUTHORISED_ONLY = 'Only with the owner’s or operator’s written authorisation and every permit the authorities require.';
const ADVICE_ONLY = 'Advice only.';

export const GSEC_SERVICES: GsecService[] = [
  // ── PRO: every one needs a state licence (PSARA) before it could be offered ──
  { code: 'PRO-PERSONAL', division: 'PRO', slug: 'personal-protection', name: 'Personal protection',
    wouldBe: 'Protection officers would accompany a person, planned from a written assessment of the risks that person faces.',
    audiences: ['individuals', 'families'], sensitive: false, regulated: true, public: true, delivery: 'Licensed protection officers, in person.',
    needs: [PSARA, OFFICERS, INSURANCE], limits: [NO_GUARANTEE, PRO_NEVER] },
  { code: 'PRO-EXEC', division: 'PRO', slug: 'executive-protection', name: 'Executive protection',
    wouldBe: 'Protection officers would accompany executives at work and while travelling, planned with the company’s own security and travel teams.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: true, public: true, delivery: 'Licensed protection officers, in person.',
    needs: [PSARA, OFFICERS, INSURANCE], limits: [NO_GUARANTEE, PRO_NEVER] },
  { code: 'PRO-TEAM', division: 'PRO', slug: 'specialist-protection-team', name: 'Specialist protection team',
    wouldBe: 'A team of protection officers would protect a person or a family facing a higher risk, as assessed in writing.',
    audiences: ['individuals', 'families', 'enterprise'], sensitive: false, regulated: true, public: true, delivery: 'A team of licensed protection officers, in person.',
    needs: [PSARA, OFFICERS, 'A team leader with protection experience', INSURANCE], limits: [NO_GUARANTEE, PRO_NEVER] },
  { code: 'PRO-FAMILY', division: 'PRO', slug: 'family-protection', name: 'Family protection',
    wouldBe: 'Protection arrangements for a household would cover its routines and travel, and checks, with their consent, on the people who work in the home.',
    audiences: ['families'], sensitive: false, regulated: true, public: true, delivery: 'Licensed protection officers, in person.',
    needs: [PSARA, OFFICERS, CONSENT, INSURANCE], limits: [NO_GUARANTEE, PRO_NEVER] },
  { code: 'PRO-RESIDENCE', division: 'PRO', slug: 'residential-security', name: 'Residential security',
    wouldBe: 'Guards would control access to a home, working from a written plan of the site.',
    audiences: ['individuals', 'families'], sensitive: false, regulated: true, public: true, delivery: 'Licensed security guards, on site.',
    needs: [PSARA, GUARDS, INSURANCE], limits: [NO_GUARANTEE, PRO_NEVER] },
  { code: 'PRO-INTL', division: 'PRO', slug: 'international-protection', name: 'International protection',
    wouldBe: 'Protection while travelling abroad, which would need a licensed partner in each country visited; none is contracted.',
    audiences: ['individuals', 'business', 'enterprise'], sensitive: false, regulated: true, public: true, delivery: 'A licensed partner in each country, coordinated from India.',
    needs: ['A partner licensed in each country visited, under a written agreement', OFFICERS, 'Insurance that covers work abroad'],
    limits: [NO_GUARANTEE, PRO_NEVER, 'A licence in India would not allow work in another country.'] },
  { code: 'PRO-WEDDING', division: 'PRO', slug: 'wedding-security', name: 'Wedding and private event security',
    wouldBe: 'Guards and officers would plan the security of weddings and other private events, and manage who comes in.',
    audiences: ['families', 'individuals'], sensitive: false, regulated: true, public: true, delivery: 'Licensed security guards and officers, on site.',
    needs: [PSARA, GUARDS, INSURANCE], limits: [NO_GUARANTEE, PRO_NEVER] },
  { code: 'PRO-EVENT', division: 'PRO', slug: 'event-security', name: 'Event security',
    wouldBe: 'Guards and officers would plan security and manage crowds at conferences, sports and public events, with the permissions the local authorities require.',
    audiences: ['business', 'enterprise', 'government'], sensitive: false, regulated: true, public: true, delivery: 'Licensed security guards and officers, on site.',
    needs: [PSARA, 'Trained guards and crowd managers whose backgrounds are verified', INSURANCE],
    limits: [NO_GUARANTEE, PRO_NEVER, 'The organiser would obtain the event’s own permissions from the police and the local authority.'] },
  { code: 'PRO-CORP', division: 'PRO', slug: 'corporate-security', name: 'Corporate security',
    wouldBe: 'Guards and supervisors would control access to offices and manage their security.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: true, public: true, delivery: 'Licensed security guards and supervisors, on site.',
    needs: [PSARA, GUARDS, INSURANCE], limits: [NO_GUARANTEE, PRO_NEVER] },
  { code: 'PRO-INDUSTRIAL', division: 'PRO', slug: 'industrial-security', name: 'Industrial security',
    wouldBe: 'Guards and supervisors would secure plants, warehouses and other sites.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: true, public: true, delivery: 'Licensed security guards and supervisors, on site.',
    needs: [PSARA, GUARDS, INSURANCE], limits: [NO_GUARANTEE, PRO_NEVER] },

  // ── INT ─────────────────────────────────────────────────────────────────
  { code: 'INT-STRATEGIC', division: 'INT', slug: 'strategic-risk-assessments', name: 'Strategic risk assessments',
    wouldBe: 'Analysts would write assessments of the political, security and operating risks in a country or a sector, each with its sources, its confidence and its limits.',
    audiences: ['business', 'enterprise', 'government'], sensitive: false, regulated: false, public: true, delivery: 'Written reports from analysts.',
    needs: [ANALYSTS, DATA_LICENCES], limits: [OPEN_SOURCES, NO_DATABASES, 'No surveillance of anyone.'] },
  { code: 'INT-BRIEFINGS', division: 'INT', slug: 'risk-briefings', name: 'Risk briefings',
    wouldBe: 'Analysts would write regular briefings on the places and sectors a client names.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: false, public: true, delivery: 'Written briefings from analysts.',
    needs: [ANALYSTS, DATA_LICENCES], limits: [OPEN_SOURCES, NO_DATABASES, 'No surveillance of anyone.'] },

  // ── INV ─────────────────────────────────────────────────────────────────
  { code: 'INV-PREMARITAL', division: 'INV', slug: 'pre-matrimonial-verification', name: 'Pre-matrimonial verification',
    wouldBe: 'Checks of facts a prospective spouse has stated about themselves, such as identity, education and employment, including for someone who lives abroad, made only with that person’s knowledge and written consent.',
    audiences: ['families', 'individuals'], sensitive: true, regulated: false, public: true, delivery: 'Investigators, from lawful sources.',
    needs: [CONSENT, 'Trained investigators', LEGAL_REVIEW, SAFEGUARDS],
    limits: [
      'Only facts the person has stated about themselves, only with their knowledge and written consent, and they would see what is reported.',
      'Never a report on character, fidelity, past relationships, health, caste or religion.',
      'Never finding or confirming where anyone lives or works.',
      'Never immigration, visa, bank or tax records.',
      'Where the person lives abroad, this would need a licensed partner in that country; none is contracted.',
      NO_SURVEILLANCE,
    ] },
  // Defined, never public (D-010): the request it invites is the one its limits forbid.
  { code: 'INV-MATRIMONIAL', division: 'INV', slug: 'matrimonial-investigation', name: 'Matrimonial investigation',
    wouldBe: 'Lawful fact-finding from public records and documents for a party to a matrimonial dispute, with their lawyer.',
    audiences: ['individuals', 'families'], sensitive: true, regulated: false, public: false, delivery: 'Investigators, with the client’s lawyer.',
    needs: ['Trained investigators', LEGAL_REVIEW, SAFEGUARDS],
    limits: [NO_SURVEILLANCE, 'Never anyone’s phone, messages or accounts.', 'Never finding or confirming where anyone lives or works.', NO_DATABASES] },
  { code: 'INV-PROPERTY', division: 'INV', slug: 'property-records-search', name: 'Property records search',
    wouldBe: 'Searches of public registers, such as title records, charges and litigation, for a buyer’s or a lender’s lawyer.',
    audiences: ['individuals', 'families', 'business'], sensitive: false, regulated: false, public: true, delivery: 'Researchers trained in land and court records, working for the client’s lawyer.',
    needs: ['Researchers trained in land and court records'],
    limits: ['No legal opinion on title would be given; that is for the lawyer.', 'Public registers only.'] },
  { code: 'INV-FRAUD', division: 'INV', slug: 'financial-fraud-investigation', name: 'Financial fraud investigation',
    wouldBe: 'Investigation of suspected fraud against an organisation, from its own records, interviews it arranges with its own staff, and public records, organised with its sources so that the organisation and its lawyer can decide whether to report it to the police or go to court.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: false, public: true, delivery: 'Investigators and forensic accountants.',
    needs: ['Trained investigators and forensic accountants', LEGAL_REVIEW],
    limits: [
      'Never obtaining or asking for anyone’s bank, card, UPI or loan records. Anyone else’s records reach the matter only through the police or a court, never through KIN Global Security.',
      'Whether a court accepts any evidence is for the court.',
    ] },

  // ── VER ─────────────────────────────────────────────────────────────────
  { code: 'VER-PERSONAL', division: 'VER', slug: 'personal-verification', name: 'Personal verification',
    wouldBe: 'Verification, with the person’s consent, of identity documents and stated facts, for a landlord, an employer or the person themselves.',
    audiences: ['individuals', 'business'], sensitive: false, regulated: false, public: true, delivery: 'Reviewers, with document-verification providers.',
    needs: [CONSENT, 'Document-verification providers under written agreements', 'Trained reviewers'],
    limits: [VER_POLICE, VER_SOURCES, VER_CORRECT, VER_AADHAAR] },
  { code: 'VER-EMPLOYEE', division: 'VER', slug: 'employee-verification', name: 'Employee verification',
    wouldBe: 'Background checks on candidates and employees with their written consent: identity, education, past employment, addresses and the court records that are public.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: false, public: true, delivery: 'Reviewers, with document-verification providers.',
    needs: [CONSENT, 'Document-verification providers under written agreements', 'Trained reviewers'],
    limits: [VER_POLICE, VER_SOURCES, VER_CORRECT, VER_AADHAAR] },
  { code: 'VER-EXEC', division: 'VER', slug: 'executive-verification', name: 'Executive verification',
    wouldBe: 'The same checks as employee verification, and also directorships, regulators’ orders and public litigation, for candidates for senior posts and board seats, with their consent.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: false, public: true, delivery: 'Analysts and reviewers.',
    needs: [CONSENT, ANALYSTS, DATA_LICENCES],
    limits: [VER_POLICE, VER_SOURCES, VER_CORRECT, VER_AADHAAR] },
  // Sensitive: a worker's consent, asked for through their employer, is rarely free.
  { code: 'VER-DOMESTIC', division: 'VER', slug: 'domestic-staff-verification', name: 'Domestic staff verification',
    wouldBe: 'Checks, with the worker’s consent, of the identity and past employment of people who work in a home, such as drivers, cooks and carers.',
    audiences: ['families', 'individuals'], sensitive: true, regulated: false, public: true, delivery: 'Reviewers.',
    needs: [CONSENT, 'Trained reviewers', SAFEGUARDS],
    limits: [VER_POLICE, VER_SOURCES, VER_CORRECT, VER_AADHAAR] },

  // ── CDD ─────────────────────────────────────────────────────────────────
  { code: 'CDD-BOARD', division: 'CDD', slug: 'board-due-diligence', name: 'Board-level due diligence',
    wouldBe: 'Due diligence on directors and proposed directors: their other directorships, litigation and regulatory actions.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: false, public: true, delivery: 'Analysts, from public records.',
    needs: [ANALYSTS, DATA_LICENCES], limits: [CDD_SOURCES, CDD_HONEST] },
  { code: 'CDD-RESEARCH', division: 'CDD', slug: 'company-and-market-research', name: 'Company and market research',
    wouldBe: 'Research on a company or a market from public records and open sources, written up with its sources and its confidence.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: false, public: true, delivery: 'Analysts, from public records and open sources.',
    needs: [ANALYSTS, DATA_LICENCES], limits: [CDD_SOURCES, CDD_HONEST] },
  { code: 'CDD-INTL', division: 'CDD', slug: 'international-business-verification', name: 'International business verification',
    wouldBe: 'Checks that a foreign company exists, is in good standing and is run by the people it names, from its country’s registries. Registries that cannot be searched from India would need a partner in that country; none is contracted.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: false, public: true, delivery: 'Analysts.',
    needs: [ANALYSTS, DATA_LICENCES], limits: [CDD_SOURCES, CDD_HONEST] },
  { code: 'CDD-INVESTMENT', division: 'CDD', slug: 'investment-due-diligence', name: 'Investment due diligence',
    wouldBe: 'Background checks on the founders, the companies and the claims behind an investment, alongside the investor’s legal and financial advisers.',
    audiences: ['business', 'enterprise', 'individuals'], sensitive: false, regulated: false, public: true, delivery: 'Analysts, from public records.',
    needs: [ANALYSTS, DATA_LICENCES], limits: [CDD_SOURCES, CDD_HONEST, 'It would not be investment advice.'] },
  { code: 'CDD-MA', division: 'CDD', slug: 'mergers-and-acquisitions-checks', name: 'Mergers and acquisitions checks',
    wouldBe: 'Integrity checks on a company, its owners and its managers during a merger or an acquisition.',
    audiences: ['enterprise'], sensitive: false, regulated: false, public: true, delivery: 'Analysts, from public records.',
    needs: [ANALYSTS, DATA_LICENCES], limits: [CDD_SOURCES, CDD_HONEST, 'It would not replace legal or financial due diligence.'] },

  // ── CYB ─────────────────────────────────────────────────────────────────
  { code: 'CYB-ENTERPRISE', division: 'CYB', slug: 'cybersecurity-assessment', name: 'Cybersecurity assessment',
    wouldBe: 'An assessment of an organisation’s security controls against a published framework, with a written report and a plan to fix what it finds.',
    audiences: ['business', 'enterprise', 'government'], sensitive: false, regulated: false, public: true, delivery: 'Practitioners, on site and remotely.',
    needs: ['Practitioners with recognised security qualifications', 'A signed scope and authorisation from the client'],
    limits: [NOT_CERT_IN, SIGNED_SCOPE, PROTECTED_SYSTEMS] },
  { code: 'CYB-FORENSICS', division: 'CYB', slug: 'digital-forensics', name: 'Digital forensic examination',
    wouldBe: 'Examination of the devices and records an organisation issues and controls, with a recorded chain of custody.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: false, public: true, delivery: 'Forensic examiners, in a controlled laboratory.',
    needs: ['Trained forensic examiners', 'A laboratory with evidence handling', LEGAL_REVIEW],
    limits: [
      'Only devices and accounts the client’s own organisation issues and controls, under a written policy the user has accepted, or with the written consent of the person who uses them, or under a court order.',
      'Never the personal device or accounts of a spouse, partner, child or employee, and never to read, monitor or recover anyone else’s messages, location or accounts.',
      'Whether evidence is admitted is for the court. KIN Global Security is not an Examiner of Electronic Evidence notified under section 79A of the Information Technology Act, 2000.',
    ] },
  { code: 'CYB-AI', division: 'CYB', slug: 'ai-security-assessment', name: 'AI security assessment',
    wouldBe: 'A review of how an organisation’s AI systems handle data, access and misuse, with recommendations.',
    audiences: ['business', 'enterprise'], sensitive: false, regulated: false, public: true, delivery: 'Practitioners, remotely and on site.',
    needs: ['Practitioners experienced in AI systems and their security', 'A signed scope and authorisation from the client'],
    limits: [NOT_CERT_IN, SIGNED_SCOPE] },
  { code: 'CYB-QUANTUM', division: 'CYB', slug: 'quantum-readiness-assessment', name: 'Quantum readiness assessment',
    wouldBe: 'An inventory of the encryption an organisation relies on, and a plan to move to post-quantum methods as the standards settle.',
    audiences: ['enterprise', 'government'], sensitive: false, regulated: false, public: true, delivery: 'Practitioners, remotely and on site.',
    needs: ['Practitioners experienced in cryptography', 'A signed scope and authorisation from the client'],
    limits: [NOT_CERT_IN, SIGNED_SCOPE, PROTECTED_SYSTEMS] },
  { code: 'CYB-CONSUMER', division: 'CYB', slug: 'personal-device-security', name: 'Personal device and account security',
    wouldBe: 'No product exists: nothing is installed, scanned or monitored, and no device or account is shown as protected. It would need a licensed security technology or an app of its own.',
    audiences: ['individuals', 'families'], sensitive: false, regulated: false, public: true, delivery: 'Not decided: a licensed technology or an app of its own.',
    needs: ['A licensed security technology, or an app of its own that has been tested independently'],
    limits: ['No scan, protection status or threat count would be shown unless a real product produced it.', 'Never software for watching another person, a partner or a child included.'] },

  // ── AER ─────────────────────────────────────────────────────────────────
  { code: 'AER-AVIATION', division: 'AER', slug: 'aviation-security-advisory', name: 'Aviation security advisory',
    wouldBe: 'Advice to airlines, airports and private aviation on their security programmes.',
    audiences: ['business', 'enterprise', 'government'], sensitive: false, regulated: false, public: true, delivery: 'Advisers with aviation security qualifications.',
    needs: ['Advisers with recognised aviation security qualifications'],
    limits: [ADVICE_ONLY, 'KIN Global Security is not approved by the Bureau of Civil Aviation Security or any aviation regulator, and it would not screen passengers or cargo.'] },
  { code: 'AER-SPACE', division: 'AER', slug: 'satellite-security-advisory', name: 'Satellite and space security advisory',
    wouldBe: 'Advice on the security of satellite services and ground stations: physical, cyber and supply chain.',
    audiences: ['enterprise', 'government'], sensitive: false, regulated: false, public: true, delivery: 'Specialist advisers.',
    needs: ['Specialist advisers in space systems and their security'], limits: [ADVICE_ONLY, PROTECTED_SYSTEMS] },

  // ── MAR ─────────────────────────────────────────────────────────────────
  { code: 'MAR-MARITIME', division: 'MAR', slug: 'maritime-security-advisory', name: 'Maritime security advisory',
    wouldBe: 'Advice to ship operators and ports on their security plans and on voyage risk.',
    audiences: ['business', 'enterprise', 'government'], sensitive: false, regulated: false, public: true, delivery: 'Advisers with maritime security qualifications.',
    needs: ['Advisers with maritime security qualifications'],
    limits: [ADVICE_ONLY, 'KIN Global Security is not a Recognised Security Organisation under the ISPS Code and cannot approve or certify any ship or port facility security plan.', 'No armed guards.'] },
  { code: 'MAR-UNDERWATER', division: 'MAR', slug: 'underwater-infrastructure-assessment', name: 'Underwater infrastructure assessment',
    wouldBe: 'Security and risk assessment of underwater pipelines, cables and intakes, which would need qualified diving and survey partners; none is contracted.',
    audiences: ['enterprise', 'government'], sensitive: false, regulated: false, public: true, delivery: 'Qualified diving and survey partners.',
    needs: ['Qualified diving and survey partners under written agreements', INSURANCE], limits: [AUTHORISED_ONLY, PROTECTED_SYSTEMS] },
  { code: 'MAR-DEEP', division: 'MAR', slug: 'deep-ocean-infrastructure-assessment', name: 'Deep-ocean infrastructure assessment',
    wouldBe: 'Risk assessment of deep-sea cables and installations, which would need specialist survey partners; none is contracted.',
    audiences: ['enterprise', 'government'], sensitive: false, regulated: false, public: true, delivery: 'Specialist survey partners.',
    needs: ['Specialist survey partners under written agreements', INSURANCE], limits: [AUTHORISED_ONLY, PROTECTED_SYSTEMS] },

  // ── CRI ─────────────────────────────────────────────────────────────────
  { code: 'CRI-RESILIENCE', division: 'CRI', slug: 'critical-infrastructure-resilience', name: 'Critical infrastructure resilience',
    wouldBe: 'Risk and resilience assessments for energy, water, transport and telecom sites, including tunnels and other underground assets, carried out with the operator.',
    audiences: ['enterprise', 'government'], sensitive: false, regulated: false, public: true, delivery: 'Specialist advisers, with the operator.',
    needs: ['Specialist advisers in the sector concerned'], limits: [AUTHORISED_ONLY, PROTECTED_SYSTEMS] },

  // ── ACA: a course for guards or supervisors may itself need a licence (PSARA) ──
  { code: 'ACA-COURSES', division: 'ACA', slug: 'security-academy', name: 'Security Academy courses',
    wouldBe: 'Courses in security awareness. Karate and self-defence classes are Karate India Network’s own programmes, not the Academy’s.',
    audiences: ['individuals', 'business'], sensitive: false, regulated: true, public: true, delivery: 'Qualified instructors, online and in person.',
    needs: ['Qualified instructors', 'Course content reviewed by a specialist', 'Legal advice on whether the Private Security Agencies (Regulation) Act, 2005 applies to a course'],
    limits: [
      'No course would train private security guards or supervisors.',
      'No course would teach covert surveillance, tracking, or getting into devices or accounts.',
      'No certificate would qualify anyone for a licence or a job. Certificates would be the Academy’s own and labelled as such, unless a recognised body accredits a course.',
    ] },

  // ── RND ─────────────────────────────────────────────────────────────────
  { code: 'RND-RESEARCH', division: 'RND', slug: 'security-research', name: 'Security research',
    wouldBe: 'Research on security technology and practice, which would be published with its methods and its limits.',
    audiences: ['business', 'enterprise', 'government'], sensitive: false, regulated: false, public: true, delivery: 'Researchers.',
    needs: ['Researchers'], limits: ['Nothing would be claimed beyond what the methods show.', 'No research would build tools for interception, tracking or account access.'] },
];

export const serviceByCode = (code: string) => GSEC_SERVICES.find((s) => s.code === code) ?? null;
/** A public service by its address; a service that is not public has no address. */
export const serviceBySlug = (slug: string) => GSEC_SERVICES.find((s) => s.slug === slug && s.public) ?? null;
export const divisionOf = (code: GsecDivisionCode) => GSEC_DIVISIONS.find((d) => d.code === code)!;
export const publicServices = () => GSEC_SERVICES.filter((s) => s.public);
export const servicesIn = (division: GsecDivisionCode) => GSEC_SERVICES.filter((s) => s.division === division && s.public);
/** Services listed on an audience page: public, and never a sensitive one (D-010). */
export const servicesFor = (audience: GsecAudience) => GSEC_SERVICES.filter((s) => s.public && !s.sensitive && s.audiences.includes(audience));

/** The statuses a service may move to from where it stands, before the gate on Available is asked. */
export function nextStatuses(service: Pick<GsecService, 'regulated'>, from: GsecStatus): GsecStatus[] {
  return STATUS_FLOW[from].filter((to) => !service.regulated || to === 'available' || REGULATED_STATUSES.includes(to));
}
