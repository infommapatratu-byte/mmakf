// What a payment page says once the payment window has done its part.
//
// Master corrective brief, section 08 (owner, 23 December 2026): "Never mark a
// payment successful just because the user returned to the website." and
// "When money may have been debited display: 'Your payment is being verified.
// Please do not pay again.' Provide a reference number and live payment
// status."
//
// Before this, eleven pages said "Payment received", "Renewal paid" or
// "Payment submitted" the moment the browser's window reported a payment, and
// "nothing was charged" the moment it closed. Only the gateway's signed
// webhook marks an order paid, and a UPI payment finished in the bank's app
// can close the window before the window hears about it. So the words come
// from one place (src/lib/payment-messages.ts), and this file keeps every page
// that opens a payment window on them.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { VERIFYING, paymentSubmitted, paymentWindowClosed, paymentUnconfirmed } from '@/lib/payment-messages';

const ROOT = process.cwd();

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.astro')) out.push(p);
  }
  return out;
}

const rel = (p: string) => relative(ROOT, p).replace(/\\/g, '/');

/** Every page or component that opens the payment window, with its source. */
const PAYING = [...walk(join(ROOT, 'src/pages')), ...walk(join(ROOT, 'src/components'))]
  .map((p) => ({ file: rel(p), src: readFileSync(p, 'utf8') }))
  .filter(({ src }) => /openCheckout\(|\.Razorpay\b|new Razorpay\(/.test(src));

describe('the words', () => {
  it('after the window reports a payment: being verified, do not pay again, the reference', () => {
    expect(VERIFYING).toBe('Your payment is being verified. Please do not pay again.');
    const t = paymentSubmitted('MMAKF-ORD-2026-000042', 'The receipt follows.');
    expect(t.startsWith(VERIFYING)).toBe(true);
    expect(t).toContain('Reference: MMAKF-ORD-2026-000042.');
    expect(t.endsWith('The receipt follows.')).toBe(true);
    expect(t).not.toMatch(/\b(paid|received|successful)\b/i);
  });

  it('after the window closes: never a flat "nothing was charged"', () => {
    const t = paymentWindowClosed('MMAKF-ORD-2026-000042', 'To pay, choose Pay again.');
    expect(t).toMatch(/^The payment window was closed\. /);
    expect(t).toContain('your payment is being verified. Please do not pay again.');
    expect(t).toContain('Reference: MMAKF-ORD-2026-000042.');
    // "nothing has been charged" only for the payer who did not pay.
    expect(t).toContain('If you did not pay, nothing has been charged.');
    expect(t.endsWith('To pay, choose Pay again.')).toBe(true);
  });

  it('when the page cannot know either way, the same words without the window', () => {
    const t = paymentUnconfirmed('MMAKF-ORD-2026-000042');
    expect(t).toBe('If you paid in your bank or UPI app, your payment is being verified. Please do not pay again. Reference: MMAKF-ORD-2026-000042. If you did not pay, nothing has been charged.');
    expect(paymentWindowClosed('X')).toBe(`The payment window was closed. ${paymentUnconfirmed('X')}`);
  });
});

describe('every page that opens the payment window', () => {
  it('finds the pages (the sweep is not empty)', () => {
    const files = PAYING.map((p) => p.file);
    for (const f of [
      'src/pages/checkout.astro', 'src/pages/fees.astro', 'src/pages/shop/checkout.astro',
      'src/pages/my/courses.astro', 'src/pages/pay/[token].astro', 'src/pages/events.astro',
      'src/pages/enter/[code].astro', 'src/pages/compete/[code].astro', 'src/pages/affiliate-register.astro',
      'src/pages/affiliation/renew.astro', 'src/components/EnrolDialog.astro',
      'src/pages/national-karate-league/[code]/sponsorship/[slug].astro',
    ]) expect(files, f).toContain(f);
  });

  it('takes its words from src/lib/payment-messages.ts', () => {
    for (const { file, src } of PAYING) {
      // /pay/[token] runs an inline script, which cannot import: it carries the same sentence.
      if (file === 'src/pages/pay/[token].astro') { expect(src, file).toContain(VERIFYING); continue; }
      expect(src, file).toMatch(/from '@\/lib\/payment-messages'/);
    }
  });

  it('never says a payment was received, paid or submitted on the window\'s word', () => {
    for (const { file, src } of PAYING) {
      expect(src, file).not.toMatch(/Payment received|Renewal paid|Payment submitted|payment has been submitted|has been submitted\. MMAKF/);
    }
  });

  // "Nothing has been charged" stays true where no window ever opened (no
  // gateway, the script would not load, the order could not be placed). What
  // is pinned here is the two moments after a window DID open.
  /** Each handler's own source: from its key to the comma or bracket that ends it. */
  function handlers(src: string, re: RegExp): string[] {
    return [...src.matchAll(re)].map((m) => {
      let depth = 0;
      for (let i = m.index!; i < src.length; i++) {
        const c = src[i];
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) { if (depth === 0) return src.slice(m.index!, i); depth--; }
        else if (c === ',' && depth === 0) return src.slice(m.index!, i);
      }
      return src.slice(m.index!);
    });
  }

  it('when the window reports a payment: the verifying words, never "received"', () => {
    const offenders: string[] = [];
    for (const { file, src } of PAYING) {
      const found = handlers(src, /\bonPaid:|\bhandler:\s*(?:async\s*)?(?:\([^)]*\)|function)/g);
      expect(found.length, `${file}: no success handler found`).toBeGreaterThan(0);
      for (const h of found) if (!h.includes('paymentSubmitted(') && !h.includes(VERIFYING)) offenders.push(`${file}: ${h.slice(0, 160)}`);
    }
    expect(offenders).toEqual([]);
  });

  it('when the window closes: never a flat "nothing was charged"', () => {
    const offenders: string[] = [];
    for (const { file, src } of PAYING) {
      const found = handlers(src, /\bonClosed:|\bondismiss:/g);
      expect(found.length, `${file}: no close handler found`).toBeGreaterThan(0);
      for (const h of found) {
        const careful = h.includes('paymentWindowClosed(') || h.includes('If you did not pay, nothing has been charged.');
        const flat = /nothing (was|has been) charged/i.test(h.replace('If you did not pay, nothing has been charged.', ''));
        if (!careful || flat) offenders.push(`${file}: ${h.slice(0, 160)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('coming back from the payment page', () => {
  const checkout = readFileSync(join(ROOT, 'src/pages/checkout.astro'), 'utf8');
  const api = readFileSync(join(ROOT, 'src/pages/api/payments/checkout.ts'), 'utf8');

  it('is not proof either way: the cancel address carries the token for the live status link', () => {
    expect(api).toMatch(/cancelUrl: `\$\{url\.origin\}\/checkout\?unpaid=\$\{encodeURIComponent\(order\.orderNo\)\}&t=\$\{token\}`/);
    expect(checkout).toContain('paymentUnconfirmed(unpaid');
    expect(checkout).toMatch(/\/shop\/order\/\$\{encodeURIComponent\(unpaid\)\}\?t=\$\{encodeURIComponent\(t\)\}/);
    expect(checkout).not.toMatch(/was not paid<\/h3><p>Nothing was charged/);
    // The panel sits below the form; unread, "do not pay again" protects nobody.
    // Scrolled once the page has loaded: scrolled during the script's run, it
    // aimed at a layout that then moved, and the heading ended under the header.
    expect(checkout).toMatch(/const bring = \(\) => resultBox\.scrollIntoView\(\{ block: 'center' \}\);\s*if \(document\.readyState === 'complete'\) bring\(\); else window\.addEventListener\('load', bring, \{ once: true \}\);/);
  });

  it('an expired order does not promise nothing was charged', () => {
    const order = readFileSync(join(ROOT, 'src/pages/shop/order/[no].astro'), 'utf8');
    expect(order).not.toMatch(/nothing was charged/i);
    expect(order).toContain('If money left your account for it, contact the office quoting the order number.');
  });
});
