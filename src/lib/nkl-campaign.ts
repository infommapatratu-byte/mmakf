// The National Karate League campaign: the flagship hero, the strip, the
// masthead link and the phone's register button, worked out from one edition
// record (owner, 23 December 2026: "Source every factual field from the
// authoritative event database ... Use a single authoritative event record
// throughout the website. Detect conflicting event dates, venue information,
// fees and registration states. Report discrepancies before publishing").
//
// Pure: no database, no clock of its own. src/db/campaigns.ts loads the rows;
// the pages draw what this returns. Nothing here invents a fact. A date, a
// city, a venue or a fee is shown only when the edition's record has it
// confirmed; a campaign's own words (a headline, the strip) are checked against
// that record before they can be published.

import { shortDateRange } from './sponsors';

export const CAMPAIGN_KEY = 'nkl';

// ─── The edition, as the campaign reads it ─────────────────────────────────

export interface CampaignWindow { key: string; label: string; endsOn: string; index: number; late?: boolean }

/** The facts of one edition, from competition_events and its price list. Only confirmed facts are set. */
export interface EditionFacts {
  eventId: number;
  code: string;
  title: string;
  editionLabel: string | null;
  status: string;
  /** Confirmed only; null when the record marks them proposed or has none. */
  start: string | null;
  end: string | null;
  city: string | null;
  venue: string | null;
  disciplines: { kata: boolean; kumite: boolean; individual: boolean; team: boolean };
  /** From the price list (src/db/registration-pricing.ts priceBoard), when the edition has one. */
  board: {
    phase: 'open' | 'late' | 'closed';
    current: CampaignWindow | null;
    windowCount: number;
    windowEnds: string[];
    normalCloseOn: string | null;
    lateCloseOn: string | null;
    nextChangeAt: string | null;
    /** Every approved amount on the list, in paise and in US cents, any period. */
    amountsPaise: number[];
    amountsCents: number[];
  } | null;
  /** competition_events.registration_closes_at, ISO. */
  registrationClosesAt: string | null;
  drawsPublished: boolean;
  /** Published award amounts in paise (prize money), so a headline may quote one. */
  awardPaise: number[];
}

export type Phase =
  | 'announcement' | 'registration_early' | 'registration_regular' | 'registration_late' | 'registration_closed'
  | 'draws_published' | 'check_in' | 'live' | 'results_provisional' | 'results_final' | 'archived';

export const PHASE_LABEL: Record<Phase, string> = {
  announcement: 'Announced',
  registration_early: 'Early registration open',
  registration_regular: 'Registration open',
  registration_late: 'Late applications',
  registration_closed: 'Registration closed',
  draws_published: 'Draws published',
  check_in: 'Check-in and weigh-in',
  live: 'Competition live',
  results_provisional: 'Provisional results',
  results_final: 'Official results',
  archived: 'Archived edition',
};

export const REGISTRATION_PHASES: Phase[] = ['registration_early', 'registration_regular', 'registration_late'];
export const isRegistrationPhase = (p: Phase | null) => !!p && REGISTRATION_PHASES.includes(p);

/** Where the edition is in its life, from its status, its price list and its draws. Null when it is not public. */
export function phaseOf(f: EditionFacts, now: Date): Phase | null {
  switch (f.status) {
    case 'published': return 'announcement';
    case 'registration_open': {
      if (f.registrationClosesAt && new Date(f.registrationClosesAt).getTime() <= now.getTime()) return 'registration_closed';
      if (!f.board) return 'registration_regular';
      if (f.board.phase === 'closed') return 'registration_closed';
      if (f.board.phase === 'late') return 'registration_late';
      if (f.board.current && f.board.current.index === 0 && f.board.windowCount > 1) return 'registration_early';
      return 'registration_regular';
    }
    case 'registration_closed': return f.drawsPublished ? 'draws_published' : 'registration_closed';
    case 'check_in': return 'check_in';
    case 'live': return 'live';
    case 'results_pending': return 'results_provisional';
    case 'results_final': return 'results_final';
    case 'archived': return 'archived';
    default: return null;
  }
}

// ─── Words ─────────────────────────────────────────────────────────────────

export const editionYear = (f: Pick<EditionFacts, 'editionLabel' | 'start' | 'title'>): string | null =>
  (f.editionLabel && /^\d{4}$/.test(f.editionLabel.trim()) ? f.editionLabel.trim() : null)
  ?? (f.start ? f.start.slice(0, 4) : null)
  ?? (f.title.match(/\b(20\d\d)\b/)?.[1] ?? null);

