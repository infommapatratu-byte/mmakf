# MMAKF WhatsApp communication system: audit, design and readiness

Status as of 7 November 2026; §11, the communication policy, added on
14 November 2026. The source of truth is the code. Every claim below names the
file that implements it and the test that proves it.

## 1. Audit: what existed before this module

| Area | Before | Evidence |
|---|---|---|
| WhatsApp anywhere in the platform | **Missing.** The only mentions were comments about the UPI-and-WhatsApp payment arrangement that the order system replaced. | `src/db/commerce.schema.ts`, `src/db/orders.ts` |
| Contact numbers | `persons.phone`, plus `person_contacts` with a `whatsapp` kind and normalisation to `91…`. | `src/db/identity.schema.ts`, `normaliseContact()` |
| Notifications | A full pipeline exists: event → audience → `notifications` (in_app/email/sms/push), deduplicated per event, person and channel. It has no WhatsApp channel. | `src/lib/notifications.ts` |
| Mass-message governance | Two-person control exists (`mass_notification`), already used by timetable announcements. | `src/lib/approvals.ts`, `src/db/schedule-announce.ts` |
| Role and scope model | `notification:send` and `visibleScopes()` already exist. **STATE_ADMIN and DISTRICT_ADMIN do not hold `notification:send`; DOJO_ADMIN and the national roles do.** | `src/lib/rbac.ts` |

## 2. Feature matrix after this work

"Tested" means an automated test drives the backend, not just the UI.

| Feature | Status | Tested | Where |
|---|---|---|---|
| Webhook handshake (verify token) | Built | ✓ | `api/whatsapp/webhook.ts`, `whatsapp.test.ts` |
| Signature check on the raw body (X-Hub-Signature-256) | Built | ✓ | `lib/whatsapp.ts` `verifySignature` |
| Inbound storage; duplicate webhooks ignored | Built | ✓ | `whatsapp_messages` unique wamid |
| Matching a number to member records (families share numbers) | Built | ✓ | `membersForNumber()` |
| Verified account link by one-time code (`LINK 123456`) | Built | ✓ | `db/whatsapp-contacts.ts`, `/my` card |
| Privacy gate: fees, courses and membership only on a linked number | Built | ✓ | `replyFor()` |
| Member menu (fees, timetable, certificates, courses, office, membership) | Built | ✓ | `db/whatsapp.ts` |
| Hindi and English (switch, plus auto-detect from Devanagari) | Built | ✓ | `T` strings in `db/whatsapp.ts` |
| Office commands from a phone (A1–A6) under the account's own permissions | Built | ✓ | `staffReply()` |
| Member look-up audited; scope-checked; same refusal for "not yours" and "no such ID" | Built | ✓ | `whatsapp-system.test.ts` |
| Consent: STOP / रोकें / बंद opts out; START / JOIN opts in; office opt-in needs evidence | Built | ✓ | `whatsapp_contacts` |
| Abuse limit (more than 30 messages in 10 minutes is recorded, not answered) | Built | — | `handleWebhook()` |
| Staff inbox: list, filters, search, unread, assign, status, priority, notes | Built | partial (API) | `/admin/whatsapp` |
| 24-hour window enforced for free-form replies | Built | — | `api/admin/whatsapp.ts` `reply` |
| Template library (standard set in English and Hindi), submit to Meta, sync status | Built | load ✓; Meta calls mocked | `/admin/whatsapp/templates` |
| Dynamic segments (14 kinds plus state, district and club filters) | Built | ✓ | `db/whatsapp-segments.ts` |
| Sender scope enforced in SQL | Built | ✓ | `resolveAudience()` |
| One message per family number; exclusion reasons counted | Built | ✓ | same |
| Announcement Centre: preview, draft (count frozen), restate count to send | Built | ✓ | `db/whatsapp-campaigns.ts`, `/admin/whatsapp/campaigns` |
| Two-person approval above 200 numbers, or above 50 nationwide | Built | ✓ | uses `approvals.ts` `mass_notification` |
| Scheduling; cancellation; retry of failures | Built | ✓ | same |
| Outbox: paced batches, consent rechecked at send time, backoff, dead letter after 5 tries | Built | ✓ | `db/whatsapp-outbox.ts` |
| Delivery and read reporting from Meta's own statuses | Built | ✓ | `applyOutboxStatus()` |
| Automations for every platform notification event, off by default | Built | ✓ | `db/whatsapp-automations.ts` |
| Fee reminder (order's own amount, weekly) and payment confirmation (once) | Built | ✓ | same |
| Dry-run mode until `WHATSAPP_SEND_ENABLED=true` | Built | ✓ | everywhere |
| Media and document messages | **Not built** | — | text and template only |
| Interactive buttons and list messages | **Not built**; numbered replies are used instead | — | — |
| Real WhatsApp groups | **Not offered.** The Cloud API does not post into ordinary groups; a "group" here is a database segment messaged individually. | — | — |
| CSV upload of recipients | **Not built**; "Selected members" takes member IDs | — | — |

## 3. Meta configuration and production readiness

These steps are done by the federation in Meta. No credential ever passes
through chat or code.

1. App "MMKAF Services" was created under the Karate Academy portfolio with
   the "Connect with customers through WhatsApp" use case. **Rename it
   MMAKF** under App settings → Basic.
2. **Blocked until done:** add the federation's own phone number (not the Meta
   test number) and get the display name approved. Complete Business
   Verification so the account can leave the trial messaging limit.
