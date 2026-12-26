// What each KIN Global Security public page shows, as plain data: built only
// from the unit's approved words (src/lib/gsec/copy.ts), the catalogue, and
// what is recorded now (statuses, approvals, configuration). The pages and the
// administration's preview render these with src/components/kin/GsecPage.astro,
// which writes no words of its own, so a page shows nothing its approval does
// not cover (D-013).
//
// A page shows another page's words (a service's name and summary, an area of
// work, an audience) and links to it only while that page is itself public;
// otherwise the item is left out, so no published page shows unapproved words
// or links to a page that answers 404.
//
// Every page but the homepage is public only while the homepage is public too.
// The homepage carries what every page relies on: what the business is and is
// not, the note on Karate India Network's contact form and the menu entry
// (src/lib/gsec/menu.ts). So taking the homepage down takes every page down.
import {
  GSEC_AUDIENCES, GSEC_DIVISIONS, INDEXABLE_STATUSES, STATUS_INFO, divisionOf, publicServices, servicesFor, servicesIn,
  type GsecAudience, type GsecService, type GsecStatus,
} from './catalogue';
import {
  AUDIENCES, AUDIENCE_PAGE, FRAME, HOME, NOTICES, SERVICES_INDEX, SERVICE_PAGE, UNIT_HOME, UNIT_SERVICES,
  audienceUnit, disclosureLine, fill, serviceUnit, unitAudience, unitPath, unitService, unitStrings, type GsecUnit, type Linked,
} from './copy';
import type { GsecConfig } from './config';
import { countryName } from './places';
import { availableAnywhere, standingIn, type Standing } from './standing';

export interface Part { text: string; href?: string | null }
export interface Card { heading: string; href: string | null; text: string; status: { code: GsecStatus; text: string } | null; notes: string[] }
export type Block =
  | { kind: 'heading'; text: string; id?: string }
  | { kind: 'para'; parts: Part[]; tone?: 'plain' | 'note' | 'alert' | 'small' }
  | { kind: 'list'; items: string[]; tone?: 'plain' | 'never' }
  | { kind: 'cards'; cards: Card[] }
  | { kind: 'legend'; summary: string; items: Array<{ code: GsecStatus; label: string; meaning: string }> }
  | { kind: 'table'; caption: string; head: [string, string]; rows: Array<{ where: string; code: GsecStatus; text: string }> };

export interface GsecView {
  unit: GsecUnit;
  path: string;
  canonical: string;
  meta: { title: string; description: string; indexable: boolean };
  /** The breadcrumb trail after the root (Karate India Network): the brand, then this page's parents, then this page. */
  crumbs: Array<{ name: string; href: string | null }>;
  frame: { root: string; crumbsLabel: string; footer: string };
  eyebrow: string;
  title: string;
  status: { code: GsecStatus; text: string } | null;
  lead: string;
  separate: Part[];
  blocks: Block[];
  disclosure: string | null;
  approvedAt: Date | null;
}

/** The state a view reads: which pages are public, and where each service stands. */
export interface ViewState {
  cfg: GsecConfig;
  units: Map<GsecUnit, { state: string; approval: { reviewerName: string; reviewerQualification: string; approvedAt: Date } | null }>;
  availability: Map<string, Standing[]>;
}

/**
 * preview: the administration's preview of an unapproved page. Every page
 * counts as public, links are inert, and the approval line shows the words it
 * will carry with the name of the director looking at it.
 */
export interface ViewOptions { preview?: { name: string; qualification: string; date: Date } | null }

const KIN_ACCOUNT_SECURITY = '/account/security';
const KIN_COURSE = '/course';