/** "National Karate League 2027", never "… 2027 2027". */
export function editionName(f: Pick<EditionFacts, 'title' | 'editionLabel'>): string {
  const label = f.editionLabel?.trim();
  return label && !f.title.includes(label) ? `${f.title} ${label}` : f.title;
}

/** "NKL 2027". */
export const shortName = (f: Pick<EditionFacts, 'editionLabel' | 'start' | 'title'>) => {
  const y = editionYear(f);
  return y ? `NKL ${y}` : 'NKL';
};

/** "nkl2027", for campaign links. */
export const campaignTag = (f: Pick<EditionFacts, 'editionLabel' | 'start' | 'title'>) => shortName(f).toLowerCase().replace(/\s+/g, '');

const dayText = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00+05:30`)
  .toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** The status line under the title: the phase, and the next date that matters for an applicant. */
export function statusLine(f: EditionFacts, phase: Phase): string {
  const label = PHASE_LABEL[phase];
  if (!f.board) return label;
  if ((phase === 'registration_early' || phase === 'registration_regular') && f.board.current) {
    const ends = f.board.current.endsOn;
    return ends === f.board.normalCloseOn
      ? `${label} · closes ${dayText(ends)}`
      : `${label} · ${f.board.current.label} fee until ${dayText(ends)}`;
  }
  if (phase === 'registration_late' && f.board.lateCloseOn) return `${label} · until ${dayText(f.board.lateCloseOn)}, with approval`;
  return label;
}

/** "Individual and team · Kata and kumite", from the categories the edition runs. Null when it has none. */
export function formatLine(d: EditionFacts['disciplines']): { who: string | null; what: string | null } {
  const who = d.individual && d.team ? 'Individual and Team Championships' : d.individual ? 'Individual Championships' : d.team ? 'Team Championships' : null;
  const what = d.kata && d.kumite ? 'Kata and Kumite' : d.kata ? 'Kata' : d.kumite ? 'Kumite' : null;
  return { who, what };
}

// ─── Actions ───────────────────────────────────────────────────────────────

export type ActionKind = 'register' | 'team' | 'explore' | 'draws' | 'live' | 'results' | 'sponsor' | 'coach';
export interface CampaignAction { kind: ActionKind; label: string; href: string }

export function actionsFor(f: EditionFacts, phase: Phase): CampaignAction[] {
  const code = encodeURIComponent(f.code);
  const explore: CampaignAction = { kind: 'explore', label: 'Explore Championship', href: `/national-karate-league/${code}` };
  const results = `/competitions?event=${f.eventId}`;
  switch (phase) {
    case 'registration_early':
    case 'registration_regular':
      return [
        { kind: 'register', label: 'Register as Athlete', href: `/enter/${code}` },
        ...(f.disciplines.team || !f.disciplines.individual ? [{ kind: 'team' as const, label: 'Register a Team', href: `/compete/${code}` }] : []),
        explore,
      ];
    case 'registration_late':
      return [
        { kind: 'register', label: 'Apply to enter', href: `/enter/${code}` },
        ...(f.disciplines.team || !f.disciplines.individual ? [{ kind: 'team' as const, label: 'Apply for a team', href: `/compete/${code}` }] : []),
        explore,
      ];
    case 'draws_published':
    case 'check_in':
      return [{ kind: 'draws', label: 'See the draws', href: results }, explore];
    case 'live':
      return [{ kind: 'live', label: 'Follow live', href: '/live' }, explore];
    case 'results_provisional':
      return [{ kind: 'results', label: 'Provisional results', href: results }, explore];
    case 'results_final':
      return [{ kind: 'results', label: 'Official results', href: results }, explore];
    default:
      return [explore];
  }
}

/** Until the competition starts: while sponsoring and accrediting a coach are still open. */
const BEFORE_EVENT: Phase[] = ['announcement', 'registration_early', 'registration_regular', 'registration_late', 'registration_closed', 'draws_published', 'check_in'];

/**
 * The league's other two doors (owner, 24 December 2026: "Become a Sponsor,
 * Coach Accreditation"), until the competition starts. A sponsor goes to
 * /sponsorship, which always lands on a page that takes the application (the
 * edition's packages, or the office); a coach goes to the edition page's
 * account of how a coach is accredited, which is through the team.
 */
export function moreFor(f: Pick<EditionFacts, 'code'>, phase: Phase): CampaignAction[] {
  if (!BEFORE_EVENT.includes(phase)) return [];
  const code = encodeURIComponent(f.code);
  return [
    { kind: 'sponsor', label: 'Become a Sponsor', href: `/sponsorship?edition=${code}` },
    { kind: 'coach', label: 'Coach Accreditation', href: `/national-karate-league/${code}#coaches` },
  ];
}

