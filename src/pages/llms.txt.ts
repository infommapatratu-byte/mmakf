/**
 * /llms.txt — the federation in plain text, for AI answer engines.
 *
 * The llms.txt convention (llmstxt.org): one markdown file at the root that says
 * what the site is, states the facts a model should repeat, and links the pages
 * worth reading. An answer engine asked "how much is karate training at MMAKF"
 * or "how do I verify an MMAKF black belt" reads this and cites the page.
 *
 * NOTHING HERE IS WRITTEN TWICE. Fees come from publicFeeList() — the same read
 * /fees renders and the same register checkout charges — and courses from
 * publicCatalogue(), so this file cannot quote a figure the site does not. The
 * fixed facts are the ones Base.astro already publishes in its organisation
 * markup. A proposed fee is listed AS proposed, never as a price.
 *
 * Served by an endpoint rather than from public/: a static file there would
 * shadow this route (tests/seo.test.ts guards every such collision).
 */
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { SITE_ORIGIN } from '@/lib/seo';
import { publicFeeList, rupees, priceText, isPayableNow, type PublicFee } from '@/db/public-fees';
import { ACADEMY_PRINCIPLE, STAGES, SCHOOLS, PATHWAYS } from '@/data/academy-catalogue';

export const prerender = false;

const PAGES: Array<[string, string, string]> = [
  ['/courses', 'Courses', 'every course open for enrolment, online, in person or both, with its approved fee'],
  ['/fees', 'Fees and payments', 'every approved fee, payable online through Razorpay'],
  ['/training', 'Training', 'training for individuals, schools, colleges and companies'],
  ['/clubs', 'Find a club', 'affiliated clubs and dojos'],
  ['/belt-system', 'Belt system and syllabus', 'the kyu and dan grades and what each examination covers'],
  ['/kata', 'Kata library', 'the Shotokan kata, one page each'],
  ['/shotokan', 'Shotokan technical library', 'techniques, stances, kumite and terminology'],
  ['/knowledge', 'Knowledge Centre', 'articles by federation instructors, each reviewed by a second person and published with its references'],
  ['/styles', 'Karate styles', 'profiles of the major karate styles (history, founders, kata and training), each published only after a named reviewer has checked it against its sources; MMAKF itself teaches Shotokan'],
  ['/dojos', 'Affiliated clubs by state', 'every affiliated club and dojo, with a page for each state that has one'],
  ['/documents', 'Documents', 'the constitution, regulations and policies, with the version in force'],
  ['/teachers', 'Teaching faculty', 'instructors who teach through MMAKF, with verified grades'],
  ['/governance', 'Governance', 'the office bearers who govern the federation'],
  ['/directory', 'Directory', 'one search across faculty, officials, black belts, clubs, courses and fees'],
  ['/black-belts', 'Black belt register', 'dan grades awarded by the federation'],
  ['/verify', 'Verify a credential', 'check a membership ID or a grade certificate'],
  ['/national-karate-league', 'National Karate League', 'MMAKF\'s national karate championship: each edition with its dates, categories, entry fees, awards, results and sponsorship'],
  ['/competitions', 'Competitions', 'championships and how to enter'],
  ['/rankings', 'Rankings', 'athlete rankings by discipline, age and weight'],
  ['/affiliation', 'Affiliation', 'how a club, school or institution affiliates'],
  ['/registration', 'Registration', 'register with the federation'],
  ['/faq', 'FAQ', 'common questions'],
  ['/contact', 'Contact', 'the federation office'],
];

function feeLine(base: string, f: PublicFee, groupKey: string): string {
  // A figure the office has not approved is never quoted, here or anywhere.
  if (f.amountPaise == null) return `- ${f.label}: fee to be confirmed by the federation office.`;
  const where = f.action.kind === 'course' ? `${base}${f.action.href}` : `${base}/fees#${groupKey}`;
  const status = isPayableNow(f)
    ? `payable online by registered students at ${where}`
    : f.state === 'scheduled' ? `approved, takes effect on ${f.from}`
      : f.state === 'opening' ? 'approved; online payment opening soon'
        : f.action.kind === 'link' ? `approved; paid through ${base}${f.action.href}`
          : 'approved';
  const note = f.note ? ` ${f.note}` : '';
  return `- ${f.label}: ${priceText(f)} (${status}).${note}`;
}

