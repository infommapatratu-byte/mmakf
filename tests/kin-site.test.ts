// Karate India Network on karate.net.in (owner's specification, 3 December
// 2026): its own site in the same deployment, never a redirect to MMAKF, never
// MMAKF's branding, its own roles, its own enquiries desk, its own sitemap.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { isKinHost, kinRewrite, kinPublicPath, kinRedirectFromMmakf, KIN_ORIGIN } from '../src/lib/kin';
import { canAnywhere, canGrantRole, ROLES, type Principal } from '../src/lib/rbac';
import { classifyRoute } from '../src/lib/seo';
import { renderKinRobots, renderKinSitemap, kinSitemapPaths, renderKinLlms } from '../src/lib/kin-seo';
import { KIN_CATEGORIES, KIN_PROGRAMMES, programmePath, programmeBy } from '../src/data/kin/programmes';
import { KIN_CORPORATE, KIN_EDUCATION, KIN_PARTNERSHIPS } from '../src/data/kin/sections';
import { KIN_NAV } from '../src/data/kin/site';
import { KIN_NOINDEX, searchKin } from '../src/data/kin/pages';
import { submitKinEnquiry, deskKinEnquiries, updateKinEnquiry, newKinEnquiryCount, KinEnquiryError } from '../src/db/kin-enquiries';

const who = (role: string, userId = 1): Principal => ({ userId, label: role, bindings: [{ role: role as any, scopeType: 'national', scopeId: null }] });

describe('routing: karate.net.in is its own site', () => {
  it('recognises the KIN hosts and nothing else', () => {
    for (const h of ['karate.net.in', 'www.karate.net.in', 'WWW.KARATE.NET.IN', 'www.karate.net.in:443', 'kin.localhost']) expect(isKinHost(h)).toBe(true);
    for (const h of ['www.mmakf.in', 'mmakf.in', 'karate.net.in.evil.test', 'evilkarate.net.in', '', null]) expect(isKinHost(h as any)).toBe(false);
  });

  it('rewrites page paths into the route group, and leaves the API, assets and static files alone', () => {
    expect(kinRewrite('/')).toBe('/kin');
    expect(kinRewrite('/course/individual')).toBe('/kin/course/individual');
    expect(kinRewrite('/robots.txt')).toBe('/kin/robots.txt');
    expect(kinRewrite('/sitemap.xml')).toBe('/kin/sitemap.xml');
    expect(kinRewrite('/llms.txt')).toBe('/kin/llms.txt');
    expect(kinRewrite('/kin/course')).toBeNull();
    expect(kinRewrite('/api/auth/login')).toBeNull();
    expect(kinRewrite('/_astro/x.js')).toBeNull();
    expect(kinRewrite('/media/kin/k-logo.png')).toBeNull();
  });

  it('maps internal paths back to public ones', () => {
    expect(kinPublicPath('/kin')).toBe('/');
    expect(kinPublicPath('/kin/we/contact')).toBe('/we/contact');
    expect(kinRedirectFromMmakf('/kin/course', '?a=1')).toBe(`${KIN_ORIGIN}/course?a=1`);
  });

  it('the middleware no longer sends karate.net.in to MMAKF, and keeps each institution under its own name', () => {
    const mw = readFileSync('src/middleware.ts', 'utf8');
    expect(mw).toContain('const kin = isKinHost(forwardedHost);');
    expect(mw).toContain("const surface = kin ? 'public' : surfaceForHost(publicHost);");
    expect(mw).toContain('const target = kin ? kinRewrite(url.pathname) : rewriteTarget(surface, url.pathname);');
    // /kin/** on an MMAKF host goes to KIN; a typed /kin/** on KIN goes to its public path.
    expect(mw).toContain('kinRedirectFromMmakf(url.pathname, url.search)');
    expect(mw).toContain('if (kin && !context.locals.kinRouted && (url.pathname === KIN_PREFIX');
    expect(mw).not.toContain('context.originPathname');
    expect(readFileSync('src/lib/domains.ts', 'utf8')).toContain('export const ALIAS_HOSTS = new Set<string>([]);');
  });

  it('signing in and forms are accepted from karate.net.in', () => {
    const origin = readFileSync('src/lib/origin.ts', 'utf8');
    expect(origin).toContain("'karate.net.in'");
    expect(origin).toContain("'www.karate.net.in'");
    expect(readFileSync('astro.config.mjs', 'utf8')).toContain("hostname: 'karate.net.in'");
  });
});

