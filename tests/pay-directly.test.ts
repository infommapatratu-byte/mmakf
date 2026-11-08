// "They should be able to pay directly." — the owner, 8 November 2026.
//
// On the live site nothing could be paid: the fee register had never been
// loaded, so every approved fee read "online payment opening soon". And a new
// student had to register, type the password again to sign in, then confirm a
// dialog. These tests pin the fixes: the register loads itself, the owner can
// put every new proposed fee on sale in one action (never re-pricing a fee
// already charged), and every payment path opens the payment window directly.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { ensureFeeMaster, approveAllNewProposals, proposeFee, feeRegister } from '../src/db/fee-register';
import { FEE_MASTER } from '../src/data/fee-master-2026';
import { publicFeeList, findFee, payLink } from '../src/db/public-fees';
import { legacyAdminPrincipal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://pay-directly-test/pglite';
const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
let db: any;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  __setTestClient(db);
});

describe('the fee register loads itself', () => {
  it('an empty register makes nothing payable; loading it makes the approved fees payable', async () => {
    const before = await publicFeeList(db);
    expect(before.payableCount).toBe(0);
    expect(findFee(before, 'training.online.standard.month')).toMatchObject({ state: 'opening' });

    const first = await ensureFeeMaster(db);
    expect(first.missing).toBe(FEE_MASTER.length);
    expect(first.report!.inserted).toBeGreaterThan(0);

    const after = await publicFeeList(db);
    expect(after.payableCount).toBeGreaterThan(20);
    expect(findFee(after, 'training.online.standard.month')).toMatchObject({ state: 'payable', amountPaise: 150000 });
    // Proposed in the master: still waiting for approval.
    expect(findFee(after, 'affiliation.club-dojo.annual')).toMatchObject({ state: 'to_be_confirmed' });
  });

  it('runs again harmlessly, and never overwrites what the office has done', async () => {
    const again = await ensureFeeMaster(db);
    expect(again).toEqual({ missing: 0, report: null });
  });

  it('the five-minute cron runs it before anything else', () => {
    const cron = readFileSync('src/pages/api/cron/notify.ts', 'utf8');
    expect(cron).toContain("step(report, 'feeMaster', () => ensureFeeMaster(db()))");
    expect(cron.indexOf("'feeMaster'")).toBeLessThan(cron.indexOf("'feed'"));
  });
});

describe('the owner puts every new proposed fee on sale in one action', () => {
  it('approves new fees, but leaves a change to a price already charged for its own decision', async () => {
    // A proposed new price for a fee people are paying today.
    await proposeFee(db, ctx, { code: 'training.online.standard.month', label: 'Standard Online Batch (per month)', kind: 'training', amountRupees: '1800' });
    const r = await approveAllNewProposals(db, ctx);
    expect(r.approved).toBeGreaterThan(5);
    expect(r.leftForReview).toBe(1);
    expect(r.failed).toEqual([]);

    const list = await publicFeeList(db);
    expect(findFee(list, 'affiliation.club-dojo.annual')).toMatchObject({ state: 'payable', amountPaise: 500000 });
    expect(findFee(list, 'membership.coach-affiliation.annual')).toMatchObject({ state: 'payable', amountPaise: 300000 });
    // The price being charged did not move.
    expect(findFee(list, 'training.online.standard.month')).toMatchObject({ state: 'payable', amountPaise: 150000 });
    const rows = await feeRegister(db);
    expect(rows.some((x) => x.code === 'training.online.standard.month' && x.state === 'proposed' && x.amountPaise === 180000)).toBe(true);
    // Nothing the student rule refused was approved.
    const refused = await db.select().from(s.feeSchedule).where(and(eq(s.feeSchedule.active, true)));
    for (const row of rows.filter((x) => x.refusal)) expect(row.state).not.toBe('approved');
    expect(refused.length).toBeGreaterThan(0);
  });

  it('needs the authority to publish fees', async () => {
    const nobody = { principal: { userId: 9, label: 'member', bindings: [{ role: 'MEMBER', scopeType: 'national', scopeId: null }] }, reason: 't', authority: 't' } as any;
    await expect(approveAllNewProposals(db, nobody)).rejects.toThrow();
  });

  it('the fee register page offers it, with the confirmation in the page', () => {
    const page = readFileSync('src/pages/admin/fee-register.astro', 'utf8');
    expect(page).toContain('data-action="approve_all"');
    expect(readFileSync('src/pages/api/admin/fee-register.ts', 'utf8')).toContain("case 'approve_all':");
  });
});

describe('every payment path opens the payment window directly', () => {
  it('a signed-in "Pay now" and a visitor\'s "Register and pay" both arrive with the payment going', async () => {
    const fee = findFee(await publicFeeList(db), 'training.online.standard.month')!;
    expect(payLink(fee, true).href).toBe('/fees?pay=1&go=1#fee-training-online-standard-month');
    expect(decodeURIComponent(payLink(fee, false).href)).toBe('/register?next=/fees?pay=1&go=1#fee-training-online-standard-month');
  });
  it('/fees goes on to the payment window when the student\'s details are filled in', () => {
    const page = readFileSync('src/pages/fees.astro', 'utf8');
    const script = page.slice(page.lastIndexOf('<script>'));
    expect(script).toContain("arrival.get('go') === '1'");
    expect(script).toContain('form.requestSubmit()');
    // After the payment form's own handler, never before it.
    expect(script.indexOf("form?.addEventListener('submit'")).toBeLessThan(script.indexOf('form.requestSubmit()'));
  });
  it('registration signs the new account in with the password just chosen, and keeps it no longer than that', () => {
    const page = readFileSync('src/pages/register.astro', 'utf8');
    expect(page).toContain("sessionStorage.setItem(KEY, pw)");
    expect(page).toContain('sessionStorage.removeItem(KEY)');
    expect(page).toContain('qs.requestSubmit()');
  });
});
