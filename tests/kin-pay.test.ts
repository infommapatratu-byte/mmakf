// Paying for a programme on karate.net.in itself (owner, 25 December 2026:
// "why can't they directly pay ... the MMAKF Razorpay will work here as well").
//
// The promise these tests keep: a Pay button is shown only for a fee the
// checkout will take, the page never sends an amount, every step of the window
// (sign in, an account, the learner's record, paying) stays on karate.net.in in
// its own words, and the office can tell a payment made there from one made on
// MMAKF's /fees. They drive the real register and the real startFeePayment().

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { importFeeMaster } from '../src/db/fee-register';
import { legacyAdminPrincipal } from '../src/lib/rbac';
import { publicFeeList, startFeePayment, type PublicFeeList } from '../src/db/public-fees';
import { kinPayable, kinPayData, kinProgrammePrice, kinFeeRows, KIN_PROGRAMME_FEES, KIN_FEE_GROUPS } from '../src/lib/kin-fees';
import { KIN_PROGRAMMES } from '../src/data/kin/programmes';
import { renderKinRobots, kinSitemapPaths } from '../src/lib/kin-seo';
import { KIN_RECORD_NOTICE } from '../src/db/learner-profile';

process.env.DATABASE_URL = 'postgresql://kin-pay-test/pglite';

const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
const payer = { name: 'Asha Devi', email: 'asha@example.com', phone: '+91 98765 43210' };
const read = (f: string) => readFileSync(f, 'utf8');

describe('which fees have a Pay button, against the real register', () => {
  let db: any;
  let list: PublicFeeList;
  let n = 0;
  /** A member the office entered: no admission owed, so each payment is just its fee. */
  const member = async () => {
    const [p] = await db.insert(s.persons).values({ federationId: `MMAKF-MEM-2020-${String(++n).padStart(6, '0')}`, fullName: `Member ${n}`, status: 'active' }).returning();
    return p.id as number;
  };

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    __setTestClient(db);
    await importFeeMaster(db, ctx);
    // A course with its own course page is paid there, where it enrols as it charges.
    await db.insert(s.courses).values({ slug: 'taste-the-discipline', title: 'Taste the Discipline', status: 'published', feeCode: 'course.shotokan.01-taste-the-discipline' } as any);
    list = await publicFeeList(db);
  }, 120_000);

  it('a fee paid on its own has one; a course page, an event entry, an old tier or an extra class does not', () => {
    expect(kinPayable(list, 'training.online.standard.month')).toMatchObject({ monthly: true, admits: true, prepay: false, label: 'Online group class', price: '₹1,500 a month' });
    expect(kinPayable(list, 'grading.kyu.yellow')).toMatchObject({ monthly: false, admits: false, after: 'After payment the office confirms the date of your examination.' });
    expect(kinPayable(list, 'training.online.standard.month')!.after).toBe('After payment the office confirms your batch and start date.');
    // A course not yet open is paid in advance; one with a published course page is not paid here.
    expect(kinPayable(list, 'course.shotokan.03a-shodan-to-nidan')).toMatchObject({ prepay: true, admits: true, price: expect.stringMatching(/ for the course$/) });
    expect(kinPayable(list, 'course.shotokan.01-taste-the-discipline')).toBeNull();
    for (const code of ['seminar.coaching', 'programme.instructor-development', 'training.onsite.premium.student-month', 'executive.extra-class', 'admission.academy', 'no.such.fee']) {
      expect(kinPayable(list, code), code).toBeNull();
    }
    expect(kinPayable(null, 'training.online.standard.month')).toBeNull();
  });

  it('every Pay button a KIN page can show is a payment the checkout takes, noted as made on karate.net.in', async () => {
    const codes = new Set([...Object.values(KIN_PROGRAMME_FEES).flatMap((e) => e.codes), ...KIN_FEE_GROUPS.flatMap((g) => g.codes)]);
    const payable = [...codes].filter((c) => kinPayable(list, c));
    expect(payable.length).toBeGreaterThan(10);
    for (const code of payable) {
      const started = await startFeePayment(db, { feeCode: code, ...payer, personId: await member(), site: 'kin' });
      expect(started.totalPaise, code).toBe(kinPayable(list, code)!.paise);
      const [order] = await db.select().from(s.orders).where(eq(s.orders.id, started.orderId));
      expect(order.notes, code).toMatch(/^Paid on karate\.net\.in, Karate India Network's site\./);
    }
    // MMAKF's own /fees is noted as before.
    const own = await startFeePayment(db, { feeCode: 'grading.kyu.orange', ...payer, personId: await member() });
    const [o] = await db.select().from(s.orders).where(eq(s.orders.id, own.orderId));
    expect(o.notes).toMatch(/^Paid from the public fee list \(\/fees\)\./);
  });

  it('a programme\'s options and the Fees page\'s rows carry the same answer', () => {
    for (const p of KIN_PROGRAMMES) {
      const price = kinProgrammePrice(list, p);
      if (price.state !== 'priced') continue;
      for (const o of price.options) expect(o.pay, `${p.slug} ${o.code}`).toEqual(kinPayable(list, o.code));
    }
    for (const r of kinFeeRows(list).flatMap((g) => g.rows)) expect(r.pay, r.code).toEqual(kinPayable(list, r.code));
  });

  it('a Pay button carries a code and what to show, and the window sends the code alone', () => {
    const data = kinPayData(kinPayable(list, 'training.online.standard.month')!);
    expect(data).toMatchObject({ 'data-kin-pay': '', 'data-code': 'training.online.standard.month', 'data-monthly': '1', 'data-admits': '1' });
    const pay = read('src/components/kin/KinPay.astro');
    expect(pay).toContain("post('/api/pay/fee', { feeCode: fee.code, months: months(), email, phone, studentId: studentSel?.value || undefined })");
    expect(pay).not.toMatch(/amount(Paise)?\s*:/);
  });
});

