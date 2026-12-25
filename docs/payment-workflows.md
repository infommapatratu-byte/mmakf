# Payment workflows

How money is taken on www.mmakf.in, as of 24 December 2026. Each statement names the file that does the work. Brief section 08 is the requirement; the last section lists the gaps found against it. **No real transaction was made to check any of this.**

## Rules the code already keeps

- **The server prices everything.** A browser names what it buys, never an amount. Prices come from the catalogue or the fee register (`src/pages/api/payments/checkout.ts`, `src/pages/api/pay/fee.ts` → `startFeePayment()` → `createOrder()` in `src/db/orders.ts`).
- **Money is integer minor units** (paise), never a float (`src/lib/payments/provider.ts`).
- **Only the gateway's signed word marks an order paid.** Coming back from a payment page proves nothing (`provider.ts`).
  - Razorpay: the webhook `POST /api/payments/razorpay/webhook` verifies the HMAC over the raw bytes, with a webhook secret that is not the API secret.
  - Stripe and PayPal: `GET /api/payments/return` asks the gateway with server credentials.
  - Either way, `confirmPayment()` compares the amount and currency with the frozen order before anything is marked paid.
- **Duplicate webhooks are harmless.** `payment_events` has a unique key on (provider, event id) (`src/db/commerce.schema.ts`, `src/db/orders.ts`).
- **Retrying with the same idempotency key never charges twice** (`provider.ts`).
- **Test and live keys cannot be mixed up silently.** `PAYMENT_MODE` states the intent and the key prefix states the fact; the code refuses to run when they disagree (`src/lib/payments/mode.ts`).
- **No gateway means no Pay button.** Pages say plainly that online payment is not available (`paymentStatusReport()` in `src/lib/payments/index.ts`, `/checkout`). Manual UPI (`MMAKF_UPI_ID`) is the fallback and is never presented as instant.
- **No replacement payment while the first is unresolved** (since 24 December 2026, `src/db/payment-guard.ts`). Before a new gateway order opens, the earlier attempts at the same purchase are found and Razorpay is asked about each (`GET /v1/orders/:id/payments`). A payment taken or held refuses the new one with "Your payment is being verified. Please do not pay again." and the earlier reference. So does a payment started in the last half hour and not finished, or a gateway that cannot be asked.
- **Unpaid orders expire.** An order left `awaiting_payment` past `expiresAt` becomes `expired` (`src/db/orders.ts`).
- **Reconciliation compares two independent accounts.** The gateway's own transaction export is imported and compared with what MMAKF recorded, and every difference is classified as an exception to resolve. Disputes and chargebacks have their own records (`src/db/reconciliation.ts`, `/admin/reconciliation`).
- **No card data, CVV, UPI PIN or banking OTP** is ever handled: payment details are entered in the gateway's own window.

## The flows

| Flow | Start | Order | Payment window | Confirmed by | After |
|---|---|---|---|---|---|
| A fee from the fee list | `/fees` → Pay online (signed in) | `POST /api/pay/fee`, filed against the signed-in account's own member record. The admission line is added once, for a new student's first course or training payment (`src/db/admission.ts`). | Razorpay modal | Razorpay webhook | receipt email, ledger, `/receipt/<no>` |
| A programme on karate.net.in (since 25 December 2026) | a programme's Fees, or karate.net.in/fees → Pay | the same `POST /api/pay/fee`. The window (`src/components/kin/KinPay.astro`) signs in, makes the account at karate.net.in/register, or takes the learner's record, on the page itself. Only fees `/fees` takes are offered (`kinPayable()` in `src/lib/kin-fees.ts`); the order's note says it was paid on karate.net.in. | Razorpay modal, in MMAKF's name, which the window states | Razorpay webhook | receipt email from MMAKF |
| The basket (shop goods plus courses and fees) | `/checkout` | `POST /api/payments/checkout` (shop) and fee lines priced from the register (`feeBasketLines`) | Razorpay modal | Razorpay webhook | order status link, receipt |
| Marketplace order | seller listings | `so.checkout()` reserves stock per seller first, then `POST /api/shop/pay` | Razorpay | Razorpay webhook | seller orders |
| Payment link | `/pay/<token>` | the order the link names | Razorpay | Razorpay webhook | receipt |
| Course pages | `/my/courses` | `src/db/course-payments.ts` | Razorpay | Razorpay webhook | enrolment |
| Outside India | `/checkout` with a delivery country | priced in that country's currency (`src/db/shop-international.ts`) | Stripe or PayPal, where the office has switched them on | `/api/payments/return` plus webhook | receipt |

