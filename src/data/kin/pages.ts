// Every public Karate India Network page, once: its path, title, description
// and section. The sitemap (src/pages/kin/sitemap.xml.ts), the search page and
// llms.txt read this list, so they can never disagree about what exists.
import { KIN_CATEGORIES, KIN_PROGRAMMES, programmePath } from './programmes';
import { KIN_CORPORATE, KIN_AFFILIATIONS, KIN_GROWTH, KIN_EDUCATION, KIN_PARTNERSHIPS } from './sections';

export interface KinPageEntry { path: string; title: string; description: string; section: string; keywords?: string }

export const KIN_STATIC_PAGES: KinPageEntry[] = [
  { path: '/', title: 'Karate India Network', description: 'Karate India. Move forward. A national institutional network for Karate learning, instructors, academies, organisations, events and development programmes.', section: 'Home' },
  { path: '/course', title: 'All programmes', description: 'Every Karate India Network programme: individual, performance, professional, educational, corporate and institutional.', section: 'Course' },
  { path: '/fees', title: 'Fees', description: 'Karate course fees and affiliation fees: monthly training, belt courses, self-defence, competition training, one-to-one coaching and seminars.', section: 'Fees', keywords: 'fee fees price prices cost charges monthly admission payment how much' },
  { path: '/corporate', title: 'Corporate', description: 'Karate, workplace self-defence, wellness, leadership, corporate sport, CSR, partnerships and sponsorship for organisations.', section: 'Corporate' },
  { path: '/corporate/enquiry', title: 'Corporate enquiry', description: 'Ask Karate India Network for a corporate programme proposal.', section: 'Corporate' },
  { path: '/affiliation', title: 'Affiliation', description: 'Affiliation with Karate India Network for individuals, athletes, instructors, coaches, academies, clubs, dojos, districts, states, schools, colleges, universities, institutions and companies.', section: 'Affiliation' },
  { path: '/launch-and-growth', title: 'Launch & Growth', description: 'Support for establishing, growing and professionalising Karate academies.', section: 'Launch & Growth' },
  { path: '/education', title: 'Education', description: 'Karate programmes for schools, colleges and universities.', section: 'Education' },
  { path: '/events', title: 'Events', description: 'Karate championships, leagues, camps, seminars and workshops.', section: 'Events' },
  { path: '/events/results', title: 'Results', description: 'Where to find official results for the events Karate India Network publishes.', section: 'Events' },
  { path: '/network', title: 'Network', description: 'The Karate India Network directory of verified, consenting athletes, instructors, academies and institutions.', section: 'Network' },
  { path: '/partnerships', title: 'Partnerships', description: 'Partnerships with Karate India Network: corporate, institutional, equipment, technology, education, healthcare, hospitality, media and more.', section: 'Partnerships' },
  { path: '/opportunities', title: 'Opportunities', description: 'Careers, instructor and coaching opportunities, internships, scholarships and volunteering with Karate India Network.', section: 'Opportunities' },
  { path: '/knowledge', title: 'Knowledge', description: 'The Karate India Network knowledge centre: fundamentals, kata, kumite, coaching, sports science and administration.', section: 'Knowledge' },
  { path: '/we', title: 'We are Karate India', description: 'Karate India Network is an institution dedicated to the development, organisation and advancement of Karate in India.', section: 'We' },
  { path: '/we/mission', title: 'Mission', description: 'The mission of Karate India Network.', section: 'We' },
  { path: '/we/principles', title: 'Principles', description: 'Respect, discipline, practice, development, responsibility, community and continuity.', section: 'We' },
  { path: '/we/our-work', title: 'Our work', description: 'Training, professional development, education, corporate and institutional development, affiliation, competition, research and community development.', section: 'We' },
  { path: '/we/contact', title: 'Contact', description: 'Contact Karate India Network.', section: 'We' },
  { path: '/search', title: 'Search', description: 'Search Karate India Network programmes, services, events and pages.', section: 'Search' },
];

export const KIN_ALL_PAGES: KinPageEntry[] = [
  ...KIN_STATIC_PAGES,
  ...KIN_CATEGORIES.map((c) => ({ path: `/course/${c.key}`, title: c.title, description: c.strap, section: 'Course' })),
  ...KIN_PROGRAMMES.map((p) => ({ path: programmePath(p), title: p.title, description: p.summary, section: 'Course', keywords: [...p.objectives, ...p.curriculum].join(' ') })),
  ...KIN_CORPORATE.map((p) => ({ path: `/corporate/${p.slug}`, title: p.title, description: p.description, section: 'Corporate', keywords: p.blocks.flatMap((b) => b.points ?? []).join(' ') })),
  ...KIN_AFFILIATIONS.map((a) => ({ path: `/affiliation/${a.key}`, title: a.title, description: a.description, section: 'Affiliation' })),
  ...KIN_GROWTH.map((g) => ({ path: `/launch-and-growth/${g.key}`, title: g.title, description: g.description, section: 'Launch & Growth', keywords: g.services.map((x) => x.t).join(' ') })),
  ...KIN_EDUCATION.map((e) => ({ path: `/education/${e.slug}`, title: e.title, description: e.description, section: 'Education' })),
  ...KIN_PARTNERSHIPS.map((p) => ({ path: `/partnerships/${p.slug}`, title: p.title, description: p.description, section: 'Partnerships' })),
];

/** Pages kept out of search engines until they carry verified content. */
export const KIN_NOINDEX = new Set(['/we/governance', '/we/people', '/search', '/knowledge']);

/** A plain relevance search over titles, descriptions and keywords. */
export function searchKin(query: string, limit = 30): KinPageEntry[] {
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
  if (!words.length) return [];
  const scored = KIN_ALL_PAGES.map((p) => {
    const title = p.title.toLowerCase();
    const desc = p.description.toLowerCase();
    const kw = (p.keywords ?? '').toLowerCase();
    let score = 0;
    for (const w of words) {
      if (title.includes(w)) score += 5;
      if (desc.includes(w)) score += 2;
      if (kw.includes(w)) score += 1;
    }
    return { p, score };
  }).filter((x) => x.score > 0);
  return scored.sort((a, b) => b.score - a.score || a.p.title.localeCompare(b.p.title)).slice(0, limit).map((x) => x.p);
}