/**
 * The first screen's actions in the owner's order (24 December 2026: "Register
 * as Athlete, Register a Team, Become a Sponsor, Coach Accreditation, Explore
 * Championship"): the buttons (athlete, then team; or the draws, live or the
 * results), then the links (sponsor, coach, then the championship's page).
 * With no button to show, the championship's page is the button.
 */
export function ctaGroups(v: Pick<FlagshipView, 'actions' | 'more'>): { primary: CampaignAction; second: CampaignAction[]; links: CampaignAction[] } {
  const buttons = v.actions.filter((a) => a.kind !== 'explore');
  const explore = v.actions.find((a) => a.kind === 'explore');
  const primary = buttons[0] ?? explore ?? v.more[0];
  const links = [...v.more, ...(explore ? [explore] : [])].filter((a) => a !== primary);
  return { primary, second: buttons.slice(1), links };
}

/** The count a click adds (src/db/campaigns.ts CAMPAIGN_ACTIONS): click_register … click_coach, else click_other. */
export const trackFor = (a: Pick<CampaignAction, 'kind'>) => `click_${['register', 'team', 'explore', 'sponsor', 'coach'].includes(a.kind) ? a.kind : 'other'}`;

// ─── The countdown ─────────────────────────────────────────────────────────

export type CountdownTo = 'start' | 'deadline' | 'none';
export interface Countdown { target: string; label: string }

/** The first day begins at midnight in India; the competition's start time is not on the record. */
export const startInstant = (isoDate: string) => new Date(`${isoDate.slice(0, 10)}T00:00:00+05:30`);

export function countdownFor(f: EditionFacts, phase: Phase, to: CountdownTo, now: Date): Countdown | null {
  if (to === 'none') return null;
  if (to === 'deadline' && isRegistrationPhase(phase) && f.board?.nextChangeAt) {
    const at = new Date(f.board.nextChangeAt);
    if (at.getTime() > now.getTime()) {
      const closing = phase === 'registration_late' || f.board.current?.endsOn === f.board.normalCloseOn;
      return { target: at.toISOString(), label: closing ? 'until registration closes' : `until the ${f.board.current?.label ?? 'current'} fee ends` };
    }
  }
  if (!f.start || ['live', 'results_provisional', 'results_final', 'archived'].includes(phase)) return null;
  const at = startInstant(f.start);
  if (at.getTime() <= now.getTime()) return null;
  return { target: at.toISOString(), label: 'to the first day' };
}

/** Whole days, hours, minutes and seconds left; never negative. */
export function remaining(target: string, now: Date) {
  const ms = Math.max(0, new Date(target).getTime() - now.getTime());
  const s = Math.floor(ms / 1000);
  return { days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60, done: ms === 0 };
}

// ─── The campaign row ──────────────────────────────────────────────────────

export interface CampaignRow {
  id: number | null;
  version: number;
  eventCode: string;
  state: 'draft' | 'published' | 'retired' | 'default';
  headline: string | null;
  stripText: string | null;
  emergencyText: string | null;
  heroImage: string | null;
  heroImageMobile: string | null;
  heroAlt: string | null;
  heroVideo: string | null;
  countdownTo: CountdownTo;
  showHomeTakeover: boolean;
  showStrip: boolean;
  showNav: boolean;
  showMobileCta: boolean;
  showInvites: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  shareImage: string | null;
  startsAt: string | null;
  endsAt: string | null;
}

/**
 * Before anybody has published a campaign, the current edition is the flagship
 * with every placement on and no words but its own facts (owner, 23 December
 * 2026: "make NKL 2027 the first and most visually dominant homepage
 * experience"). Once a version has been published, the versions decide, and
 * taking the live one down turns the campaign off.
 */
export const defaultCampaign = (eventCode: string): CampaignRow => ({
  id: null, version: 0, eventCode, state: 'default',
  headline: null, stripText: null, emergencyText: null,
  heroImage: null, heroImageMobile: null, heroAlt: null, heroVideo: null,
  countdownTo: 'start',
  showHomeTakeover: true, showStrip: true, showNav: true, showMobileCta: true, showInvites: true,
  seoTitle: null, seoDescription: null, shareImage: null, startsAt: null, endsAt: null,
});

/** Inside its scheduled window (either end may be open). */
export function inWindow(c: Pick<CampaignRow, 'startsAt' | 'endsAt'>, now: Date): boolean {
  if (c.startsAt && new Date(c.startsAt).getTime() > now.getTime()) return false;
  if (c.endsAt && new Date(c.endsAt).getTime() <= now.getTime()) return false;
  return true;
}

