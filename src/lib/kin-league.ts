// The National Karate League as karate.net.in shows it (owner, 24 December 2026:
// "Make NKL 2027 prominently visible within the first screen of BOTH websites on
// desktop and mobile", with "Register as Athlete, Register a Team, Become a
// Sponsor, Coach Accreditation, Explore Championship").
//
// The league is organised by MMAKF, and its pages, registration and payments are
// on www.mmakf.in: every link goes there, with the campaign's tags, so the
// league's report (Admin → NKL campaign) can tell a visit that came from
// karate.net.in. The band's own counts are kin_* actions (src/db/campaigns.ts).
import { ctaGroups, type CampaignAction, type FlagshipView } from '@/lib/nkl-campaign';

export const LEAGUE_ORIGIN = 'https://www.mmakf.in';
/** utm_source on every link from karate.net.in to the league's site. */
export const KIN_SOURCE = 'karate.net.in';

export interface KinLeagueLink { kind: CampaignAction['kind']; label: string; href: string; track: string }

/** An address on the league's site, with the campaign's tags before any #anchor. */
export function leagueHref(path: string, tag: string): string {
  const [p, hash] = path.split('#');
  const u = new URL(p, LEAGUE_ORIGIN);
  if (u.origin !== LEAGUE_ORIGIN) throw new Error(`not the league's site: ${path}`);
  u.searchParams.set('utm_source', KIN_SOURCE);
  u.searchParams.set('utm_medium', 'referral');
  u.searchParams.set('utm_campaign', tag);
  return `${u.toString()}${hash ? `#${hash}` : ''}`;
}

const KINDS = ['register', 'team', 'explore', 'sponsor', 'coach'];
/** The count a click on the band adds: kin_click_register, …, kin_click_other. */
export const kinTrack = (a: Pick<CampaignAction, 'kind'>) => `kin_click_${KINDS.includes(a.kind) ? a.kind : 'other'}`;

/** The band's buttons and links, in the same order and with the same words as the league's own first screen. */
export function kinLeagueLinks(v: FlagshipView): { buttons: KinLeagueLink[]; links: KinLeagueLink[] } {
  const g = ctaGroups(v);
  const to = (a: CampaignAction): KinLeagueLink => ({ kind: a.kind, label: a.label, href: leagueHref(a.href, v.tag), track: kinTrack(a) });
  return { buttons: [g.primary, ...g.second].map(to), links: g.links.map(to) };
}
