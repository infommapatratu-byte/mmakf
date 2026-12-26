// Every word of KIN Global Security's public pages, apart from the catalogue's
// own definitions (src/lib/gsec/catalogue.ts), and the units a director
// approves for publication (records kept privately: docs/security D-013, D-015).
//
// DRAFTED WITH AI ASSISTANCE AND NOT PUBLIC UNTIL APPROVED. A unit is one
// public page. It is public only while the approval in force for it, in
// gsec_content_approvals, covers the SHA-256 of everything the page shows from
// code or configuration (unitContent below): its own words, the shared frame,
// the notices and status wording it uses, the service it describes, and the
// configured brand and operating entity. Change any of these and the page
// drops out of public view until it is approved again (src/db/gsec-public.ts).
// Every published page says it was drafted with AI assistance and names who
// approved it.
//
// Nothing here may state a fact that is not recorded: no licence, office,
// team, customer, partner, figure or result. Where each service stands is read
// from the database and shown beside these words, never written into them.
import { createHash } from 'node:crypto';
import { canonical } from './audit-chain';
import {
  GSEC_AUDIENCES, GSEC_DIVISIONS, STATUS_INFO, divisionOf, publicServices, serviceBySlug,
  type GsecAudience, type GsecService,
} from './catalogue';
import { gsecConfig, gsecPath, type GsecConfig } from './config';
import { COUNTRIES } from './places';

/** A sentence with one link in it: the words before, the link's own words, and the words after. */
export interface Linked { before: string; link: string; after: string }

/** On every security page. */
export const FRAME = {
  root: 'Karate India Network',
  crumbsLabel: 'Breadcrumb',
  servicesCrumb: 'Services',
  separate: { before: 'KIN Global Security is a separate security business being set up by Karate India Network. It does not teach karate or self-defence; for classes, see ', link: 'Course', after: '.' } as Linked,
  footer: 'KIN Global Security takes no enquiries yet: not by email, by telephone, or through Karate India Network’s contact form. Never send details of another person.',
  disclosure: 'Drafted with AI assistance. Read in full and approved for publication by {name}, {qualification}, on {date}. This is a check of the text; it is not legal advice, and not a licence, certification or approval by any authority.',
  /** On a page that also shows other pages' summaries (the homepage, the index, an audience page): each of those is approved with its own page. */
  disclosureSummaries: 'Drafted with AI assistance. Read in full and approved for publication by {name}, {qualification}, on {date}; each service, area of work or audience summarised here carries its own approval, on its own page. This is a check of the text; it is not legal advice, and not a licence, certification or approval by any authority.',
};

export const NOTICES = {
  psara: 'KIN Global Security holds no licence under the Private Security Agencies (Regulation) Act, 2005 in any state. It does not provide, arrange or subcontract guarding or protection, and it does not refer anyone to another agency.',
  emergency: 'KIN Global Security runs no emergency service. If you or someone else is in danger, call 112.',
  noRequests: 'No request for any service is taken yet, by any route: not by email, by telephone, or through any Karate India Network form. Please do not send details of yourself or anyone else.',
  sensitive: 'This service would involve enquiries about other people. It would open, if ever, only once its safeguards exist: checks of purpose, authority, consent and safety, and a way to refuse a request made to harm someone.',
  sensitiveNoRequests: 'No request for this service is taken, by any route. Do not send details of another person through any Karate India Network form or email.',
};

export const HOME = {
  metaTitle: 'KIN Global Security: being set up, nothing offered yet',
  description: 'KIN Global Security is being set up by Karate India Network. No service is offered yet: what each would be, where each stands, and what it will never do.',
  title: 'KIN Global Security',
  lead: 'Protection, verification, investigations, due diligence and cybersecurity are being planned here, to be offered only where they can be delivered lawfully. Nothing is offered yet.',
  pointer: { before: 'Looking for your Karate India Network account’s password or two-step sign-in? It is now at ', link: 'Password and security', after: '.' } as Linked,
  standingHeading: 'Where things stand',
  entityUnset: 'KIN Global Security is being set up on the Karate India Network website. It is not yet a company or other legal entity (operating entity: to be confirmed). Until one is named here, nobody can contract with it or pay it, and no one is authorised to act or collect money in its name; if anyone does, it is not KIN Global Security.',
  entitySet: 'KIN Global Security is operated by {entity}.',
  nothingHeld: 'No service is offered. No licence, insurance or delivery partner is held, no one is deployed to deliver any service, there are no offices and there is no emergency service.',
  offeredNone: 'Offered now: none.',
  offeredSome: 'Offered now, where its page shows: {services}.',
  areasHeading: 'Areas of work being planned',
  areasLink: 'Every service being planned, and where each stands',
  audiencesHeading: 'Who it would be for',
  neverHeading: 'What KIN Global Security will never do',
  neverIntro: 'Whoever asks, and whatever the reason given, KIN Global Security will never:',
  never: [
    'intercept calls, messages or email, or obtain anyone’s call records',
    'follow, watch, track or locate a person, or put a tracker on a vehicle or device',
    'install spyware, or get into anyone’s phone, computer or online account',
    'obtain anyone’s bank, card or UPI records, or buy personal data',
    'claim access to police or other government databases, or any government power',
    'give a verdict on anyone’s character or fidelity, or guarantee anyone’s safety',
  ],
  requestsHeading: 'Asking about a service',
};