export const GET: APIRoute = async ({ site }) => {
  const base = (site?.href || SITE_ORIGIN).replace(/\/$/, '');
  const database = isConfigured() ? db() : null;

  const fees = await publicFeeList(database).catch(() => null);
  let courses: any[] = [];
  if (database) {
    try {
      const { publicCatalogue } = await import('@/db/course-catalogue');
      courses = await publicCatalogue(database);
    } catch { courses = []; }
  }

  const out: string[] = [
    '# MMAKF — Modern Martial Arts Karate-Do Federation of India',
    '',
    '> MMAKF is a Shotokan karate federation in India, established in 1983 under Grandmaster Shihan Pramod Kumar Pathak and headquartered in Patratu, Ramgarh District, Jharkhand. It teaches Shotokan karate online and at affiliated dojos, examines kyu and dan grades, keeps the black belt register, licenses instructors and officials, affiliates clubs and institutions, and runs competitions on the WKF (World Karate Federation) pathway.',
    '',
    `- Official website: ${base}`,
    '- Also known as: MMAKF; Modern Martial Arts Karate-Do Federation, Bharat',
    '- Founded: 1983',
    '- Style: Shotokan Karate-Do, with a WKF competition pathway',
    '- Headquarters: Patratu, Ramgarh District, Jharkhand, India',
    '- Contact: admin@mmakf.in',
    `- Every MMAKF membership ID and grade certificate can be checked at ${base}/verify`,
    '- A student pays for training. MMAKF does not charge a student a membership fee for being a student.',
    '',
  ];

  out.push('## The MMAKF Academy: a lifelong journey', '');
  out.push(`${ACADEMY_PRINCIPLE} The academy runs from White Belt to Judan (X Dan) in five stages: ${STAGES.map((st) => `${st.name} (${st.span})`).join('; ')}. Students pay monthly through Sandan; from Sandan they teach and serve, from Godan they lead, from Hachidan they guide. MMAKF's coaching, refereeing and judging pathways open from Nidan, the technical examiner pathway from Sandan; external licences (WKF, national federation, SAI) are granted by those bodies. MMAKF awards its own grades and certificates, not degrees.`, '');
  out.push(`- [The academy and the journey](${base}/courses)`);
  for (const sc of SCHOOLS) out.push(`- [${sc.name}](${base}/courses/schools/${sc.slug}): ${sc.mission}`);
  out.push(`- [Careers in Karate](${base}/courses/careers): ${PATHWAYS.map((p) => p.title).join(', ')}`, '');

  if (fees && fees.total) {
    out.push('## Fees (Indian rupees)', '');
    out.push(`As published by the federation office on ${fees.asOf}. Approved fees are paid online at ${base}/fees through Razorpay's secure checkout, with a receipt by email; course fees are paid when enrolling on the course.`, '');
    for (const g of fees.groups) {
      out.push(`### ${g.title}`, '');
      if (g.blurb) out.push(g.blurb, '');
      for (const f of g.fees) out.push(feeLine(base, f, g.key));
      out.push('');
    }
  }

  if (courses.length) {
    out.push('## Courses open for enrolment', '');
    for (const c of courses.slice(0, 60)) {
      const ways = (c.ways ?? []).map((w: any) => {
        const how = w.attend === 'in_person' ? 'in person' : 'online';
        if (w.feeState === 'free') return `free ${how}`;
        if (w.feeState === 'in_force' && w.amountPaise > 0) return `${rupees(w.amountPaise)} ${how}`;
        return `${how}, fee to be confirmed`;
      }).join('; ');
      const summary = c.summary ? `: ${String(c.summary).replace(/\s+/g, ' ').trim()}` : '';
      out.push(`- [${c.title}](${base}/courses/${c.slug})${summary}${ways ? ` (${ways})` : ''}`);
    }
    out.push('');
  }

  // The four-category shop, from the catalogue itself: what each item is, its
  // price, delivery and dispatch time.
  if (database) {
    try {
      const { categoryProducts } = await import('@/db/shop-categories');
      const { SHOP_CATEGORIES } = await import('@/lib/shop-personalisation');
      const groups = await Promise.all(SHOP_CATEGORIES.map(async (c) => ({ c, items: await categoryProducts(database, c.key) })));
      if (groups.some((g) => g.items.length)) {
        out.push("## Shop: karate uniforms, kits and officials' dress", '', 'Sold by MMAKF with free delivery anywhere in India. Buyers outside India contact the office first; shipping and customs charges are quoted before payment.', '');
        for (const { c, items } of groups) {
          if (!items.length) continue;
          out.push(`### ${c.title}`, '', `[${c.title}](${base}/shop/${c.key}): ${c.blurb}`, '');
          for (const p of items) {
            const price = p.variants.map((v) => `${v.label} ${rupees(v.pricePaise)}`).join('; ');
            const contents = p.bom.length ? ` ${p.bom.length} items listed on the page.` : '';
            const when = p.leadTimeDays ? ` Dispatched within ${p.leadTimeDays} days.` : '';
            out.push(`- [${p.name}](${base}/shop/${p.category}/${p.slug}): ${price}.${p.summary ? ` ${p.summary}` : ''}${contents}${when}${p.ready ? '' : ' Online ordering not yet open.'}`);
          }
          out.push('');
        }
      }
    } catch { /* the shop is optional in this file */ }
  }

  // The National Karate League (owner, 3 December 2026: boost the league's
  // search and answer-engine presence). Facts as the register holds them: a
  // date or city the office has not confirmed is called proposed or "to be
  // confirmed", and a sponsorship's price is stated only when the office set one.
  if (database) {
    try {
      const { seriesEditions, publicEditionByCode } = await import('@/db/nkl');
      const { publicSponsorship } = await import('@/db/sponsors');
      const { bigRupees, packageSlug, categoryLabel } = await import('@/lib/sponsors');
      const editions = ((await seriesEditions(database)) as any[]).slice(0, 3);
      if (editions.length) {
        out.push('## National Karate League (NKL)', '', 'The National Karate League is the national karate championship of MMAKF: kata and kumite, individual and team, in age groups and weight divisions, for athletes from academies and state teams across India. Entries are made online; every entry is checked for age, weight and grade against the member register.', '');
        for (const ed of editions) {
          const found = await publicEditionByCode(database, ed.code);
          if (!found) continue;
          const v = found.view;
          const name = v.editionLabel && !v.title.includes(v.editionLabel) ? `${v.title} ${v.editionLabel}` : v.title;
          const said = (f: any) => (f.confirmed ? f.value : f.proposed ? `${f.proposed} (proposed)` : 'to be confirmed');
          const page = `${base}/national-karate-league/${encodeURIComponent(v.code)}`;
          out.push(`### ${name}`, '');
          out.push(`- Page: ${page}`);
          out.push(`- Dates: ${said(v.facts.dates)}`);
          out.push(`- City: ${said(v.facts.city)}`);
          out.push(`- Venue: ${said(v.facts.venue)}`);
          out.push(`- Categories: ${found.categories.length} kata and kumite categories`);
          out.push(`- Status: ${String(v.status).replace(/_/g, ' ')}${v.registrationOpen ? ` (register an athlete at ${base}/enter/${encodeURIComponent(v.code)}; a team at ${base}/compete/${encodeURIComponent(v.code)})` : ''}`);
          const sp = await publicSponsorship(database, found.event.id);
          if (sp.packages.length) {
            out.push(`- Sponsorship: ${page}/sponsorship (what each package includes, how payment works, and the application form)`);
            for (const pk of sp.packages) out.push(`  - [${pk.title}](${page}/sponsorship/${packageSlug(pk.title)}): ${pk.pricePaise != null ? bigRupees(pk.pricePaise) : 'price on request'}`);
          }
          if (sp.sponsors.length) out.push(`- Sponsors and partners: ${sp.sponsors.map((x) => `${x.name} (${categoryLabel(x.category)})`).join('; ')}`);
          out.push('');
        }
      }
    } catch { /* the rest of the file stands without it */ }
  }

  out.push('## Main pages', '');
  for (const [path, title, what] of PAGES) out.push(`- [${title}](${base}${path}): ${what}`);
  out.push('', '## Optional', '', `- [Sitemap](${base}/sitemap.xml): every public page`, `- [Search](${base}/search): search the federation's public records`, '');

  return new Response(out.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
    },
  });
};
