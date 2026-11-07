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
import { publicFeeList, rupees, isPayableNow, type PublicFee } from '@/db/public-fees';

export const prerender = false;

const PAGES: Array<[string, string, string]> = [
  ['/courses', 'Courses', 'every course open for enrolment, online, in person or both, with its approved fee'],
  ['/fees', 'Fees and payments', 'every approved fee, payable online through Razorpay'],
  ['/training', 'Training', 'training for individuals, schools, colleges and companies'],
  ['/clubs', 'Find a club', 'affiliated clubs and dojos'],
  ['/belt-system', 'Belt system and syllabus', 'the kyu and dan grades and what each examination covers'],
  ['/kata', 'Kata library', 'the Shotokan kata, one page each'],
  ['/shotokan', 'Shotokan technical library', 'techniques, stances, kumite and terminology'],
  ['/teachers', 'Teaching faculty', 'instructors who teach through MMAKF, with verified grades'],
  ['/governance', 'Governance', 'the office bearers who govern the federation'],
  ['/directory', 'Directory', 'one search across faculty, officials, black belts, clubs, courses and fees'],
  ['/black-belts', 'Black belt register', 'dan grades awarded by the federation'],
  ['/verify', 'Verify a credential', 'check a membership ID or a grade certificate'],
  ['/competitions', 'Competitions', 'championships and how to enter'],
  ['/rankings', 'Rankings', 'athlete rankings by discipline, age and weight'],
  ['/affiliation', 'Affiliation', 'how a club, school or institution affiliates'],
  ['/registration', 'Registration', 'register with the federation'],
  ['/faq', 'FAQ', 'common questions'],
  ['/contact', 'Contact', 'the federation office'],
];

function feeLine(base: string, f: PublicFee, groupKey: string): string {
  const per = f.perMonth ? ' per month' : '';
  const where = f.action.kind === 'course' ? `${base}${f.action.href}` : `${base}/fees#${groupKey}`;
  const status = isPayableNow(f)
    ? `payable online at ${where}`
    : f.state === 'scheduled' ? `approved, takes effect on ${f.from}`
      : f.state === 'opening' ? 'approved; online payment opening soon'
        : f.state === 'proposed' ? 'proposed, not yet approved or payable'
          : f.action.kind === 'link' ? `approved; paid through ${base}${f.action.href}`
            : f.kind === 'course' ? 'approved; enrolment opens when the course is published'
              : 'approved';
  const note = f.note ? ` ${f.note}` : '';
  return `- ${f.label}: ${rupees(f.amountPaise)}${per} (${status}).${note}`;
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