describe('no MMAKF branding on KIN pages', () => {
  const sources: string[] = [];
  const walk = (dir: string) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.astro')) sources.push(p); } };
  beforeAll(() => { walk('src/pages/kin'); walk('src/components/kin'); sources.push('src/layouts/KinLayout.astro'); });

  it('no KIN page uses the MMAKF layout or stylesheet', () => {
    for (const f of sources) {
      const t = readFileSync(f, 'utf8');
      expect(t, f).not.toContain('layouts/Base.astro');
      expect(t, f).not.toContain('AdminShell');
      expect(t, f).not.toContain("styles/admin.css");
      expect(t, f).not.toContain('/brand/');
    }
  });

  it('MMAKF is named only where an event it organises is credited', () => {
    for (const f of sources) {
      const lines = readFileSync(f, 'utf8').split('\n').filter((l) => /MMAKF/.test(l) && !l.trim().startsWith('//'));
      for (const l of lines) expect(l, f).toMatch(/Organised by MMAKF|organised by MMAKF|An MMAKF role alone/);
    }
  });
});

describe('roles: MMAKF administration gives no KIN access', () => {
  it('KIN_ADMIN and KIN_STAFF exist; only they and SUPER_ADMIN hold kin:*', () => {
    expect(ROLES).toContain('KIN_ADMIN');
    expect(ROLES).toContain('KIN_STAFF');
    for (const r of ROLES) {
      const read = canAnywhere(who(r), 'kin:read'), write = canAnywhere(who(r), 'kin:write');
      if (r === 'SUPER_ADMIN' || r === 'KIN_ADMIN') { expect(read, r).toBe(true); expect(write, r).toBe(true); }
      else if (r === 'KIN_STAFF') { expect(read, r).toBe(true); expect(write, r).toBe(false); }
      else { expect(read, r).toBe(false); expect(write, r).toBe(false); }
    }
  });

  it('a federation administrator cannot confer a KIN role; a super administrator can', () => {
    const national = { scopeType: 'national' as const, scopeId: null };
    expect(canGrantRole(who('FEDERATION_ADMIN'), 'KIN_ADMIN' as any, national)).toBe(false);
    expect(canGrantRole(who('FEDERATION_ADMIN'), 'KIN_STAFF' as any, national)).toBe(false);
    expect(canGrantRole(who('SUPER_ADMIN'), 'KIN_ADMIN' as any, national)).toBe(true);
  });

  it('a KIN administrator holds nothing of MMAKF', () => {
    for (const a of ['person:read', 'finance:read', 'competition:read', 'role:grant'] as const) expect(canAnywhere(who('KIN_ADMIN'), a as any)).toBe(false);
  });
});