// ─── The hero's pictures ───────────────────────────────────────────────────

/** The default photograph: the 2024 JKA World Cup kumite final (CC0, src/data/photo-credits.ts), with a phone crop. */
export const DEFAULT_HERO = {
  src: '/media/commons/jka-world-cup-2024-kumite-final.jpg',
  srcset: '/media/commons/jka-world-cup-2024-kumite-final-640.jpg 640w, /media/commons/jka-world-cup-2024-kumite-final-960.jpg 960w, /media/commons/jka-world-cup-2024-kumite-final-1200.jpg 1200w, /media/commons/jka-world-cup-2024-kumite-final.jpg 1600w',
  mobile: '/media/nkl/kumite-final-portrait-720.webp',
  mobileSrcset: '/media/nkl/kumite-final-portrait-480.webp 480w, /media/nkl/kumite-final-portrait-720.webp 720w',
  width: 1600, height: 1020, mobileWidth: 720, mobileHeight: 900,
};

const MEDIA_IMAGE = /^\/media\/[A-Za-z0-9][A-Za-z0-9/_.-]*\.(jpe?g|png|webp|avif)$/i;
const MEDIA_VIDEO = /^\/media\/[A-Za-z0-9][A-Za-z0-9/_.-]*\.(mp4|webm)$/i;
/** A picture the site serves itself, under /media; nothing from elsewhere, no "..". */
export const isMediaImage = (v: string | null | undefined) => !!v && MEDIA_IMAGE.test(v) && !v.includes('..') && !v.includes('//');
export const isMediaVideo = (v: string | null | undefined) => !!v && MEDIA_VIDEO.test(v) && !v.includes('..') && !v.includes('//');

// ─── The view the pages draw ───────────────────────────────────────────────

export interface FlagshipView {
  campaign: CampaignRow;
  facts: EditionFacts;
  phase: Phase;
  name: string;
  short: string;
  tag: string;
  year: string | null;
  datesText: string | null;
  placeText: string | null;
  status: string;
  format: { who: string | null; what: string | null };
  actions: CampaignAction[];
  /** Sponsor and coach, until the competition starts (moreFor). */
  more: CampaignAction[];
  countdown: Countdown | null;
  headline: string | null;
  strip: string;
  emergency: string | null;
  hero: { src: string; srcset: string | null; mobile: string | null; mobileSrcset: string | null; alt: string; video: string | null; isDefault: boolean };
  /** Shown at all: published (or the default), in its window, and the edition still public and not archived. */
  active: boolean;
  takeover: boolean;
}

export function buildFlagship(c: CampaignRow, f: EditionFacts, now: Date, opts: { preview?: boolean } = {}): FlagshipView | null {
  const phase = phaseOf(f, now);
  if (!phase) return null;
  const name = editionName(f);
  const datesText = f.start ? shortDateRange(f.start, f.end) : null;
  const placeText = f.city ? (/\bindia\b/i.test(f.city) ? f.city : `${f.city}, India`) : null;
  const custom = isMediaImage(c.heroImage);
  const live = c.state === 'published' || c.state === 'default' || !!opts.preview;
  const active = live && (opts.preview || inWindow(c, now)) && phase !== 'archived';
  const stripBits = [shortName(f), f.city?.split(',')[0]?.trim() || null, datesText, PHASE_LABEL[phase]].filter(Boolean);
  return {
    campaign: c,
    facts: f,
    phase,
    name,
    short: shortName(f),
    tag: campaignTag(f),
    year: editionYear(f),
    datesText,
    placeText,
    status: statusLine(f, phase),
    format: formatLine(f.disciplines),
    actions: actionsFor(f, phase),
    more: moreFor(f, phase),
    countdown: countdownFor(f, phase, c.countdownTo, now),
    headline: c.headline?.trim() || null,
    strip: c.stripText?.trim() || stripBits.join(' · '),
    emergency: c.emergencyText?.trim() || null,
    hero: custom
      ? { src: c.heroImage!, srcset: null, mobile: isMediaImage(c.heroImageMobile) ? c.heroImageMobile : null, mobileSrcset: null, alt: c.heroAlt?.trim() || '', video: isMediaVideo(c.heroVideo) ? c.heroVideo : null, isDefault: false }
      : { src: DEFAULT_HERO.src, srcset: DEFAULT_HERO.srcset, mobile: DEFAULT_HERO.mobile, mobileSrcset: DEFAULT_HERO.mobileSrcset, alt: '', video: isMediaVideo(c.heroVideo) ? c.heroVideo : null, isDefault: true },
    active,
    takeover: active && c.showHomeTakeover,
  };
}