describe('the payment window stays on karate.net.in', () => {
  const pay = read('src/components/kin/KinPay.astro');
  const programme = read('src/pages/kin/course/[category]/[slug].astro');
  const fees = read('src/pages/kin/fees.astro');

  it('signs in, takes the learner\'s record, or pays, here, and comes back to the same fee', () => {
    for (const s of ["post('/api/auth/login'", "post('/api/my/profile'", "action: 'create'", "action: 'claim'", "u.searchParams.set('pay', code)", '`/register?next=${encodeURIComponent(back(cur.code))}`']) {
      expect(pay, s).toContain(s);
    }
    // A refusal's link points at MMAKF's own pages, so the window never follows one.
    expect(pay).not.toContain('data.href');
    expect(pay).toContain('{KIN_GUARDIAN_CONSENT_WORDING}');
    expect(pay).toContain('<a href="/recover">Forgotten your password?</a>');
    // The payee is named: the checkout and the receipt are MMAKF's.
    expect(pay).toContain('Programmes organised by MMAKF: the payment window and the receipt are in its name.');
  });

  it('is on a programme\'s page and the Fees page only while online payment is on, with the enquiry as the way without it', () => {
    for (const page of [programme, fees]) {
      expect(page).toContain('const payOn = !!payer?.onlinePayment');
      expect(page).toMatch(/\{payOn && payer && <KinPay ctx=\{payer\} returnTo=/);
      expect(page).toContain('{...kinPayData(');
    }
    // Without JavaScript a Pay link goes to the enquiry.
    expect(programme).toContain('<a class="k-btn" href="#enquiry" aria-label={`Pay for ${o.label}, ${o.price}`} {...kinPayData(o.pay)}>Pay</a>');
  });

  it('every API the window calls reads the site from the host, never from the body', () => {
    expect(read('src/pages/api/pay/fee.ts')).toContain("site: (locals as any)?.brand === 'kin' ? 'kin' : 'mmakf',");
    expect(read('src/pages/api/my/profile.ts')).toContain("const site = (locals as any)?.brand === 'kin' ? 'kin' : 'mmakf';");
    for (const f of ['src/pages/api/pay/fee.ts', 'src/pages/api/my/profile.ts', 'src/pages/api/auth/register.ts']) expect(read(f), f).not.toMatch(/body\.site/);
  });

  it('the account pages are kept out of search engines; a learner is not sent to the staff desk', () => {
    // Kept out by its own noindex, which a Disallow would hide from crawlers; never in the sitemap.
    expect(renderKinRobots()).not.toContain('Disallow: /register');
    expect(kinSitemapPaths()).not.toContain('/register');
    const signIn = read('src/pages/kin/sign-in.astro');
    // The security administration is staff; KIN Global Security's public pages and the account's own page are not.
    expect(signIn).toContain("const staff = /^\\/(admin|security\\/admin)(\\/|\\?|$)/.test(next);");
    expect(signIn).toContain("const next = asked === '/security' ? '/account/security' : asked;");
    expect(signIn).toContain('New here? <a href={`/register?next=${encodeURIComponent(next)}`}>Create your account</a>.');
    const register = read('src/pages/kin/register.astro');
    expect(register).toContain("&& !/^\\/(admin|security|account)(\\/|\\?|$)/.test(raw) ? raw : '/fees'");
    expect(register).toContain('noindex');
  });

  it('with JavaScript off, nothing typed on the account forms reaches the address bar', () => {
    expect(read('src/pages/kin/register.astro')).toContain('<form id="kin-register" class="k-form" method="post"');
    expect(read('src/pages/kin/sign-in.astro')).toContain('<form id="kin-signin" class="k-form" method="post"');
  });

  it('everyone giving a learner\'s details is told who keeps them, with MMAKF named once, in the allowed credit', () => {
    expect(KIN_RECORD_NOTICE.match(/MMAKF/g)).toHaveLength(1);
    expect(KIN_RECORD_NOTICE).toMatch(/organised by MMAKF, which keeps your account and this record/);
    expect(read('src/pages/kin/register.astro')).toContain('{KIN_RECORD_NOTICE}');
    expect(pay).toContain('{KIN_RECORD_NOTICE}');
  });

  it('a manual-UPI payer on karate.net.in sends the reference to its own office', () => {
    expect(pay).toContain('data-office={KIN.email}');
    expect(pay).toContain('office: dialog.dataset.office,');
    const checkout = read('src/scripts/pay-checkout.ts');
    expect(checkout).toContain("${esc(handlers.office || 'admin@mmakf.in')}");
  });

  it('says what happens after paying, true for the kind of fee', () => {
    expect(pay).toContain("say('[data-kp-after]', b.dataset.after || '');");
    expect(pay).not.toContain('After payment the office confirms your batch and start date. The amount');
  });
});