describe('content: nothing unapproved is stated', () => {
  const data = ['src/data/kin/programmes.ts', 'src/data/kin/sections.ts', 'src/data/kin/site.ts', 'src/data/kin/pages.ts', 'src/lib/kin.ts']
    .map((f) => [f, readFileSync(f, 'utf8')] as const);

  it('no amount or duration is written in the content: fees come from the register, by code', () => {
    for (const [f, t] of data) {
      expect(t, f).not.toMatch(/₹|Rs\.? ?\d|INR ?\d|\d+ (weeks|months|hours)\b/i);
    }
  });

  it('no recognition, accreditation or statutory claim is made', () => {
    for (const [f, raw] of data) {
      // Comments and the explicit disclaimer ("does not claim government recognition…") are not claims.
      const t = raw.replace(/^\s*\/\/.*$/gm, '').replace(/does not claim government recognition[^.']*/g, '');
      expect(t, f).not.toMatch(/recogni[sz]ed by|affiliated with|WKF|IOC\b|IWGA|accredited by|government[- ]recogni|statutory body/i);
    }
  });

  it('every programme is reachable and unique, and every related link names a real programme', () => {
    const paths = KIN_PROGRAMMES.map(programmePath);
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of KIN_PROGRAMMES) expect(KIN_CATEGORIES.some((c) => c.key === p.category), p.slug).toBe(true);
    for (const page of [...KIN_CORPORATE, ...KIN_EDUCATION, ...KIN_PARTNERSHIPS]) {
      for (const r of page.related ?? []) expect(paths, `${page.slug} → ${r}`).toContain(r);
    }
  });

  it('every programme family in the menu exists', () => {
    const courseLinks = KIN_NAV.flatMap((n) => [n.href, ...(n.links ?? []).map((l) => l.href)]).filter((h) => /^\/course\/[^/]+$/.test(h));
    expect(courseLinks.length).toBeGreaterThan(3);
    for (const h of courseLinks) expect(KIN_CATEGORIES.some((c) => `/course/${c.key}` === h), h).toBe(true);
  });

  it('search finds programmes by what they teach', () => {
    expect(searchKin('kata').length).toBeGreaterThan(0);
    expect(searchKin('corporate').some((r) => r.path.startsWith('/corporate'))).toBe(true);
    expect(searchKin('zzzz-nothing')).toEqual([]);
  });
});

describe('SEO: KIN has its own sitemap, robots and llms.txt', () => {
  it('the sitemap lists every indexable KIN page on www.karate.net.in, and nothing kept out', () => {
    const xml = renderKinSitemap();
    const paths = kinSitemapPaths();
    expect(paths).toContain('/');
    expect(paths).toContain('/course');
    for (const p of KIN_PROGRAMMES) expect(paths).toContain(programmePath(p));
    for (const p of KIN_NOINDEX) expect(paths).not.toContain(p);
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs.length).toBe(paths.length);
    for (const l of locs) expect(l.startsWith(`${KIN_ORIGIN}/`) || l === `${KIN_ORIGIN}/`).toBe(true);
    expect(xml).not.toContain('mmakf');
  });

  it('a price for search engines is written from whole paise, never by division', async () => {
    const { kinOffer } = await import('../src/lib/kin-fees');
    const offer = kinOffer({ label: 'Karate Foundation', amountPaise: 150_000, perMonth: true }, 'https://www.karate.net.in/fees');
    expect(offer.price).toBe('1500.00');
    expect(offer.priceSpecification).toMatchObject({ price: '1500.00', unitCode: 'MON' });
    expect(kinOffer({ label: 'x', amountPaise: 150_050, perMonth: false }, 'u').price).toBe('1500.50');
    expect(readFileSync('src/lib/kin-fees.ts', 'utf8')).not.toMatch(/amountPaise\s*\//);
  });

  it('what a KIN page marks hidden stays hidden', () => {
    // .k-field and .k-form set display:grid, which beats the browser's [hidden]
    // rule, so the sign-in page asked everyone for a "New password" as well.
    expect(readFileSync('src/styles/kin.css', 'utf8')).toMatch(/^\[hidden\] \{ display: none !important; \}$/m);
  });

  it('robots.txt names the KIN sitemap and never disallows the site', () => {
    const r = renderKinRobots();
    expect(r).toContain(`Sitemap: ${KIN_ORIGIN}/sitemap.xml`);
    expect(r).not.toMatch(/^Disallow: \/$/m);
    for (const p of ['/admin', '/sign-in', '/recover']) expect(r).toContain(`Disallow: ${p}\n`);
    expect(kinSitemapPaths()).not.toContain('/recover');
  });

  it('llms.txt points to the Fees page, and copies no figure and claims no recognition', () => {
    const t = renderKinLlms();
    expect(t.startsWith('# Karate India Network')).toBe(true);
    expect(t).toContain(`${KIN_ORIGIN}/fees`);
    expect(t).not.toMatch(/₹|recogni[sz]ed by|WKF/);
    // The championship is named for answer engines, credited as the rule allows, linked to the league's site.
    expect(t).toContain('## Championship');
    expect(t).toContain('[National Karate League](https://www.mmakf.in/national-karate-league): the national karate championship, Organised by MMAKF.');
    for (const l of t.split('\n').filter((x) => /MMAKF/.test(x))) expect(l).toMatch(/Organised by MMAKF/);
  });

  it('MMAKF\'s own sitemap policy keeps /kin out of MMAKF\'s sitemap', () => {
    expect(classifyRoute('/kin').kind).toBe('excluded');
    expect(classifyRoute('/kin/course/[category]/[slug]').kind).toBe('excluded');
  });
});

describe('enquiries: recorded, deduplicated, and read only with KIN access', () => {
  let db: any;
  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
    }
    for (const id of [1, 2]) await db.insert(s.users).values({ id, email: `u${id}@example.test`, status: 'active' }).onConflictDoNothing();
  });

  const base = { contactName: 'Asha Verma', email: 'asha@example.test', consent: 'on' };

  it('records a corporate enquiry with a KIN reference', async () => {
    const r = await submitKinEnquiry(db, { ...base, kind: 'corporate', organisation: 'Example Industries', topic: '/corporate/karate', details: { employees: '250', delivery: 'recurring' } });
    expect(r.created).toBe(true);
    expect(r.ref).toMatch(/^KIN-ENQ-\d{4}-\d{6}$/);
    const again = await submitKinEnquiry(db, { ...base, kind: 'corporate', organisation: 'Example Industries', topic: '/corporate/karate' });
    expect(again).toEqual({ ref: r.ref, created: false });
    expect(await newKinEnquiryCount(db)).toBe(1);
  });

  it('refuses what cannot be answered or was not agreed', async () => {
    await expect(submitKinEnquiry(db, { ...base, kind: 'corporate' })).rejects.toThrow(KinEnquiryError);
    await expect(submitKinEnquiry(db, { contactName: 'No Way', consent: 'on', kind: 'contact' })).rejects.toThrow(/telephone number or an email/);
    await expect(submitKinEnquiry(db, { ...base, kind: 'contact', consent: '' })).rejects.toThrow(/confirm/);
    await expect(submitKinEnquiry(db, { ...base, kind: 'nonsense' as any })).rejects.toThrow(/not recognised/);
    // An organisation's affiliation must name the organisation.
    await expect(submitKinEnquiry(db, { ...base, kind: 'affiliation', topic: 'academy', organisationRequired: true })).rejects.toThrow(/organisation/);
    const ok = await submitKinEnquiry(db, { ...base, kind: 'affiliation', topic: 'individual' });
    expect(ok.created).toBe(true);
  });

  it('the desk is closed to a federation administrator and open to KIN staff; only a KIN administrator changes it', async () => {
    const ctx = (role: string, userId = 1) => ({ principal: who(role, userId), ip: '127.0.0.1', authority: 'user', reason: 'test' } as any);
    await expect(deskKinEnquiries(db, ctx('FEDERATION_ADMIN'))).rejects.toThrow();
    const desk = await deskKinEnquiries(db, ctx('KIN_STAFF', 2));
    expect(desk.rows.length).toBe(2);
    expect(desk.counts.new).toBe(2);
    const id = desk.rows.find((r) => r.kind === 'corporate')!.id;
    await expect(updateKinEnquiry(db, ctx('KIN_STAFF', 2), id, { status: 'in_progress' })).rejects.toThrow();
    const done = await updateKinEnquiry(db, ctx('KIN_ADMIN'), id, { status: 'in_progress', note: 'Called back', assignToMe: true });
    expect(done.status).toBe('in_progress');
    expect(done.officeNote).toBe('Called back');
    expect(done.assignedUserId).toBe(1);
    const corporateOnly = await deskKinEnquiries(db, ctx('KIN_ADMIN'), { kind: 'corporate' });
    expect(corporateOnly.rows.map((r) => r.kind)).toEqual(['corporate']);
  });
});

