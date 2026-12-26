// Karate India Network's robots.txt, sitemap and llms.txt (served by
// src/pages/kin/robots.txt.ts, sitemap.xml.ts and llms.txt.ts). All three are
// built from the same in-memory page lists the site's search uses
// (src/data/kin/pages.ts): no database query, so a crawler costs nothing.
// They state only what the site states: no counts or recognitions, and for fees
// the address of the Fees page, which reads them live, never a copied figure.
import { KIN, KIN_ORIGIN } from '@/lib/kin';
import { gsecConfig, gsecPath } from '@/lib/gsec/config';
import { KIN_ALL_PAGES, KIN_NOINDEX } from '@/data/kin/pages';
import { KIN_CATEGORIES, programmesIn } from '@/data/kin/programmes';
import { KIN_CORPORATE, KIN_AFFILIATIONS, KIN_GROWTH, KIN_EDUCATION, KIN_PARTNERSHIPS } from '@/data/kin/sections';

export function renderKinRobots(): string {
  // KIN Global Security: its administration is kept out (/admin above does not
  // cover it). The administration's pages are files at /security/admin on this
  // host whatever the configuration says (src/pages/kin/security/admin), so that
  // line is always written, with the configured address too if it differs. While
  // its public pages live on this site (src/lib/gsec/config.ts) they are listed
  // in a sitemap of their own. Nothing else of it is disallowed: its unpublished
  // pages answer 404 and its sensitive ones carry noindex (P15).
  const gsec = gsecConfig();
  const gsecHere = gsec.origin === KIN_ORIGIN && gsec.basePath !== '';
  const gsecAdmin = gsecHere ? gsecPath('/admin', gsec) : null;
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /sign-in',
    'Disallow: /recover',
    'Disallow: /search',
    'Disallow: /api/',
    'Disallow: /security/admin',
    ...(gsecAdmin && gsecAdmin !== '/security/admin' ? [`Disallow: ${gsecAdmin}`] : []),
    '',
    `Sitemap: ${KIN_ORIGIN}/sitemap.xml`,
    ...(gsecHere ? [`Sitemap: ${KIN_ORIGIN}/security-sitemap.xml`] : []),
    '',
  ].join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function kinSitemapPaths(): string[] {
  const seen = new Set<string>();
  for (const p of KIN_ALL_PAGES) if (!KIN_NOINDEX.has(p.path)) seen.add(p.path);
  return [...seen];
}

export function renderKinSitemap(): string {
  const urls = kinSitemapPaths().map((path) => `  <url><loc>${esc(KIN_ORIGIN + (path === '/' ? '/' : path))}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

export function renderKinLlms(): string {
  const u = (p: string) => `${KIN_ORIGIN}${p}`;
  const lines: string[] = [
    `# ${KIN.name}`,
    '',
    `> ${KIN.positioning}`,
    '',
    `${KIN.headline} ${KIN.principle}`,
    '',
    `Approved fees for programmes and affiliation are listed at ${u('/fees')} and on each programme's own page. Programmes for schools, companies and institutions are quoted for the organisation. Programme durations and any certification are published once approved; where a page does not state them, they have not been approved yet. Karate India Network does not claim government recognition or statutory status.`,
    '',
    '## Programmes',
    '',
    ...KIN_CATEGORIES.map((c) => `- [${c.title}](${u(`/course/${c.key}`)}): ${c.strap}. ${programmesIn(c.key).length} programmes.`),
    '',
    '## Corporate division',
    '',
    ...KIN_CORPORATE.map((p) => `- [${p.title}](${u(`/corporate/${p.slug}`)}): ${p.description}`),
    '',
    '## Affiliation',
    '',
    ...KIN_AFFILIATIONS.map((a) => `- [${a.title}](${u(`/affiliation/${a.key}`)}): ${a.description}`),
    '',
    '## Launch & Growth (academy development)',
    '',
    ...KIN_GROWTH.map((g) => `- [${g.title}](${u(`/launch-and-growth/${g.key}`)}): ${g.description}`),
    '',
    '## Education',
    '',
    ...KIN_EDUCATION.map((e) => `- [${e.title}](${u(`/education/${e.slug}`)}): ${e.description}`),
    '',
    '## Partnerships',
    '',
    ...KIN_PARTNERSHIPS.map((p) => `- [${p.title}](${u(`/partnerships/${p.slug}`)}): ${p.description}`),
    '',
    '## Championship',
    '',
    '- [National Karate League](https://www.mmakf.in/national-karate-league): the national karate championship, Organised by MMAKF. Athlete and team entries, sponsorship and coach accreditation are on that site.',
    '',
    '## More',
    '',
    `- [Events](${u('/events')}): confirmed Karate events only.`,
    `- [Network directory](${u('/network')}): verified people and organisations who asked to be listed.`,
    `- [Opportunities](${u('/opportunities')}): listed once approved.`,
    `- [We are Karate India](${u('/we')})`,
    `- [Contact](${u('/we/contact')}): ${KIN.email}`,
    '',
  ];
  return lines.join('\n');
}