class Ctx {
  state: ViewState;
  opts: ViewOptions;
  constructor(state: ViewState, opts: ViewOptions = {}) { this.state = state; this.opts = opts; }
  get cfg() { return this.state.cfg; }
  get preview() { return Boolean(this.opts.preview); }
  /** Public: every page in the preview; otherwise while its approval is in force and, but for the homepage, while the homepage is public. */
  live(unit: GsecUnit) {
    if (this.preview) return true;
    const published = (u: GsecUnit) => this.state.units.get(u)?.state === 'published';
    return published(unit) && (unit === UNIT_HOME || published(UNIT_HOME));
  }
  href(path: string) { return this.preview ? null : path; }
  linkTo(unit: GsecUnit, hash = '') { return this.live(unit) ? this.href(unitPath(unit, this.cfg) + hash) : null; }
  linked(l: Linked, path: string): Part[] { return [{ text: l.before }, { text: l.link, href: this.href(path) }, { text: l.after }]; }
  national(code: string) { return standingIn(this.state.availability, code, 'IN', null); }
  disclosure(unit: GsecUnit): string | null {
    // A page that also shows other pages' summaries says each is approved with its own page.
    const template = unitService(unit) ? FRAME.disclosure : FRAME.disclosureSummaries;
    if (this.opts.preview) return disclosureLine(this.opts.preview.name, this.opts.preview.qualification, this.opts.preview.date, template);
    const a = this.state.units.get(unit)?.approval;
    return this.state.units.get(unit)?.state === 'published' && a ? disclosureLine(a.reviewerName, a.reviewerQualification, a.approvedAt, template) : null;
  }
  approvedAt(unit: GsecUnit) { return this.state.units.get(unit)?.approval?.approvedAt ?? null; }
  crumbs(...rest: Array<{ name: string; href: string | null }>) {
    return [{ name: this.cfg.brand, href: rest.length ? this.linkTo(UNIT_HOME) : null }, ...rest];
  }
  base(unit: GsecUnit) {
    const path = unitPath(unit, this.cfg);
    return {
      unit, path, canonical: `${this.cfg.origin}${path}`,
      frame: { root: FRAME.root, crumbsLabel: FRAME.crumbsLabel, footer: FRAME.footer },
      eyebrow: this.cfg.brand, separate: this.linked(FRAME.separate, KIN_COURSE),
      disclosure: this.disclosure(unit), approvedAt: this.approvedAt(unit),
    };
  }
  /** A service's card, with its status in India, for an index or an audience page. */
  card(s: GsecService): Card {
    const st = this.national(s.code).status;
    return { heading: s.name, href: this.linkTo(serviceUnit(s.slug)), text: s.wouldBe, status: { code: st, text: fill(SERVICES_INDEX.statusLine, { label: STATUS_INFO[st].label, brief: STATUS_INFO[st].brief }) }, notes: [] };
  }
  /** Indexed by its status in India, the one its page states: from Planned, never at Research (D-015). */
  indexableService(s: GsecService) {
    if (s.sensitive || !s.public) return false;
    return INDEXABLE_STATUSES.includes(this.national(s.code).status);
  }
}

const para = (text: string, tone: 'plain' | 'note' | 'alert' | 'small' = 'plain'): Block => ({ kind: 'para', parts: [{ text }], tone });

// ─── The pages ─────────────────────────────────────────────────────────────

export function homeView(state: ViewState, opts: ViewOptions = {}): GsecView {
  const c = new Ctx(state, opts);
  const blocks: Block[] = [{ kind: 'para', parts: c.linked(HOME.pointer, KIN_ACCOUNT_SECURITY), tone: 'note' }];
  blocks.push({ kind: 'heading', text: HOME.standingHeading });
  blocks.push(para(c.cfg.legalEntity ? fill(HOME.entitySet, { entity: c.cfg.legalEntity }) : HOME.entityUnset));
  const anyAvailable = publicServices().some((s) => availableAnywhere(state.availability, s.code));
  if (!anyAvailable) blocks.push(para(HOME.nothingHeld));
  const offered = publicServices().filter((s) => availableAnywhere(state.availability, s.code) && c.live(serviceUnit(s.slug)));
  blocks.push(para(offered.length ? fill(HOME.offeredSome, { services: offered.map((s) => s.name).join(', ') }) : HOME.offeredNone));
  if (c.live(UNIT_SERVICES)) {
    blocks.push({ kind: 'heading', text: HOME.areasHeading });
    blocks.push({ kind: 'cards', cards: GSEC_DIVISIONS.map((d) => ({ heading: d.name, href: c.linkTo(UNIT_SERVICES, `#${d.slug}`), text: d.summary, status: null, notes: d.code === 'PRO' ? [NOTICES.psara] : [] })) });
    blocks.push({ kind: 'para', parts: [{ text: HOME.areasLink, href: c.linkTo(UNIT_SERVICES) }] });
  }
  const auds = GSEC_AUDIENCES.filter((a) => audiencePublic(state, a, opts));
  if (auds.length) {
    blocks.push({ kind: 'heading', text: HOME.audiencesHeading });
    blocks.push({ kind: 'cards', cards: auds.map((a) => ({ heading: AUDIENCES[a].title, href: c.linkTo(audienceUnit(a)), text: AUDIENCES[a].who, status: null, notes: [] })) });
  }
  blocks.push({ kind: 'heading', text: HOME.neverHeading });
  blocks.push(para(HOME.neverIntro));
  blocks.push({ kind: 'list', items: HOME.never, tone: 'never' });
  blocks.push(para(NOTICES.emergency, 'alert'));
  blocks.push({ kind: 'heading', text: HOME.requestsHeading });
  blocks.push(para(NOTICES.noRequests));
  return {
    ...c.base(UNIT_HOME), meta: { title: HOME.metaTitle, description: HOME.description, indexable: true },
    crumbs: c.crumbs(), title: HOME.title, status: null, lead: HOME.lead, blocks,
  };
}