// ─── Where it shows ────────────────────────────────────────────────────────

/** Pages where a promotion would get in the way: a form being filled in, a payment, an account. */
const FLOW = ['/enter', '/compete', '/checkout', '/pay', '/account', '/register', '/admin', '/employee', '/verify', '/apply', '/affiliate-register', '/event-register'];
const under = (path: string, p: string) => path === p || path.startsWith(`${p}/`);

export interface Placement { strip: boolean; emergency: boolean; nav: boolean; mobileCta: boolean; invite: boolean }

export function placementFor(v: FlagshipView | null, path: string): Placement {
  const none = { strip: false, emergency: false, nav: false, mobileCta: false, invite: false };
  if (!v || !v.active) return none;
  const flow = FLOW.some((p) => under(path, p));
  const own = under(path, '/national-karate-league') || under(path, '/nkl');
  const home = path === '/';
  return {
    // The homepage's hero is the promotion there; one per screen.
    strip: v.campaign.showStrip && !flow && !own && !(home && v.takeover) && !v.emergency,
    emergency: !!v.emergency && !under(path, '/admin'),
    nav: v.campaign.showNav && !under(path, '/admin'),
    mobileCta: v.campaign.showMobileCta && isRegistrationPhase(v.phase) && !flow,
    invite: v.campaign.showInvites && !flow && !own,
  };
}

// ─── Contextual invitations ────────────────────────────────────────────────

export type Audience = 'athletes' | 'clubs' | 'coaches' | 'officials' | 'schools' | 'universities' | 'members' | 'calendar' | 'rankings' | 'search' | 'registration' | 'news' | 'training';

/** One sentence for each audience. Facts come from the view; nothing here states a number or a promise. */
export function inviteFor(v: FlagshipView, audience: Audience): { title: string; text: string; action: CampaignAction } {
  const reg = isRegistrationPhase(v.phase);
  const primary = v.actions[0];
  const team = v.actions.find((a) => a.kind === 'team');
  const explore = v.actions.find((a) => a.kind === 'explore') ?? primary;
  const when = [v.datesText, v.facts.city?.split(',')[0]?.trim()].filter(Boolean).join(', ');
  const title = `${v.name}${when ? ` · ${when}` : ''}`;
  const T: Record<Audience, [string, CampaignAction]> = {
    athletes: [reg ? 'Enter the federation’s national championship in kata and kumite: your category, your fee and your entry, on one page.' : `${PHASE_LABEL[v.phase]}. Categories, awards and results are on the league’s page.`, reg ? primary : explore],
    clubs: [reg ? 'Enter your academy’s athletes together from the team desk, and see each entry checked for age, weight and grade.' : `${PHASE_LABEL[v.phase]}. Your academy’s athletes and results are on the league’s page.`, reg ? (team ?? primary) : explore],
    coaches: [reg ? 'Bring your athletes to the national championship. The categories, the fees and the deadlines are on one page.' : `${PHASE_LABEL[v.phase]}. Draws and results are published on the league’s page.`, explore],
    officials: ['Referees and judges for the national championship are appointed by the federation’s referee commission. The league’s page has the categories and the rules.', explore],
    schools: [reg ? 'School students who train with an affiliated academy can enter in their age group. The categories are listed by age.' : `${PHASE_LABEL[v.phase]}. The league’s page has the categories and results.`, explore],
    universities: [reg ? 'University athletes enter in the senior and under-21 categories, individually or as a team.' : `${PHASE_LABEL[v.phase]}. The league’s page has the categories and results.`, explore],
    members: [reg ? 'Your member record is ready for entry: your category, your fee and your entry, on one page.' : `${PHASE_LABEL[v.phase]}.`, reg ? primary : explore],
    calendar: [`The federation’s flagship championship. ${v.status}.`, primary],
    rankings: ['Results from the national championship count towards the federation’s rankings once they are official.', explore],
    search: [`The federation’s flagship championship. ${v.status}.`, primary],
    registration: [reg ? 'Athletes register on one page; academies and state teams register together on the team desk.' : `${v.status}.`, reg ? primary : explore],
    news: [`${v.status}. Every announcement about the championship is on the league’s page.`, explore],
    training: [reg ? 'Training for competition? The national championship’s categories, fees and deadlines are on one page.' : `${PHASE_LABEL[v.phase]}.`, explore],
  };
  const [text, action] = T[audience];
  return { title, text, action };
}

// ─── Sharing ───────────────────────────────────────────────────────────────

export type ShareChannel = 'whatsapp' | 'facebook' | 'x' | 'linkedin' | 'email';