Order states today (`order_status`): `draft`, `awaiting_payment`, `paid`, `fulfilled`, `cancelled`, `expired`, `failed`, `refunded`, `partially_refunded`.

## Gaps against brief section 08

Each gap is also in docs/remaining-work.md.

1. **"Your payment is being verified. Please do not pay again."**
   - **The words: done 24 December 2026 (not deployed).** All twelve pages that open a payment window take them from `src/lib/payment-messages.ts`:
     - when the window reports a payment: "Your payment is being verified. Please do not pay again. Reference: <order number>.", then what happens next on that page. Before, eleven pages said "Payment received", "Renewal paid" or "Payment submitted".
     - when the window closes: the same words for someone who paid in their bank or UPI app, then "If you did not pay, nothing has been charged." Before, the pages said "Nothing was charged", which may be untrue for a UPI payment finished in the app.
     - back from the gateway by its cancel address (`/checkout?unpaid=`): the same words, brought into view, with a link to the order's status. The cancel address now carries the order's signed token, as the return address already did.
   - **Live status:** `/checkout`, `/events` and `/enter/<event>` link to `/shop/order/<no>?t=…`. That page now says "Order", not "Shop", when the order holds no shop item. An expired order's page no longer promises "nothing was charged".
   - **Tests:** `tests/payment-messages.test.ts` reads every page that opens a payment window and fails on the old wording.
   - **No replacement payment: done 24 December 2026 (not deployed).** The brief: "Never create a replacement payment while the original payment outcome is ambiguous." Every press of Pay used to open a new gateway order. Now `src/db/payment-guard.ts` runs first, in every flow that opens one:
     - fees (`startFeePayment`), entries and the basket (`/api/payments/checkout`), charter renewals, sponsorship confirmations: open orders from the last 7 days for the same purchase. That is the same entry, renewal or application; the same fee for the same member record; or the same product for the same buyer. For a reference the browser sent, only the same buyer's orders count, so nobody is shown another person's order number.
     - courses (`/api/academy` pay) and marketplace orders (`/api/shop/pay`), which pay the same order again: that order's own attempts.
     - Razorpay is asked about each open attempt: `orderPayments()` in `src/lib/payments/razorpay.ts`, 8-second limit.
       - Captured or authorized: refused. "Your payment is being verified. Please do not pay again. Reference: <earlier order>."
       - Created less than 30 minutes ago: refused. "A payment for this was started and has not finished yet…"
       - Failed, refunded, or no payment at all: the new payment goes ahead.
       - Could not be asked: refused. "…could not be checked with the payment provider just now…"
     - Each refusal is a 409 with `code: payment_being_verified` and the earlier `orderNo`. The pages show it as they show any refusal.
     - Not covered: manual UPI (nothing to ask; the office confirms against the bank statement), Stripe and PayPal (no `orderPayments()` yet; they confirm with the gateway on return), payment links (one gateway order for the life of the link, so Razorpay itself refunds a second payment), and a deployment without gateway credentials.
     - Tests: `tests/payment-guard.test.ts`, 21 tests, including a fee paid again through `startFeePayment()` against a stand-in for Razorpay's API.
2. **States.** There is no `PROCESSING`, `AUTHORISED`, `DISPUTED` or `MANUAL_REVIEW` on the order itself. Disputes live in their own table, and payment and enrolment states are separate only in places. A transition map should be written down and enforced.
3. **The basket lives in the browser** (`mmakf.basket.v1`, `mmakf.basket.fees.v1`). It survives sign-in, registration and refresh on one device, but not a change of device. Needed: a server-side basket with price snapshots and quote expiry.
4. **A transactional outbox for emails after capture.** To verify: the webhook marks the order paid and then emails the receipt. An email failure must never undo a capture. Check that this order holds on every path.
5. **Settlement and refund reconciliation** from the gateway's settlement reports, beyond payments, needs checking against `importGatewayTransactions`.
6. **Independent tournament organisers**: provider-approved marketplace settlement with verified merchant onboarding is not built, and must not be switched on without the provider's approval.
7. **Accessible receipts and invoices on the dashboard**: `/receipt/<no>` and `/my/invoice` exist. Their accessibility has not been audited in this round.