3. Create a System User with `whatsapp_business_messaging` and
   `whatsapp_business_management`, and generate a permanent token.
4. In Vercel (project mmakf, production), set: `WHATSAPP_PHONE_NUMBER_ID`,
   `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`,
   `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_DISPLAY_NUMBER`. Leave
   `WHATSAPP_SEND_ENABLED` unset. Then redeploy.
5. In Meta's webhook settings, set the callback to
   `https://www.mmakf.in/api/whatsapp/webhook`, use the same verify token, and
   subscribe to `messages`.
6. Go to `/admin/whatsapp/templates` → Load → Submit each template → Sync
   until each shows Approved.
7. Test with your own phone: send `hi`, then `LINK <code>`, then `1`. Check
   each step in the inbox, where it shows as a dry run. Then set
   `WHATSAPP_SEND_ENABLED=true` and redeploy.

## 4. Role and permission matrix

All of this comes from the existing role model in `src/lib/rbac.ts`, which was
not widened.

| Who | Inbox | Announcements | Templates and automations | WhatsApp commands |
|---|---|---|---|---|
| SUPER_ADMIN, FEDERATION_ADMIN and other national roles with `notification:send` | read and act | whole federation | yes | A1–A6, national |
| DOJO_ADMIN | with `support:*` only | own club only (applied in SQL) | no | A1–A6 within own club |
| STATE_ADMIN, DISTRICT_ADMIN | with `support:*` only | **no: the role lacks `notification:send`** | no | A4 within own state or district |
| Finance roles | — | — | — | A3 within scope |
| Member or parent (linked number) | — | — | — | own records and records sharing the number |
| Anyone (number not linked) | — | — | — | menu, certificates, timetable link |

**Decision for the federation:** to let state and district officials send
announcements to their own area, add `notification:send` to STATE_ADMIN and
DISTRICT_ADMIN in `src/lib/rbac.ts`. Scope limiting already works, so they
could not reach beyond their area.

## 5. Recipient segments

The segment kinds are `members_active`, `everyone_placed`, `athletes`,
`instructors`, `coaches`, `officials`, `examiners`, `office_bearers`,
`dan_holders`, `kyu_holders`, `event_entrants` (one event),
`membership_expiring` (within N days), `fees_due` and `selected` (member IDs).

Every kind can be narrowed by state, district or club. Every kind is answered
from the register at the moment of asking and bounded by the sender's scope.

Exclusions are reported per number: `no_number`, `no_opt_in` and `opted_out`.

Weight category, age group and kata/kumite discipline are not yet segments.
They depend on the athlete-directory work in the next phase.

## 6. Automation catalogue

Every event in `NOTIFIABLE` (`src/lib/notifications.ts`) is an automation,
plus `fee_reminder`, `fee_due_soon` and `payment_receipt` (the official
receipt, template `mmakf_receipt`). All are off by default; one button on
`/admin/communications` switches on every one the communication policy (§11)
sends on WhatsApp. Each one has:

- a template
- a language
- a delay (0–10,080 minutes)
- an on/off switch, which only a national account can change

Recipients are exactly the people the platform's own notification already
reaches.

## 7. WhatsApp command catalogue

| Command | Who | Does |
|---|---|---|
| `hi` / `menu` / `नमस्ते` | anyone | menu |
| `1` fees | linked | fees due across the records on the number, with the payment page |
| `2` timetable | anyone | link to their timetable |
| `3` certificates | matched | certificates and verify links |
| `4` courses | linked | enrolments and progress |
| `5` office | anyone | the next message is marked for the office |
| `6` membership | linked | membership standing |
| `LINK 123456` | anyone with a code | links the number to the account |
| `STOP` / `START` | anyone | consent |
| `HINDI` / `ENGLISH` | anyone | language |
| `ADMIN`, `A1` approvals, `A2` tasks, `A3` fee dues, `A4 <member ID>`, `A5` announcements, `A6` events | linked staff, link under 90 days old | within that account's permissions |

Sending an announcement from a phone is deliberately not offered. Mass
messages need the two-person web flow.

## 8. Test evidence

`tests/whatsapp.test.ts` (16 tests) and `tests/whatsapp-system.test.ts` (21
tests) run against PGlite with every migration applied. Together they cover
the brief's acceptance tests 1–19, 21 and 22. Test 20 (mobile layout) was
checked by hand on the built site.

No test sends a real message. Every send goes to a mocked fetch, and dry-run
mode is asserted to make no call at all.

## 9. Known limitations and blockers

- **No message can leave until Meta is set up:** a production number,
  verification, the token, and approved templates (§3).
- Media and document sending, interactive buttons and lists, and CSV import
  are not built.
- `STATE_ADMIN` and `DISTRICT_ADMIN` cannot send announcements under the
  current role model (§4).
- Delivery runs inside the existing 5-minute cron, about 120 messages per run
  (`WHATSAPP_BATCH_SIZE`, at most 300). That is about 1,400 an hour. A larger
  national send takes hours, by design. Meta's own tier limits apply on top.

## 10. Deployment and rollback

- **Deploy:** `.\scripts\deploy.ps1`, then `npm run db:migrate` (migrations
  0064 and 0065 are additive).
- **Rollback:** redeploy the previous commit. The new tables are unused by
  older code and can stay.
- **Stop every send at once:** unset `WHATSAPP_SEND_ENABLED` and redeploy. The
  queue keeps its rows and records them as dry runs. To halt one
  announcement, use Cancel.

## 11. Communication policy: WhatsApp first, email reserved

Added on 14 November 2026, from the owner's brief. The rules live in one file,
`src/lib/comms-policy.ts`, and every module that tells somebody something
consults it: the in-app notices, their email twins, the WhatsApp automations,
the automations engine's letters, and the reminders written outside domain
events.

| Class | Channels | Email priority | Examples |
|---|---|---|---|
| Routine | in-app and WhatsApp; email only to a member who asks for it on `/my/notifications` | low | class cancelled or moved, timetable, monthly fee falling due, renewal reminders, order shipped, a coach asked to teach |
| Formal | in-app, WhatsApp and email, with the same number and link | high | receipts, certificates, grading results, confirmed entries and enrolments, refunds, decisions on a member's record |
| Account | email (and in-app) | high | password reset, invitations, sign-in details, a member record linked to a sign-in |
| Letters to applicants and institutions | email only: they have no account and no WhatsApp opt-in | high; a routine notice to them, low | application received, quotations |

Each message also names its Meta template category (UTILITY, AUTHENTICATION or
MARKETING); marketing is for announcements only, which stay outside the
policy's one-button switch.