export function servicesView(state: ViewState, opts: ViewOptions = {}): GsecView {
  const c = new Ctx(state, opts);
  const blocks: Block[] = [{
    kind: 'legend', summary: SERVICES_INDEX.legendHeading,
    items: (Object.keys(STATUS_INFO) as GsecStatus[]).map((code) => ({ code, label: STATUS_INFO[code].label, meaning: STATUS_INFO[code].meaning })),
  }];
  for (const d of GSEC_DIVISIONS) {
    blocks.push({ kind: 'heading', text: d.name, id: d.slug });
    blocks.push(para(d.summary));
    if (d.code === 'PRO') blocks.push(para(NOTICES.psara, 'note'));
    const list = servicesIn(d.code).filter((s) => c.live(serviceUnit(s.slug)));
    blocks.push(list.length ? { kind: 'cards', cards: list.map((s) => c.card(s)) } : para(SERVICES_INDEX.emptyArea, 'small'));
  }
  return {
    ...c.base(UNIT_SERVICES), meta: { title: SERVICES_INDEX.metaTitle, description: SERVICES_INDEX.description, indexable: true },
    crumbs: c.crumbs({ name: FRAME.servicesCrumb, href: null }), title: SERVICES_INDEX.title, status: null, lead: SERVICES_INDEX.lead, blocks,
  };
}