describe('the pages exist for every menu section', () => {
  it('has a page for each top-level KIN section, a 404, robots, sitemap, llms, search, desk and sign-in', () => {
    const must = [
      'index.astro', '404.astro', '[...rest].astro', 'robots.txt.ts', 'sitemap.xml.ts', 'llms.txt.ts', 'search.astro', 'sign-in.astro', 'recover.astro', 'account/security.astro', 'admin/index.astro',
      'security/index.astro', 'security/services/index.astro', 'security/services/[slug].astro', 'security/[segment].astro', 'security-sitemap.xml.ts',
      'fees.astro', 'course/index.astro', 'course/[category]/index.astro', 'course/[category]/[slug].astro',
      'corporate/index.astro', 'corporate/[page].astro', 'corporate/enquiry.astro',
      'affiliation/index.astro', 'affiliation/[category].astro',
      'launch-and-growth/index.astro', 'launch-and-growth/[area].astro',
      'education/index.astro', 'education/[segment].astro',
      'events/index.astro', 'events/results.astro', 'network/index.astro',
      'partnerships/index.astro', 'partnerships/[type].astro', 'opportunities/index.astro', 'knowledge/index.astro',
      'we/index.astro', 'we/[page].astro', 'we/contact.astro',
    ];
    for (const f of must) expect(() => readFileSync(join('src/pages/kin', f)), f).not.toThrow();
  });

  it('a programme page exists for a known programme and not for an unknown one', () => {
    const first = KIN_PROGRAMMES[0];
    expect(programmeBy(first.category, first.slug)).toBeTruthy();
    expect(programmeBy(first.category, 'no-such-programme')).toBeFalsy();
  });
});