| What | Where | Tested |
|---|---|---|
| The policy, message by message | `lib/comms-policy.ts` | ✓ |
| Email twins of in-app notices for formal events only; routine ones only for members who asked | `queueEmailForEssentialNotifications()` | ✓ |
| Monthly fee reminders (student and paying guardian) and coach invitations: in-app and WhatsApp, email only on request | `db/fees-due.ts`, `db/teaching.ts` | ✓ |
| The shop's one unpaid-order reminder, queued as low priority | `db/shop-merch.ts` | ✓ |
| Daily email quota (`EMAIL_DAILY_QUOTA`, reserve `EMAIL_QUOTA_RESERVE_PERCENT`, 20 by default): formal and account mail first and from the reserve; other mail stops at the reserve and waits, still queued | `deliverQueued()` | ✓ |
| Mail waiting for tomorrow's quota is not selected, so it cannot hold up in-app delivery | same | ✓ |
| Direct sends (sign-in details, shop answers, record decisions to people without an account) held to the quota and counted, keeping neither the text nor the address | `sendEmailNow()` | ✓ |
| A formal message that fails, by email or WhatsApp, becomes one urgent task for the federation office | `alertFailedCritical()`, `db/whatsapp-outbox.ts` | ✓ |
| When the mailbox itself refuses (a wrong setting, or the provider's sending limit), email stops at the first refusal and the rest waits, queued; email pauses for 15 minutes at a time instead of trying every message (a new deployment ends a pause for the setting at once), so the mailbox is not locked for failed sign-ins; the office gets one task a day for it, not one per message | `deliverQueued()`, `emailPause()`, `sendEmailNow()` | ✓ |
| Email that failed on a wrong setting in the last week goes again once the mailbox signs in; the office's mail tasks close themselves once the message has gone, or email is going out again | `retryConfigFailures()`, `closeResolvedMailTasks()` | ✓ |
| The receipt: one number and one secure link (`/receipt/<invoice>?t=<token>`) in the email and the WhatsApp `mmakf_receipt` template; printable or saved as PDF; issued only from a verified payment | `lib/receipts.ts`, `pages/receipt/[no].astro` | ✓ |
| WhatsApp automations also reach paying guardians' numbers | `numbersFor()` | ✓ |
| Office view: email today against the quota, WhatsApp readiness, 14 days of consumption by day, status and category, cost once rates are entered (kept in the database, not here), the policy table, the one-button switch | `/admin/communications`, `db/comms-report.ts` | checked on the built site |
| Member's choice: routine reminders by email as well | `/my/notifications` | the preference ✓; the page checked on the built site |
| Reminders: a live class within the hour, a booked class within a day, an entered competition, camp or grading within three days (with what to bring), a course left for a week | `db/engagement-reminders.ts` | ✓ |
| Nothing is queued for WhatsApp while it is not connected, and a reminder or notice two days stale is dropped rather than sent late (receipts and campaigns excepted) | `api/cron/notify.ts`, `processOutbox()` | ✓ |

Tests: `tests/comms-policy.test.ts`, with the fee-reminder expectations in
`tests/family.test.ts` and `tests/pay-directly.test.ts`, the receipt in
`tests/notify-pipeline.test.ts`, the template in `tests/whatsapp-system.test.ts`
and the letters' priority in `tests/operations.test.ts`. No test sends a real
email or WhatsApp message.

**On deploy, routine notices stop going by email.** Until WhatsApp sending is
live (§3), they reach members in the app only, unless a member asks for
routine email.

What the federation still has to do:

1. Finish §3, including Meta's approval of two new templates:
   - `mmakf_receipt`, in English and Hindi;
   - `mmakf_login_code`, an AUTHENTICATION template submitted with a
     copy-code button and a 15-minute expiry. It carries password-reset codes
     from `/account/recover`, sent at once rather than queued, only to a number
     that agreed to messages. The delivery record holds `******`, never the
     code.
2. Done (15 November 2026): `EMAIL_DAILY_QUOTA` is 300. The mailbox is
   GoDaddy's (`smtpout.secureserver.net`), which allows 500 emails in any
   24 hours by SMTP; mail sent from Outlook or a phone counts against that,
   webmail does not, so 300 leaves room for the office's own mail.
3. Enter Meta's per-message rates for India on `/admin/communications`, so the
   report can show cost.
4. Press "Switch on the WhatsApp automations the policy calls for" there.

Not built: attendance notices (marked present or absent); the receipt as an
attached PDF document on WhatsApp (it is a link to the printable receipt,
which the brief allows: "a PDF or secure link").