export function serviceView(state: ViewState, s: GsecService, opts: ViewOptions = {}): GsecView {
  const c = new Ctx(state, opts);
  const unit = serviceUnit(s.slug);
  const national = c.national(s.code);
  const info = STATUS_INFO[national.status];
  const offered = national.status === 'available';
  const blocks: Block[] = [];
  const elsewhere = (state.availability.get(s.code) ?? []).filter((x) => !(x.country === 'IN' && x.region === null));
  if (elsewhere.length) {
    blocks.push({
      kind: 'table', caption: SERVICE_PAGE.elsewhereCaption, head: [SERVICE_PAGE.whereHeader, SERVICE_PAGE.statusHeader],
      rows: elsewhere.map((x) => ({ where: x.region ? `${countryName(x.country)}, ${x.region}` : countryName(x.country), code: x.status, text: STATUS_INFO[x.status].label })),
    });
  }
  blocks.push({ kind: 'heading', text: SERVICE_PAGE.wouldBeHeading });
  blocks.push(para(s.wouldBe));
  blocks.push(para(fill(SERVICE_PAGE.areaLine, { division: divisionOf(s.division).name }), 'small'));
  if (s.division === 'PRO') {
    blocks.push(para(NOTICES.psara, 'note'));
    blocks.push(para(NOTICES.emergency, 'alert'));
  }
  blocks.push({ kind: 'heading', text: SERVICE_PAGE.deliveryHeading });
  blocks.push(para(s.delivery));
  blocks.push({ kind: 'heading', text: SERVICE_PAGE.needsHeading });
  blocks.push({ kind: 'list', items: s.needs });
  blocks.push({ kind: 'heading', text: SERVICE_PAGE.limitsHeading });
  blocks.push({ kind: 'list', items: s.limits });
  if (s.sensitive) {
    blocks.push(para(NOTICES.sensitive, 'note'));
    blocks.push(para(NOTICES.sensitiveNoRequests, 'alert'));
  } else {
    blocks.push(para(NOTICES.noRequests, 'small'));
  }
  const all = c.linkTo(UNIT_SERVICES);
  if (all || c.preview) blocks.push({ kind: 'para', parts: [{ text: SERVICE_PAGE.allServices, href: all }] });
  const description = offered ? fill(SERVICE_PAGE.descriptionOffered, { wouldBe: s.wouldBe })
    : fill(s.regulated ? SERVICE_PAGE.descriptionNotOfferedRegulated : SERVICE_PAGE.descriptionNotOffered, { label: info.label });
  return {
    ...c.base(unit),
    meta: { title: fill(offered ? SERVICE_PAGE.metaTitleOffered : SERVICE_PAGE.metaTitleNotOffered, { name: s.name, brand: c.cfg.brand }), description, indexable: c.indexableService(s) },
    crumbs: c.crumbs({ name: FRAME.servicesCrumb, href: c.linkTo(UNIT_SERVICES) }, { name: s.name, href: null }),
    title: s.name, status: { code: national.status, text: fill(SERVICE_PAGE.statusLine, { label: info.label, meaning: info.meaning }) }, lead: '', blocks,
  };
}

/** The services an audience page lists: public, not sensitive, and each with its own page public. */
function audienceList(c: Ctx, a: GsecAudience) {
  return servicesFor(a).filter((s) => c.live(serviceUnit(s.slug)));
}

/** An audience page is public while its words are approved and it lists at least one public service. */
export function audiencePublic(state: ViewState, a: GsecAudience, opts: ViewOptions = {}): boolean {
  const c = new Ctx(state, opts);
  return c.live(audienceUnit(a)) && audienceList(c, a).length > 0;
}

export function audienceView(state: ViewState, a: GsecAudience, opts: ViewOptions = {}): GsecView {
  const c = new Ctx(state, opts);
  const copy = AUDIENCES[a];
  const list = audienceList(c, a);
  const blocks: Block[] = [para(copy.who)];
  if (copy.disclaimer) blocks.push(para(copy.disclaimer, 'note'));
  if (a === 'individuals' || a === 'families') blocks.push(para(NOTICES.emergency, 'alert'));
  blocks.push({ kind: 'heading', text: AUDIENCE_PAGE.listHeading });
  blocks.push({ kind: 'cards', cards: list.map((s) => c.card(s)) });
  blocks.push(para(NOTICES.noRequests, 'small'));
  const all = c.linkTo(UNIT_SERVICES);
  if (all || c.preview) blocks.push({ kind: 'para', parts: [{ text: AUDIENCE_PAGE.allServices, href: all }] });
  const indexable = list.some((s) => c.indexableService(s)) && (a !== 'government' || Boolean(c.cfg.legalEntity));
  return {
    ...c.base(audienceUnit(a)), meta: { title: copy.metaTitle, description: copy.description, indexable },
    crumbs: c.crumbs({ name: copy.title, href: null }), title: copy.title, status: null, lead: copy.lead, blocks,
  };
}

/** The view of any unit, for the administration's preview and review. */
export function unitView(state: ViewState, unit: GsecUnit, opts: ViewOptions = {}): GsecView {
  if (unit === UNIT_HOME) return homeView(state, opts);
  if (unit === UNIT_SERVICES) return servicesView(state, opts);
  const s = unitService(unit);
  if (s) return serviceView(state, s, opts);
  const a = unitAudience(unit);
  if (a) return audienceView(state, a, opts);
  throw new Error(`Not a security page: ${unit}`);
}

/** Is a unit's page public now? The page answers 404 otherwise. */
export function unitPublic(state: ViewState, unit: GsecUnit): boolean {
  const a = unitAudience(unit);
  if (a) return audiencePublic(state, a);
  return new Ctx(state).live(unit);
}

