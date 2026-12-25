// Opening a payment the server has already created.
//
// The server returns the provider's PUBLIC checkout parameters (never a secret,
// never an amount the browser chose). Razorpay's are opened in its own window;
// the manual-UPI provider returns a UPI ID and a payment note instead, which are
// shown as they are. Nobody is told they have paid until the provider confirms.

import { formatMinor } from '@/lib/inr';

let loading: Promise<boolean> | null = null;
export function loadRazorpay(): Promise<boolean> {
  if ((window as any).Razorpay) return Promise.resolve(true);
  loading ??= new Promise((resolve) => {
    const el = document.createElement('script');
    el.src = 'https://checkout.razorpay.com/v1/checkout.js';
    el.onload = () => resolve(true);
    el.onerror = () => { loading = null; resolve(false); };
    document.head.appendChild(el);
  });
  return loading;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export interface OpenResult { kind: 'opened' | 'upi' | 'unavailable' }

/**
 * Open the checkout. `onPaid` runs when Razorpay hands back a completed payment
 * (the webhook still confirms it); `onClosed` when the window is dismissed.
 * For manual UPI the details are written into `box`.
 */
export async function openCheckout(
  data: { checkout: any; orderNo: string; amountPaise: number },
  box: HTMLElement,
  handlers: { description: string; onPaid: () => void; onClosed: () => void; /** Where a manual-UPI payer sends the reference: the office of the site they are on. */ office?: string },
): Promise<OpenResult> {
  const c = data.checkout || {};
  if (c.mode === 'manual_upi') {
    box.innerHTML =
      `<p><strong>Pay ${esc(formatMinor(data.amountPaise))} by UPI</strong> to <strong>${esc(c.upiId)}</strong>, ` +
      `with the payment note <strong>MMAKF ${esc(c.reference)}</strong>.</p>` +
      (c.deepLink ? `<p><a class="btn btn-primary" href="${esc(c.deepLink)}">Open my UPI app</a></p>` : '') +
      `<p>Then send the UPI reference (UTR) to ${esc(handlers.office || 'admin@mmakf.in')} quoting order ${esc(data.orderNo)}. Your receipt follows once the office confirms the payment.</p>`;
    return { kind: 'upi' };
  }
  if (!c.key || !(await loadRazorpay())) return { kind: 'unavailable' };
  const rzp = new (window as any).Razorpay({
    ...c,
    description: handlers.description,
    handler: handlers.onPaid,
    modal: { ondismiss: handlers.onClosed },
  });
  rzp.open();
  return { kind: 'opened' };
}