/** Shown on Karate India Network's contact form while the security homepage is public (approved with the homepage). */
export const KIN_CONTACT_NOTE = 'This form is for Karate India Network only, not for KIN Global Security. Do not use it to ask about security services, and do not send details of any other person.';

export const SERVICES_INDEX = {
  metaTitle: 'Services being planned, and where each stands — KIN Global Security',
  description: 'Every service KIN Global Security is planning, by area of work, and where each stands. None is offered.',
  title: 'Services being planned',
  lead: 'Every service being planned, by area of work, and where each stands in India. None is offered unless its status is Available.',
  legendHeading: 'What the statuses mean',
  statusLine: 'Status in India: {label}. {brief}.',
  emptyArea: 'No service in this area is published yet.',
};

export const SERVICE_PAGE = {
  metaTitleNotOffered: '{name} (not offered) — {brand}',
  metaTitleOffered: '{name} — {brand}',
  descriptionNotOffered: 'Not offered ({label}). KIN Global Security does not provide this service anywhere yet.',
  descriptionNotOfferedRegulated: 'Not offered ({label}). KIN Global Security does not provide this service anywhere yet; it would need a licence before it could be offered, and none is held.',
  descriptionOffered: '{wouldBe}',
  statusLine: 'Status in India: {label}. {meaning}',
  elsewhereCaption: 'Where else a status is recorded',
  whereHeader: 'Where',
  statusHeader: 'Status',
  wouldBeHeading: 'What it would be',
  areaLine: 'Area of work: {division}.',
  deliveryHeading: 'How it would be delivered',
  needsHeading: 'Before it could be offered, at least',
  limitsHeading: 'What it would never do',
  allServices: 'Every service being planned',
};

export interface AudienceCopy { label: string; metaTitle: string; description: string; title: string; who: string; lead: string; disclaimer?: string }

export const AUDIENCES: Record<GsecAudience, AudienceCopy> = {
  individuals: {
    label: 'Individuals', metaTitle: 'For individuals: services being planned — KIN Global Security',
    description: 'Services KIN Global Security is planning that a person might arrange for themselves. None is offered yet.',
    title: 'For individuals', who: 'For a person arranging something for themselves: their own safety, travel and records.',
    lead: 'Services being planned that a person might one day arrange for themselves. None is offered yet.',
  },
  families: {
    label: 'Families', metaTitle: 'For families: services being planned — KIN Global Security',
    description: 'Services KIN Global Security is planning for households. None is offered yet.',
    title: 'For families', who: 'For a household arranging something for itself and for the people who work in its home.',
    lead: 'Services being planned for households. None is offered yet.',
  },
  business: {
    label: 'Businesses', metaTitle: 'For businesses: services being planned — KIN Global Security',
    description: 'Services KIN Global Security is planning for companies. None is offered yet.',
    title: 'For businesses', who: 'For a company buying for its own premises, people and systems.',
    lead: 'Services being planned for companies. None is offered yet.',
  },
  enterprise: {
    label: 'Large organisations', metaTitle: 'For large organisations: services being planned — KIN Global Security',
    description: 'Services KIN Global Security is planning for groups with their own security or risk teams. None is offered yet.',
    title: 'For large organisations', who: 'For a group with its own security or risk team, and for operators of complex sites.',
    lead: 'Services being planned for large organisations. None is offered yet.',
  },
  government: {
    label: 'Government', metaTitle: 'For government and public bodies: services being planned — KIN Global Security',
    description: 'Advisory and assessment services KIN Global Security is planning for public bodies. None is offered yet.',
    title: 'For government and public bodies', who: 'For public bodies, which would buy only through the procurement their rules require.',
    lead: 'Advisory and assessment services being planned for public bodies. None is offered yet.',
    disclaimer: 'KIN Global Security has no government contract, empanelment or security clearance, does not act for any government, and claims no government power or recognition.',
  },
};

export const AUDIENCE_PAGE = {
  listHeading: 'Services being planned',
  statusLine: SERVICES_INDEX.statusLine,
  allServices: SERVICE_PAGE.allServices,
};

// ─── Units ─────────────────────────────────────────────────────────────────

export type GsecUnit = string;

export const UNIT_HOME = 'home';
export const UNIT_SERVICES = 'services';
export const serviceUnit = (slug: string): GsecUnit => `service:${slug}`;
export const audienceUnit = (a: GsecAudience): GsecUnit => `audience:${a}`;