describe('programme fees (owner, 6 December 2026: "it doesn\'t have fees … make the visibility highest")', () => {
  const list = (over: Record<string, any> = {}): any => {
    const base: Record<string, any> = {
      'admission.academy': { amountPaise: 50000, kind: 'membership' },
      'training.online.standard.month': { amountPaise: 150000, kind: 'training', perMonth: true },
      'training.onsite.standard.student-month': { amountPaise: 150000, kind: 'training', perMonth: true },
      'course.shotokan.01-taste-the-discipline': { amountPaise: 800000, kind: 'course' },
      'programme.advanced-self-defence': { amountPaise: 3000000, kind: 'course' },
      'womens-self-defence.onsite.batch.month': { amountPaise: 1800000, kind: 'training', perMonth: true },
      'seminar.referee': { amountPaise: 250000, kind: 'event_entry' },
      'programme.instructor-development': { amountPaise: null, state: 'to_be_confirmed', kind: 'event_entry' },
    };
    return { registerLoaded: true, groups: [{ fees: Object.entries({ ...base, ...over }).map(([code, f]) => ({ code, state: 'payable', perMonth: false, ...f })) }] };
  };
  const at = (category: string, slug: string) => programmeBy(category, slug)!;

  it('every fee a programme names is a real register code with a KIN label, on the Fees page exactly once', async () => {
    const { KIN_PROGRAMME_FEES, KIN_FEE_LABELS, KIN_FEE_GROUPS } = await import('../src/lib/kin-fees');
    const { FEE_MASTER } = await import('../src/data/fee-master-2026');
    const { FEE_ADDITIONS } = await import('../src/data/fee-additions-2026-11-08');
    const known = new Set<string>([...FEE_MASTER, ...FEE_ADDITIONS].map((f: any) => f.code));
    const paths = new Set(KIN_PROGRAMMES.map((p) => `${p.category}/${p.slug}`));
    const grouped = KIN_FEE_GROUPS.flatMap((g) => g.codes);
    expect(new Set(grouped).size).toBe(grouped.length);
    const used = new Set<string>();
    for (const [path, entry] of Object.entries(KIN_PROGRAMME_FEES)) {
      expect(paths.has(path), path).toBe(true);
      expect(entry.codes.length, path).toBeGreaterThan(0);
      for (const c of entry.codes) used.add(c);
    }
    for (const c of used) {
      expect(known.has(c), c).toBe(true);
      expect(KIN_FEE_LABELS[c], c).toBeTruthy();
      expect(grouped, c).toContain(c);
    }
    // A group of its own (the grading examinations) holds fees no programme is sold under.
    const { FEE_AWAITING_FIGURE } = await import('../src/data/fee-additions-2026-11-08');
    const standalone = KIN_FEE_GROUPS.filter((g) => g.standalone).flatMap((g) => g.codes);
    for (const c of standalone) {
      expect(known.has(c) || FEE_AWAITING_FIGURE.some((f: any) => f.code === c), c).toBe(true);
      expect(KIN_FEE_LABELS[c], c).toBeTruthy();
      expect(used.has(c), c).toBe(false);
    }
    expect(grouped.filter((c) => !used.has(c) && !standalone.includes(c))).toEqual([]);
    expect(Object.keys(KIN_FEE_LABELS).sort()).toEqual([...new Set([...used, ...standalone])].sort());
    // KIN's own words: no other institution is named in a price.
    for (const l of Object.values(KIN_FEE_LABELS)) expect(l).not.toMatch(/MMAKF|WKF/);
  });

  it('prices a programme from the register, and a women-only class never sets everyone\'s price', async () => {
    const { kinProgrammePrice, kinPriceLine } = await import('../src/lib/kin-fees');
    const foundation = kinProgrammePrice(list(), at('individual', 'karate-foundation'));
    expect(foundation).toMatchObject({ state: 'priced', from: '₹1,500 a month', admissionApplies: true });
    expect(kinPriceLine(kinProgrammePrice(list(), at('individual', 'beginner-karate')))).toBe('From ₹1,500 a month');
    const sd = kinProgrammePrice(list(), at('individual', 'personal-self-defence')) as any;
    expect(sd.from).toBe('₹30,000 for the course');
    expect(sd.options.map((o: any) => o.price)).toEqual(['₹30,000 for the course', '₹18,000 a month']);
    expect(kinProgrammePrice(list(), at('professional', 'referee-development'))).toMatchObject({ from: '₹2,500 a seminar', admissionApplies: false });
    // A change in the register is a change here.
    expect(kinPriceLine(kinProgrammePrice(list({ 'training.online.standard.month': { amountPaise: 160000, kind: 'training', perMonth: true } }), at('individual', 'kata-development')))).toBe('From ₹1,500 a month');
  });

  it('the grading examination fees the register holds are on the Fees page, and set no programme\'s price', async () => {
    const { kinFeeRows, kinProgrammePrice, KIN_FEE_GROUPS } = await import('../src/lib/kin-fees');
    const { FEE_MASTER } = await import('../src/data/fee-master-2026');
    const { FEE_AWAITING_FIGURE } = await import('../src/data/fee-additions-2026-11-08');
    const grading = KIN_FEE_GROUPS.find((g) => g.key === 'grading')!;
    expect(grading.standalone).toBe(true);
    const register = [...FEE_MASTER, ...FEE_AWAITING_FIGURE].filter((f: any) => f.kind === 'grading').map((f: any) => f.code);
    expect([...grading.codes].sort()).toEqual([...new Set(register)].sort());
    const withExam = list({ 'grading.kyu.yellow': { amountPaise: 100000, kind: 'grading' } });
    expect(kinFeeRows(withExam).find((g) => g.key === 'grading')!.rows.map((r) => [r.label, r.price])).toEqual([['Yellow belt examination', '₹1,000']]);
    expect((kinProgrammePrice(withExam, at('individual', 'belt-progression')) as any).options.some((o: any) => o.code.startsWith('grading.'))).toBe(false);
    expect(kinFeeRows(list()).some((g) => g.key === 'grading')).toBe(false);
  });

  it('never prints an unapproved figure: says quoted, on request or unavailable instead', async () => {
    const { kinProgrammePrice, kinPriceLine, kinFeeRows, kinAdmission } = await import('../src/lib/kin-fees');
    expect(kinPriceLine({ state: 'being_set' })).toBe('Fee on request');
    expect(kinProgrammePrice(list(), at('professional', 'karate-instructor-development'))).toEqual({ state: 'being_set' });
    expect(kinProgrammePrice(list(), at('individual', 'physical-conditioning'))).toEqual({ state: 'being_set' });
    for (const [c, s] of [['educational', 'school-karate'], ['corporate', 'corporate-karate'], ['institutional', 'academy-development']]) {
      expect(kinProgrammePrice(list(), at(c, s))).toEqual({ state: 'quoted' });
      expect(kinProgrammePrice(null, at(c, s))).toEqual({ state: 'quoted' });
    }
    expect(kinProgrammePrice(null, at('individual', 'adult-karate'))).toEqual({ state: 'unavailable' });
    for (const p of KIN_PROGRAMMES) expect(kinPriceLine(kinProgrammePrice(null, p))).not.toMatch(/₹|\d/);
    expect(kinFeeRows(null)).toEqual([]);
    expect(kinFeeRows(list()).flatMap((g) => g.rows).some((r) => r.code === 'programme.instructor-development')).toBe(false);
    expect(kinAdmission(list())).toBe('₹500');
    expect(kinAdmission(null)).toBeNull();
  });

  it('the fee is on every programme page, beside every programme in the lists, and one press from every page', () => {
    const page = (f: string) => readFileSync(join('src/pages/kin', f), 'utf8');
    expect(page('course/[category]/[slug].astro')).toContain('<strong>{kinPriceLine(price)}</strong>');
    expect(page('course/[category]/index.astro')).toContain('kinPriceLine(kinProgrammePrice(fees, p))');
    expect(page('course/index.astro')).toContain('kinPriceLine(kinProgrammePrice(fees, p))');
    expect(page('index.astro')).toContain('href="/fees"');
    expect(KIN_NAV.some((n) => n.href === '/fees')).toBe(true);
    expect(kinSitemapPaths()).toContain('/fees');
    expect(searchKin('fees')[0].path).toBe('/fees');
    for (const f of ['fees.astro', 'index.astro', 'course/index.astro', 'course/[category]/index.astro', 'course/[category]/[slug].astro']) expect(page(f), f).not.toMatch(/₹/);
  });
});