/** A link with the campaign's tags, so a visit it brings is counted by where it came from. */
export function tagged(url: string, source: string, tag: string, medium = 'share'): string {
  const u = new URL(url);
  u.searchParams.set('utm_source', source);
  u.searchParams.set('utm_medium', medium);
  u.searchParams.set('utm_campaign', tag);
  return u.toString();
}

export function shareLinks(url: string, text: string, tag: string): Array<{ channel: ShareChannel; label: string; href: string }> {
  const e = encodeURIComponent;
  const u = (c: string) => tagged(url, c, tag);
  return [
    { channel: 'whatsapp', label: 'WhatsApp', href: `https://wa.me/?text=${e(`${text} ${u('whatsapp')}`)}` },
    { channel: 'facebook', label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${e(u('facebook'))}` },
    { channel: 'x', label: 'X', href: `https://x.com/intent/post?text=${e(text)}&url=${e(u('x'))}` },
    { channel: 'linkedin', label: 'LinkedIn', href: `https://www.linkedin.com/sharing/share-offsite/?url=${e(u('linkedin'))}` },
    { channel: 'email', label: 'Email', href: `mailto:?subject=${e(text)}&body=${e(`${text}\n\n${u('email')}`)}` },
  ];
}

// ─── /nkl addresses ────────────────────────────────────────────────────────

/**
 * Short addresses for the edition (the brief's /nkl/2027/…), each sent to the
 * page that already does the job, so there is one page per thing and its
 * address stays canonical. A part with nothing published yet answers "not
 * published", never an empty page.
 */
export const NKL_SECTIONS: Record<string, { label: string; to: ((e: { code: string; eventId: number; hasPolicy: boolean }) => string) | null }> = {
  register: { label: 'Register', to: (e) => `/enter/${encodeURIComponent(e.code)}` },
  'team-registration': { label: 'Team registration', to: (e) => `/compete/${encodeURIComponent(e.code)}` },
  categories: { label: 'Categories', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}#cat-h` },
  eligibility: { label: 'Eligibility', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}${e.hasPolicy ? '#pol-h' : '#cat-h'}` },
  fees: { label: 'Fees and deadlines', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}#rf-h` },
  schedule: { label: 'Dates', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}` },
  venue: { label: 'Venue', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}` },
  awards: { label: 'Awards', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}#aw-h` },
  documents: { label: 'Documents', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}${e.hasPolicy ? '#pol-h' : ''}` },
  faq: { label: 'Questions', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}#faq-h` },
  draws: { label: 'Draws', to: (e) => `/competitions?event=${e.eventId}` },
  results: { label: 'Results', to: (e) => `/competitions?event=${e.eventId}` },
  'medal-table': { label: 'Medal table', to: (e) => `/competitions?event=${e.eventId}` },
  live: { label: 'Live', to: () => '/live' },
  sponsors: { label: 'Sponsors', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}/sponsorship` },
  sponsorship: { label: 'Sponsorship', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}/sponsorship` },
  coaches: { label: 'Coach accreditation', to: (e) => `/national-karate-league/${encodeURIComponent(e.code)}#coaches` },
  contact: { label: 'Contact', to: () => '/contact' },
  // Not published yet: these answer 404 with a way back, until there is something real to show.
  accommodation: { label: 'Accommodation', to: null },
  travel: { label: 'Travel', to: null },
  athletes: { label: 'Athletes', to: null },
  teams: { label: 'Teams', to: null },
  media: { label: 'Media', to: null },
  volunteers: { label: 'Volunteers', to: null },
};

/** The campaign tags a short address passes on, so /nkl/2027/register?utm_source=qr is still counted. */
export function carryTags(search: URLSearchParams): string {
  const keep = new URLSearchParams();
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'ref']) {
    const v = search.get(k);
    if (v && /^[A-Za-z0-9_.-]{1,40}$/.test(v)) keep.set(k, v);
  }
  const q = keep.toString();
  return q ? `?${q}` : '';
}

export function withTags(href: string, search: URLSearchParams): string {
  const q = carryTags(search);
  if (!q) return href;
  const [path, hash] = href.split('#');
  return `${path}${path.includes('?') ? `&${q.slice(1)}` : q}${hash ? `#${hash}` : ''}`;
}

// ─── Checking the campaign's words against the record ──────────────────────

export interface Conflict { field: string; severity: 'block' | 'confirm'; message: string }

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const monthIndex = (m: string) => MONTHS.findIndex((x) => x.startsWith(m.toLowerCase().slice(0, 3)));

