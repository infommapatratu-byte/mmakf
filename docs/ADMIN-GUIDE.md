# MMAKF Admin Guide

*For the federation office. No technical knowledge required.*

## Signing in

1. Go to **https://mmakf.in/admin** (or `/admin` on any environment). The
   `admin.mmakf.in` alias is only available after its DNS record is configured.
2. Enter your **sign-in ID** (it looks like `name@mmakf.in`) or your own email,
   and your password. The old shared office password is retired automatically
   after the first account is created.
3. Sessions last **7 days** per browser.
4. **Logout** is at the bottom of the left sidebar.

### Sign-in IDs

Every account signs in as `name@mmakf.in`, made from the person's name
(`riya.das@mmakf.in`; the next Riya Das gets `riya.das2@mmakf.in`). Accounts
made before 15 November 2026 were given one automatically and also keep signing
in with their email. A sign-in ID is a name to sign in with, **not a mailbox**:
nothing is ever sent to it. Receipts, notices and password codes go to the
person's own email and phone. A person can see their sign-in ID on the password
page (`/admin/password`).

### Making accounts for everyone

On **Accounts** (`/admin/accounts`):

- **New account**: a name is enough. An email is optional; without one, the
  sign-in details go on WhatsApp from the button beside the result.
- **People without an account**: choose *Paid fees, no account yet*,
  *Instructors and coaches*, *Employees* or *Everyone else on the register*,
  tick who should have one, and make them together, fifty at a time.
  - A payer with no member record gets one, and their paid orders are linked to it.
  - Instructors placed at a club get the instructor role there.
  - Employees get a plain account. Give their work and grade on **Staff access**.
- Each temporary password is shown **once**. It must be changed at the first sign-in.

### A forgotten password

Anyone can use **https://www.mmakf.in/account/recover**:

- a **link by email**, to their own email. It works for 24 hours, and once;
- a six-digit **code on WhatsApp**, to the number on their record (a parent's,
  for a child) if that number has agreed to messages from MMAKF. This works
  once WhatsApp is connected and Meta has approved the `mmakf_login_code`
  template. Office, staff and official accounts cannot use it: they use the link.

Every reset signs the account out everywhere and is confirmed to the account's
own email. A reset of an office, staff or official account also alerts the
office at once (**Security**), and their two-step sign-in is still asked for.

Withdrawn on 23 December 2026, because others can learn the answers or read
the mailbox: a new password sent by email, a reset with the date of birth, and
recovery questions. Answers people gave to recovery questions stay stored,
scrambled and unused; delete them only on the owner's decision.

The office can always make a new one-time password from **Accounts → Manage**
and send it on WhatsApp. Do not send passwords by email or chat any other way.

## What appears where

| Admin panel | Shows up on |
|---|---|
| Federation Profile | Everywhere — name, tagline, address, phone, UPI, hours |
| Leadership | Homepage + About |
| Programs | Homepage, Programs page, and the enrolment form's program list |
| Schedule | Homepage + Schedule page |
| Events | Homepage + Events page |
| News | Homepage + Events page |
| Facilities | Facilities page |
| FAQs | FAQ page |
| Gallery | Gallery page |
| Syllabus | Belt System page (kata table) |
| Branches | Affiliation page (network register) |
| Shop Products | Homepage + Shop page |
| Achievements | Homepage + About |
| Testimonials | Homepage + About |

## Editing rules of thumb

- **New items appear first** on the public site (top of the list).
- **Delete asks for confirmation** and cannot be undone — re-add if needed.
- Changes are visible on the public site **immediately** on the next page load (apps reading the data feed may take up to 5 minutes).
- Keep at least one item in every list — an empty section looks unfinished.

## Icon names

Fields labelled *Icon* accept exactly these names:

`karate-gi, kata, kumite, shield, women, star, medal, globe, black-belt, book, school, users, pin, monitor, mat, target, dumbbell, water, first-aid, locker, cctv, parking, clock`

A misspelled icon shows an empty tile — fix the spelling and re-add.

## Field formats

- **Fees/prices**: plain numbers in ₹ (no commas, no ₹ sign) — e.g. `1200`.
- **Event dates**: three boxes — Day `15`, Month `JUN`, Year `2026`.
- **Schedule Mode**: exactly `dojo` or `online` (lowercase — controls the gold "online" badge).
- **Branch Status**: `Headquarters` gets the highlighted badge; anything else (Affiliated, Community, Digital) shows a plain badge.

## Enrolment leads

The **Enrolment Leads** panel lists free-trial requests, newest first (up to 500 kept; oldest drop off automatically). **Call every lead within 24 hours.** The site never emails or messages leads automatically — contact is always by the office.

If someone asks for their details to be removed, forward the request to the site maintainer (see RUNBOOK "Erasure request").

## If something looks wrong

- A section shows old content → hard-refresh the page (Ctrl+Shift+R).
- Saves fail repeatedly → the database may be down; try again in a few minutes, then contact the maintainer.
- You broke a list badly → the maintainer can reset any single section to its factory content without touching the rest (RUNBOOK "Reset a key to seed").

## Notifications in the panel

The bell at the top of every operations page (and on the console home) shows
your own notices: approvals waiting, live classes starting, and the rest.

- **The number on the bell** counts what you have not read yet. Opening a
  notice marks it read; **Mark all read** clears them all.
- **Pop-up alerts:** a new notice appears at the top right while the panel is
  open. It disappears after ten seconds, or stays while you point at it.
  Untick **Pop-up alerts on this screen** to stop them on that computer.
- **Browser notifications:** **Turn on browser notifications** shows notices
  even when the site is closed. Essential notices always come. Tick **Include
  reminders and updates** for the rest. Choose each kind on
  `/my/notifications`, and remove a device on `/my/devices`.

## Live classes on YouTube, Zoom or Google Meet

On **Live classes** (`/admin/live-classes`), choose where the class happens:

- **YouTube.** Optionally give the **instructor's channel** (its ID starts with
  `UC`). When the class starts, whatever that channel is streaming plays on
  `/live` by itself. Nothing needs to be linked.
- **Zoom** or **Google Meet.** Paste the meeting link. Ten minutes before the
  start, `/live` shows a **Join on Zoom / Google Meet** button, but only to the
  people the class is open to. Pressing it records their attendance.

At the start time the class opens by itself, and learners on its course are
told (in the app, by push, and on WhatsApp once connected). It closes when its
length (90 minutes unless you set another) is over.