/** Every public page that can be approved, in the order the content page lists them. */
export function gsecUnits(): GsecUnit[] {
  return [UNIT_HOME, UNIT_SERVICES, ...publicServices().map((s) => serviceUnit(s.slug)), ...GSEC_AUDIENCES.map(audienceUnit)];
}
export const isGsecUnit = (u: unknown): u is GsecUnit => typeof u === 'string' && gsecUnits().includes(u);

export function unitService(unit: GsecUnit): GsecService | null {
  return unit.startsWith('service:') ? serviceBySlug(unit.slice('service:'.length)) : null;
}
export function unitAudience(unit: GsecUnit): GsecAudience | null {
  const a = unit.startsWith('audience:') ? unit.slice('audience:'.length) : '';
  return (GSEC_AUDIENCES as readonly string[]).includes(a) ? (a as GsecAudience) : null;
}

export function unitLabel(unit: GsecUnit): string {
  if (unit === UNIT_HOME) return 'Homepage';
  if (unit === UNIT_SERVICES) return 'Services: the index and its status key';
  const s = unitService(unit);
  if (s) return `Service: ${s.name}`;
  const a = unitAudience(unit);
  return a ? `Audience: ${AUDIENCES[a].title}` : unit;
}

/** Where a unit's page is, as the visitor sees it. */
export function unitPath(unit: GsecUnit, cfg: GsecConfig = gsecConfig()): string {
  if (unit === UNIT_HOME) return gsecPath('/', cfg);
  if (unit === UNIT_SERVICES) return gsecPath('/services', cfg);
  const s = unitService(unit);
  if (s) return gsecPath(`/services/${s.slug}`, cfg);
  const a = unitAudience(unit);
  if (a) return gsecPath(`/${a}`, cfg);
  throw new Error(`Not a security page: ${unit}`);
}

const configOf = (cfg: GsecConfig) => ({ brand: cfg.brand, legalEntity: cfg.legalEntity });

/**
 * Everything a unit's page shows from code or configuration. What a director
 * approves is the SHA-256 of this, so it must hold every word the page can
 * render, however the page is assembled (src/lib/gsec/views.ts).
 */
export function unitContent(unit: GsecUnit, cfg: GsecConfig = gsecConfig()): Record<string, unknown> {
  const base = { unit, frame: FRAME, config: configOf(cfg) };
  if (unit === UNIT_HOME) return { ...base, home: HOME, notices: { psara: NOTICES.psara, emergency: NOTICES.emergency, noRequests: NOTICES.noRequests }, contactNote: KIN_CONTACT_NOTE };
  if (unit === UNIT_SERVICES) return { ...base, index: SERVICES_INDEX, divisions: GSEC_DIVISIONS, statuses: STATUS_INFO, notices: { psara: NOTICES.psara } };
  const s = unitService(unit);
  if (s) {
    const pro = s.division === 'PRO';
    return {
      // The place names too: the page names each place a status is recorded for.
      ...base, page: SERVICE_PAGE, service: s, division: divisionOf(s.division), statuses: STATUS_INFO, places: COUNTRIES.map((c) => [c.code, c.name]),
      notices: {
        ...(pro ? { psara: NOTICES.psara, emergency: NOTICES.emergency } : {}),
        ...(s.sensitive ? { sensitive: NOTICES.sensitive, sensitiveNoRequests: NOTICES.sensitiveNoRequests } : { noRequests: NOTICES.noRequests }),
      },
    };
  }
  const a = unitAudience(unit);
  if (a) {
    const personal = a === 'individuals' || a === 'families';
    return { ...base, audience: AUDIENCES[a], page: AUDIENCE_PAGE, statuses: STATUS_INFO, notices: { noRequests: NOTICES.noRequests, ...(personal ? { emergency: NOTICES.emergency } : {}) } };
  }
  throw new Error(`Not a security page: ${unit}`);
}

const hashCache = new Map<string, string>();
/** The SHA-256 of a unit's content: what an approval names. */
export function unitHash(unit: GsecUnit, cfg: GsecConfig = gsecConfig()): string {
  const key = `${unit}\u0000${cfg.brand}\u0000${cfg.legalEntity ?? ''}`;
  let h = hashCache.get(key);
  if (!h) {
    h = createHash('sha256').update(canonical(unitContent(unit, cfg))).digest('hex');
    hashCache.set(key, h);
  }
  return h;
}

/** Every string a unit's content holds, for tests that check a page shows nothing else. */
export function unitStrings(unit: GsecUnit, cfg: GsecConfig = gsecConfig()): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(unitContent(unit, cfg));
  return out;
}

/** Fill a template's {names}. A name with no value is left as it is, so a test can see it. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in values ? values[k] : m));
}

/** The line every published page carries (D-013, and the precedent of src/data/shop-guides.ts). */
export function disclosureLine(name: string, qualification: string, approvedAt: Date, template: string = FRAME.disclosure): string {
  const date = approvedAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  return fill(template, { name, qualification, date });
}