/** Every day-and-month a text names: "9 April", "9–11 April", "April 9", "09/04/2027". */
export function datesIn(text: string): Array<{ day: number; month: number; year: number | null; raw: string }> {
  const out: Array<{ day: number; month: number; year: number | null; raw: string }> = [];
  const t = text.replace(/(\d)(st|nd|rd|th)\b/gi, '$1');
  // 9 April 2027, 9-11 April, 9 – 11 Apr 2027
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:\\s*[–—-]\\s*(\\d{1,2}))?\\s+${MON}\\b(?:,?\\s*(20\\d\\d))?`, 'gi'))) {
    const month = monthIndex(m[3]);
    const year = m[4] ? Number(m[4]) : null;
    out.push({ day: Number(m[1]), month, year, raw: m[0] });
    if (m[2]) out.push({ day: Number(m[2]), month, year, raw: m[0] });
  }
  // April 9, 2027 / April 9-11
  for (const m of t.matchAll(new RegExp(`\\b${MON}\\s+(\\d{1,2})(?:\\s*[–—-]\\s*(\\d{1,2}))?\\b(?:,?\\s*(20\\d\\d))?`, 'gi'))) {
    const month = monthIndex(m[1]);
    const year = m[4] ? Number(m[4]) : null;
    out.push({ day: Number(m[2]), month, year, raw: m[0] });
    if (m[3]) out.push({ day: Number(m[3]), month, year, raw: m[0] });
  }
  // 09/04/2027, 9.4.2027 (day first, as written in India)
  for (const m of t.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](20\d\d)\b/g)) {
    out.push({ day: Number(m[1]), month: Number(m[2]) - 1, year: Number(m[3]), raw: m[0] });
  }
  return out.filter((d) => d.month >= 0 && d.day >= 1 && d.day <= 31);
}

/** Every amount of money a text names, in paise for rupees and cents for dollars. */
export function amountsIn(text: string): Array<{ currency: 'INR' | 'USD'; minor: number; raw: string }> {
  const out: Array<{ currency: 'INR' | 'USD'; minor: number; raw: string }> = [];
  const num = (s: string) => Math.round(Number(s.replace(/,/g, '')) * 100);
  for (const m of text.matchAll(/(?:₹|\bRs\.?|\bINR)\s?(\d[\d,]*(?:\.\d{1,2})?)\s*(lakh|lac|crore|k)?/gi)) {
    const mult = /lakh|lac/i.test(m[2] ?? '') ? 100000 : /crore/i.test(m[2] ?? '') ? 10000000 : /k/i.test(m[2] ?? '') ? 1000 : 1;
    out.push({ currency: 'INR', minor: num(m[1]) * mult, raw: m[0].trim() });
  }
  for (const m of text.matchAll(/(?:US\$|\bUSD\s?|\$)\s?(\d[\d,]*(?:\.\d{1,2})?)/gi)) out.push({ currency: 'USD', minor: num(m[1]), raw: m[0].trim() });
  return out;
}

const CITIES = [
  'Delhi', 'New Delhi', 'Mumbai', 'Kolkata', 'Chennai', 'Bengaluru', 'Bangalore', 'Hyderabad', 'Pune', 'Ahmedabad', 'Jaipur',
  'Lucknow', 'Ranchi', 'Patna', 'Bhubaneswar', 'Shillong', 'Guwahati', 'Imphal', 'Dehradun', 'Chandigarh', 'Bhopal', 'Indore',
  'Nagpur', 'Kochi', 'Thiruvananthapuram', 'Goa', 'Raipur', 'Jamshedpur', 'Bokaro', 'Dhanbad', 'Agartala', 'Aizawl', 'Kohima',
  'Itanagar', 'Gangtok', 'Siliguri', 'Varanasi', 'Surat', 'Visakhapatnam', 'Coimbatore', 'Madurai', 'Mysuru', 'Hazaribagh', 'Patratu', 'Ramgarh',
];

/** Claims the federation may make only from its own records (the brief's "do not invent" list). */
const CLAIMS: Array<[RegExp, string]> = [
  [/\bWKF\b|world karate federation/i, 'names the WKF'],
  [/olympic/i, 'names the Olympics'],
  [/government|ministry|sports authority|\bSAI\b|recogni[sz]ed by|affiliated (to|with)/i, 'states a recognition or affiliation'],
  [/sponsor(ed)? by|presented by (?!mmakf)|powered by|in association with/i, 'names a sponsor'],
  [/endorse|ambassador|celebrity|special guest|chief guest/i, 'names an endorsement or a guest'],
  [/\b\d[\d,]*\+?\s*(athletes|participants|players|teams|states|countries|academies|entries|competitors)\b/i, 'states a participation number'],
  [/prize (money|pool|fund|purse)|cash prize|worth\s*(₹|rs)/i, 'mentions prize money'],
];

/**
 * Report where the campaign's words disagree with the edition's record. A
 * "block" stops publication until the words or the record are corrected; a
 * "confirm" asks the person publishing to state they have checked it.
 */
export function factConflicts(texts: Array<{ field: string; value: string | null | undefined }>, f: EditionFacts, now: Date): Conflict[] {
  const out: Conflict[] = [];
  const phase = phaseOf(f, now);
  const known = new Set<string>();
  const add = (iso: string | null | undefined) => { if (iso) known.add(iso.slice(0, 10)); };
  if (f.start) {
    const a = new Date(`${f.start}T00:00:00Z`);
    const b = new Date(`${(f.end ?? f.start)}T00:00:00Z`);
    for (let d = a; d.getTime() <= b.getTime(); d = new Date(d.getTime() + 86400000)) add(d.toISOString());
  }
  for (const e of f.board?.windowEnds ?? []) add(e);
  add(f.board?.normalCloseOn); add(f.board?.lateCloseOn);
  if (f.registrationClosesAt) add(new Date(new Date(f.registrationClosesAt).getTime() + 5.5 * 3600000).toISOString());
  const knownDm = new Set([...known].map((iso) => `${Number(iso.slice(8, 10))}-${Number(iso.slice(5, 7)) - 1}`));
  const year = editionYear(f);
  const amountsP = new Set([...(f.board?.amountsPaise ?? []), ...f.awardPaise]);
  const amountsC = new Set(f.board?.amountsCents ?? []);

  for (const { field, value } of texts) {
    const text = (value ?? '').trim();
    if (!text) continue;
    for (const d of datesIn(text)) {
      const iso = d.year ? `${d.year}-${String(d.month + 1).padStart(2, '0')}-${String(d.day).padStart(2, '0')}` : null;
      if (iso ? !known.has(iso) : !knownDm.has(`${d.day}-${d.month}`)) {
        out.push({ field, severity: 'block', message: `“${d.raw}” is not a date on the edition’s record${f.start ? ` (it runs ${shortDateRange(f.start, f.end)})` : ' (its dates are not confirmed)'}. Correct the words, or the record first.` });
      }
    }
    for (const y of text.matchAll(/\b(20\d\d)\b/g)) {
      if (year && y[1] !== year && !(f.board?.windowEnds ?? []).some((e) => e.startsWith(y[1]))) {
        out.push({ field, severity: 'block', message: `“${y[1]}” is not the edition’s year (${year}).` });
      }
    }
    for (const a of amountsIn(text)) {
      const ok = a.currency === 'INR' ? amountsP.has(a.minor) : amountsC.has(a.minor);
      if (!ok) out.push({ field, severity: 'block', message: `“${a.raw}” is not an approved fee or published award of this edition.` });
    }
    for (const city of CITIES) {
      if (new RegExp(`\\b${city}\\b`, 'i').test(text) && !(f.city && new RegExp(`\\b${city}\\b`, 'i').test(f.city))) {
        out.push({ field, severity: 'block', message: `“${city}” is not the edition’s city${f.city ? ` (${f.city})` : ' (the city is not confirmed)'}.` });
      }
    }
    if (/\b(stadium|arena|indoor|sports complex|auditorium|convention cent(re|er))\b/i.test(text)) {
      if (!f.venue) out.push({ field, severity: 'block', message: 'It names a venue, and the edition’s venue is not confirmed.' });
      else if (!text.toLowerCase().includes(f.venue.toLowerCase())) out.push({ field, severity: 'block', message: `It names a venue other than the confirmed one (${f.venue}).` });
    }
    const reg = isRegistrationPhase(phase);
    if (!reg && /\bregist(er|ration)\s+(now|open|is open|today)\b|\benter now\b/i.test(text)) {
      out.push({ field, severity: 'block', message: `It invites registration, and the edition is “${phase ? PHASE_LABEL[phase] : f.status}”.` });
    }
    if (reg && /\bregistration\s+(is\s+)?closed\b/i.test(text)) {
      out.push({ field, severity: 'block', message: 'It says registration is closed, and the edition is open for registration.' });
    }
    if (/\bearly[- ]?bird\b|\bearly registration\b/i.test(text) && phase !== 'registration_early') {
      out.push({ field, severity: 'block', message: 'It mentions early registration, and the edition is not in its early period.' });
    }
    for (const [re, what] of CLAIMS) {
      if (re.test(text)) out.push({ field, severity: 'confirm', message: `It ${what}. Publish only what the federation’s own records support.` });
    }
  }
  return out;
}