/** Every public, indexable page, with the date its words were approved: the security sitemap. */
export function sitemapEntries(state: ViewState): Array<{ loc: string; lastmod: Date | null }> {
  const out: Array<{ loc: string; lastmod: Date | null }> = [];
  for (const unit of state.units.keys()) {
    if (!unitPublic(state, unit)) continue;
    const v = unitView(state, unit);
    if (v.meta.indexable) out.push({ loc: v.canonical, lastmod: v.approvedAt });
  }
  return out;
}

/**
 * Karate India Network's layout props for a security page: the layout's
 * security variant with the page's own title, canonical address, site name and
 * footer note, and a breadcrumb trail (for its JSON-LD) that names only the
 * levels that are public, and the page itself.
 */
export function layoutOf(view: GsecView) {
  const last = view.crumbs.length - 1;
  return {
    title: view.meta.title, description: view.meta.description, path: view.path, noindex: !view.meta.indexable,
    breadcrumbs: view.crumbs.flatMap((c, i) => (i === last ? [{ name: c.name, url: view.path }] : c.href ? [{ name: c.name, url: c.href }] : [])),
    variant: 'security' as const,
    security: { canonical: view.canonical, siteName: view.eyebrow, crumbRoot: view.frame.root, footer: view.frame.footer },
  };
}

const xmlEsc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The security sitemap's XML (src/pages/kin/security-sitemap.xml.ts): each page, and the day its words were approved. */
export function renderSecuritySitemap(entries: Array<{ loc: string; lastmod: Date | null }>): string {
  const urls = entries.map((e) => `  <url><loc>${xmlEsc(e.loc)}</loc>${e.lastmod ? `<lastmod>${e.lastmod.toISOString().slice(0, 10)}</lastmod>` : ''}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `${u}\n`).join('')}</urlset>\n`;
}

/** Codes, slugs and keys in a unit's content: they name things, and are not words a page shows. */
const IDENTIFIER = /^(?:[a-z0-9]+(?:[:_-][a-z0-9]+)*|[A-Z]{2,4}(?:-[A-Z]+)?)$/;
const reEsc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The words a unit's approval covers that the review has not shown: wording
 * kept for another status, place or setting. The review lists them under the
 * preview, so a director reads every word before approving (D-015). A template
 * counts as shown when a shown string is that template filled in.
 */
export function wordsNotShown(unit: GsecUnit, shown: string[], cfg: GsecConfig): string[] {
  const exact = new Set(shown);
  const out: string[] = [];
  for (const t of new Set(unitStrings(unit, cfg))) {
    if (exact.has(t) || IDENTIFIER.test(t)) continue;
    if (/\{\w+\}/.test(t)) {
      const re = new RegExp(`^${t.split(/\{\w+\}/).map(reEsc).join('[\\s\\S]+?')}$`);
      if (shown.some((x) => re.test(x))) continue;
    }
    out.push(t);
  }
  return out;
}

/** Every string a view shows, for tests and the review. */
export function viewStrings(v: GsecView): string[] {
  const out = [v.meta.title, v.meta.description, v.eyebrow, v.title, v.lead, v.frame.root, v.frame.crumbsLabel, v.frame.footer, ...v.crumbs.map((c) => c.name), ...v.separate.map((p) => p.text)];
  if (v.status) out.push(v.status.text);
  if (v.disclosure) out.push(v.disclosure);
  for (const b of v.blocks) {
    if (b.kind === 'heading') out.push(b.text);
    else if (b.kind === 'para') out.push(...b.parts.map((p) => p.text));
    else if (b.kind === 'list') out.push(...b.items);
    else if (b.kind === 'cards') for (const card of b.cards) out.push(card.heading, card.text, ...(card.status ? [card.status.text] : []), ...card.notes);
    else if (b.kind === 'legend') out.push(b.summary, ...b.items.flatMap((i) => [i.label, i.meaning]));
    else if (b.kind === 'table') out.push(b.caption, ...b.head, ...b.rows.flatMap((r) => [r.where, r.text]));
  }
  return out.filter(Boolean);
}
