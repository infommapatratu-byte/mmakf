// What a payment page says once the payment window has done its part.
//
// Master corrective brief, section 08 (owner, 23 December 2026): "Never mark a
// payment successful just because the user returned to the website." and
// "When money may have been debited display: 'Your payment is being verified.
// Please do not pay again.' Provide a reference number and live payment
// status."
//
// The window reporting a payment, and the window closing, are both things
// that happen in the browser. Only the gateway's signed webhook marks an order
// paid (src/pages/api/payments/razorpay/webhook.ts). So neither message says
// "paid" or "received". The closing message does not promise "nothing has been
// charged" either: a UPI payment finished in the bank's app can close the
// window before the window hears about it.
//
// Plain text: a page that builds HTML escapes it like any other text.

export const VERIFYING = 'Your payment is being verified. Please do not pay again.';

/** After the payment window reports a payment. `after` says what happens next on this page. */
export function paymentSubmitted(reference: string, after = ''): string {
  return `${VERIFYING} Reference: ${reference}.${after ? ` ${after}` : ''}`;
}

/** When the page cannot know whether money left the account. `again` says how to try again here. */
export function paymentUnconfirmed(reference: string, again = ''): string {
  return `If you paid in your bank or UPI app, your payment is being verified. Please do not pay again. Reference: ${reference}. If you did not pay, nothing has been charged.${again ? ` ${again}` : ''}`;
}

/** After the payment window closed without reporting one. `again` says how to try again here. */
export function paymentWindowClosed(reference: string, again = ''): string {
  return `The payment window was closed. ${paymentUnconfirmed(reference, again)}`;
}

// ── When a new payment is refused (src/db/payment-guard.ts) ──
//
// The brief: "Never create a replacement payment while the original payment
// outcome is ambiguous." The reference is the EARLIER order's.

/** An earlier payment for the same purchase was taken or is held. */
export function paymentInFlight(reference: string): string {
  return `${VERIFYING} Reference: ${reference}.`;
}

/** An earlier payment was started less than half an hour ago and has not finished. */
export function paymentPending(reference: string): string {
  return `A payment for this was started and has not finished yet. Reference: ${reference}. If you approved it in your bank or UPI app, your payment is being verified: please do not pay again. If you did not, it lapses within half an hour, and you can then pay again.`;
}

/** The earlier payment could not be checked with the payment provider. */
export function paymentUnchecked(reference: string): string {
  return `An earlier payment for this, reference ${reference}, could not be checked with the payment provider just now, so a new payment has not been started. Please do not pay again yet. Try again in a few minutes, or contact the office quoting the reference.`;
}