describe('affiliation fees and homepage photographs (owner, 3 December 2026)', () => {
  it('every KIN affiliation fee comes from a real fee-register code, and no figure is written in KIN code', async () => {
    const { KIN_AFFILIATION_FEE_CODES } = await import('../src/lib/kin-fees');
    const { FEE_MASTER } = await import('../src/data/fee-master-2026');
    const { FEE_ADDITIONS, FEE_AWAITING_FIGURE } = await import('../src/data/fee-additions-2026-11-08');
    const known = new Set<string>([...FEE_MASTER.map((f: any) => f.code), ...FEE_ADDITIONS.map((f: any) => f.code), ...FEE_AWAITING_FIGURE.map((f: any) => f.code)]);
    const { KIN_AFFILIATIONS } = await import('../src/data/kin/sections');
    for (const a of KIN_AFFILIATIONS) expect(Object.hasOwn(KIN_AFFILIATION_FEE_CODES, a.key), a.key).toBe(true);
    for (const [k, code] of Object.entries(KIN_AFFILIATION_FEE_CODES)) if (code) expect(known.has(code), `${k} → ${code}`).toBe(true);
    // Individual and athlete affiliation have only a range on record, never a fee.
    expect(KIN_AFFILIATION_FEE_CODES.individual).toBeNull();
    expect(KIN_AFFILIATION_FEE_CODES.athlete).toBeNull();
    // Comments may carry a date; the code itself carries no amount.
    expect(readFileSync('src/lib/kin-fees.ts', 'utf8').replace(/^\s*\/\/.*$/gm, '')).not.toMatch(/₹|\b\d{4,}\b/);
  });

  it('a category with no approved figure shows no fee', async () => {
    const { kinAffiliationFee } = await import('../src/lib/kin-fees');
    const list: any = { groups: [{ fees: [
      { code: 'affiliation.club-dojo.annual', amountPaise: 500000, state: 'payable' },
      { code: 'affiliation.academy.annual', amountPaise: null, state: 'to_be_confirmed' },
    ] }] };
    expect(kinAffiliationFee(list, 'club')).toBe(500000);
    expect(kinAffiliationFee(list, 'dojo')).toBe(500000);
    expect(kinAffiliationFee(list, 'academy')).toBeNull();
    expect(kinAffiliationFee(list, 'individual')).toBeNull();
    expect(kinAffiliationFee(null, 'club')).toBeNull();
  });

  it('every homepage photograph exists, with a licence and a credit where the licence asks for one', async () => {
    const { PHOTO_CREDITS, needsCredit } = await import('../src/data/photo-credits');
    const home = readFileSync('src/pages/kin/index.astro', 'utf8');
    const keys = [...home.matchAll(/P\['([a-z0-9-]+)'\]/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThanOrEqual(4);
    for (const k of keys) {
      const c = (PHOTO_CREDITS as any)[k];
      expect(c, k).toBeTruthy();
      expect(() => readFileSync(join('public', c.src))).not.toThrow();
      for (const part of (c.srcset ?? '').split(',').map((x: string) => x.trim().split(' ')[0]).filter(Boolean)) expect(() => readFileSync(join('public', part)), part).not.toThrow();
      expect(c.licence).toMatch(/^(CC0|CC BY(-SA)? [234]\.0)/);
      if (needsCredit(c)) { expect(c.author.length).toBeGreaterThan(1); expect(c.sourceUrl).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/); }
    }
    expect(home).toMatch(/class="[^"]*\bk-credits\b/);
    // Never a photograph whose banners or certificates carry another body's name.
    expect(home).not.toMatch(/kin-championship|kin-grading|championship-medal-ceremony|grading-certificate-ceremony/);
  });
});
