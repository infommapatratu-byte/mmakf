// Owner, 30 November 2026: "things which [are] bought, any courses or any
// things, [don't] come in [the] cart; all courses are not wired". Courses and
// fees now go into the same basket as the shop, and are paid in one order at
// /checkout. (karate.net.in sent every page to www.mmakf.in until 3 December
// 2026; it is now Karate India Network's own site.)
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { ensureFeesOnSale } from '../src/db/fee-register';
import { feeBasketLines } from '../src/db/public-fees';
import { createPerson } from '../src/db/federation';
import { legacyAdminPrincipal } from '../src/lib/rbac';
import { ALIAS_HOSTS } from '../src/lib/domains';

process.env.DATABASE_URL = 'postgresql://basket-courses-test/pglite';
const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
let db: any;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
  await ensureFeesOnSale(db);
}, 240_000);

describe('courses and fees in the basket', () => {
  it('turns the basket into order lines, each checked as a single payment is, with the admission once', async () => {
    const p = await createPerson(db, ctx, { fullName: 'Basket Student', phone: '9876500099', email: 'basket@example.com' } as any);
    const r = await feeBasketLines(db, p.id, [
      { feeCode: 'training.online.standard.month', count: 3 },
      { feeCode: 'programme.childrens-karate.month', count: 1 },
    ]);
    const codes = r.lines.map((l: any) => [l.feeCode ?? l.kind, l.quantity]);
    expect(codes).toEqual(expect.arrayContaining([['training.online.standard.month', 3], ['programme.childrens-karate.month', 1]]));
    // The one-time admission, once, when a training or course fee carries it.
    const admission = r.lines.filter((l: any) => String(l.feeCode ?? '').startsWith('admission.'));
    expect(admission.length).toBeLessThanOrEqual(1);
    expect(r.admissionPaise).toBe(admission.length ? r.admissionPaise : 0);
  });

  it('refuses what a single payment refuses, before anything is charged', async () => {
    const p = await createPerson(db, ctx, { fullName: 'Basket Refusals', phone: '9876500098', email: 'refuse@example.com' } as any);
    await expect(feeBasketLines(db, p.id, [{ feeCode: 'training.online.standard.month', count: 13 }])).rejects.toMatchObject({ code: 'bad_months' });
    await expect(feeBasketLines(db, p.id, [{ feeCode: 'executive.extra-class', count: 1 }])).rejects.toMatchObject({ code: 'extra_needs_course' });
    await expect(feeBasketLines(db, p.id, [{ feeCode: 'admission.academy', count: 1 }])).rejects.toMatchObject({ code: 'admission_automatic' });
    await expect(feeBasketLines(db, p.id, [{ feeCode: 'training.online.standard.month', count: 1 }, { feeCode: 'training.online.standard.month', count: 2 }])).rejects.toMatchObject({ code: 'duplicate_fee' });
    await expect(feeBasketLines(db, p.id, [{ feeCode: 'no.such.fee', count: 1 }])).rejects.toMatchObject({ code: 'unknown_fee' });
    const before = await db.select().from(s.orders).where(eq(s.orders.personId, p.id));
    expect(before).toEqual([]);
  });

  it('the checkout takes fee lines only for the signed-in student, in rupees, and posts nothing it need not', () => {
    const api = readFileSync('src/pages/api/payments/checkout.ts', 'utf8');
    expect(api).toContain("const feeItems = body.lines.filter((l: any) => l?.kind === 'fee')");
    expect(api).toContain('await feeBasketLines(db(), personId, feeItems)');
    expect(api).toContain("code: 'sign_in_required'");
    expect(api).toContain("code: 'fees_in_rupees'");
    expect(api).toContain("shipTo: hasProducts && body.shipTo");
    const page = readFileSync('src/pages/checkout.astro', 'utf8');
    expect(page).toContain("const FEE_KEY = 'mmakf.basket.fees.v1';");
    expect(page).toContain('<div id="feePanel" class="co-basket co-fees" hidden></div>');
    expect(page).toContain("kind: 'fee', feeCode: l.f, quantity: l.q");
    expect(page).toContain('showDelivery(known.length > 0);');
  });

  it('every way to pay for a course can put it in the basket, and the header counts it', () => {
    expect(readFileSync('src/components/EnrolDialog.astro', 'utf8')).toContain('data-ed-basket>Add to basket</button>');
    expect(readFileSync('src/pages/fees.astro', 'utf8')).toContain('class="btn btn-ghost btn-sm fee-add"');
    expect(readFileSync('src/layouts/Base.astro', 'utf8')).toContain("localStorage.getItem('mmakf.basket.fees.v1')");
  });
});

describe('karate.net.in is its own site', () => {
  // Owner's specification, 3 December 2026: "Do not redirect karate.net.in to
  // mmakf.in." The 30 November redirect is gone; KIN hosts render Karate India
  // Network (tests/kin-site.test.ts). Preview *.vercel.app hosts still redirect.
  it('no host is an alias of www.mmakf.in any more, and KIN hosts are detected before the surfaces', () => {
    expect([...ALIAS_HOSTS]).toEqual([]);
    const mw = readFileSync('src/middleware.ts', 'utf8');
    expect(mw).toContain('const kin = isKinHost(forwardedHost);');
    expect(mw).toContain("(forwardedHost.endsWith('.vercel.app') || ALIAS_HOSTS.has(forwardedHost)) &&");
  });
});
