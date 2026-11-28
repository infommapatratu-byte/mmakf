// Women's Self-Defence, as the owner set it on 14 November 2026: ₹18,000 a
// month in a women-only batch (twelve self-defence sessions and four Sunday
// karate sessions of four hours), or ₹1,500 a session; one-to-one on-site five
// times that. The 12-week ₹20,000 fee is retired and its page redirects.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { FEE_ADDITIONS, RETIRED_FEES, isRetiredFee, FEE_HOLDS } from '../src/data/fee-additions-2026-11-08';
import { familyOffer, FAMILIES, programmeHref, fromPrice, tierOf } from '../src/lib/course-tiers';
import { priceText, isPerSession, isPerMonth } from '../src/db/public-fees';
import { programmesForFee } from '../src/data/academy-catalogue';

const codes = ['womens-self-defence.onsite.batch.month', 'womens-self-defence.onsite.batch.session', 'womens-self-defence.onsite.one-to-one.month', 'womens-self-defence.onsite.one-to-one.session'];
const rows = FEE_ADDITIONS.filter((a) => codes.includes(a.code));
const asFee = (a: (typeof rows)[number]) => ({ code: a.code, label: a.label, kind: a.kind, amountPaise: a.amountPaise, perMonth: isPerMonth(a.code, a.label), state: 'payable', tbc: null, from: null, note: null, action: { kind: 'pay', perMonth: isPerMonth(a.code, a.label), prepay: false } }) as any;

describe("Women's Self-Defence fees", () => {
  it('carries the owner’s figures exactly: one-to-one is five times the batch', () => {
    const by = Object.fromEntries(rows.map((r) => [r.code, r.amountPaise]));
    expect(by).toEqual({
      'womens-self-defence.onsite.batch.month': 1_800_000,
      'womens-self-defence.onsite.batch.session': 150_000,
      'womens-self-defence.onsite.one-to-one.month': 9_000_000,
      'womens-self-defence.onsite.one-to-one.session': 750_000,
    });
    expect(by['womens-self-defence.onsite.one-to-one.month']).toBe(5 * by['womens-self-defence.onsite.batch.month']);
    expect(by['womens-self-defence.onsite.one-to-one.session']).toBe(5 * by['womens-self-defence.onsite.batch.session']);
    expect(rows.every((r) => r.kind === 'training' && r.group === '04 Specialised Programmes')).toBe(true);
    expect(rows[0].notes).toMatch(/12 self-defence sessions and 4 full karate training sessions on Sundays \(4 hours, with a break\)/);
  });

  it('one course page, in person only: batch and one-to-one by the month or the session, and the premium small batch by enquiry', () => {
    const offer = familyOffer(FAMILIES['womens-self-defence'], rows.map(asFee));
    expect(offer.modes.map((m) => m.mode)).toEqual(['onsite']);
    // Owner, 28 November 2026: the Premium Small-Batch option sits between them, by enquiry only.
    expect(offer.modes[0].options.map((o) => o.tier)).toEqual(['batch', 'premium', 'one-to-one']);
    expect(offer.modes[0].options[1].enquiry?.href).toBe('/courses/programmes/womens-self-defence/premium');
    const [batch, , one] = offer.modes[0].options;
    expect([batch.tier, batch.fee!.code, batch.more.map((x) => x.code)]).toEqual(['batch', 'womens-self-defence.onsite.batch.month', ['womens-self-defence.onsite.batch.session']]);
    expect([one.tier, one.fee!.code, one.more.map((x) => x.code)]).toEqual(['one-to-one', 'womens-self-defence.onsite.one-to-one.month', ['womens-self-defence.onsite.one-to-one.session']]);
    expect(priceText(batch.fee!)).toBe('₹18,000 a month');
    expect(priceText(batch.more[0])).toBe('₹1,500 a session');
    expect(priceText(one.fee!)).toBe('₹90,000 a month');
    expect(priceText(one.more[0])).toBe('₹7,500 a session');
    expect(fromPrice(offer)).toBe(1_800_000);
    expect(isPerSession('womens-self-defence.onsite.batch.session')).toBe(true);
    expect(tierOf('womens-self-defence.onsite.one-to-one.session')).toEqual({ family: 'womens-self-defence', mode: 'onsite', tier: 'one-to-one' });
    expect(programmeHref('womens-self-defence.onsite.batch.session')).toBe('/courses/programmes/womens-self-defence#in-person-batch');
    expect(programmesForFee('womens-self-defence.onsite.batch.month').programmes[0].name).toBe("Women's Self-Defence");
  });

  it('retires the 12-week fee: not held, not loaded, its page redirects, and the register closes it', () => {
    expect(isRetiredFee('programme.womens-self-defence.12-week')).toBe(true);
    expect(RETIRED_FEES[0].replacedBy).toBe('/courses/programmes/womens-self-defence');
    expect(FEE_HOLDS.some((h) => h.code === 'programme.womens-self-defence.12-week')).toBe(false);
    const sql = readFileSync('drizzle/0087_retire_womens_12_week_fee.sql', 'utf8');
    expect(sql).toMatch(/SET "effective_to"/);
    expect(sql).toMatch(/WHERE "code" = 'programme\.womens-self-defence\.12-week' AND "effective_to" IS NULL/);
  });
});
