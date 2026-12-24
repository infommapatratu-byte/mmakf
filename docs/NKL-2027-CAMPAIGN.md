# National Karate League 2027: the flagship campaign

The owner's brief of 23 December 2026 asked for NKL 2027 to be MMAKF's flagship
championship across the whole website. This file covers what was built, where
it lives, what it depends on, and what still needs the office or an outside
service.

## The rule everything follows

**One record.** Each fact comes from the edition's own record
(`competition_events`): dates, city, venue, status, fees, deadlines, awards and
sponsors. The same applies to every surface: the homepage hero, the strip, the
masthead link, the phone button, the invitations, the poster and the share text.

- A fact the record marks *proposed* is not shown as fact.
- The venue reads "To be confirmed" until the record confirms it.
- A campaign only adds presentation: a headline, the strip's words, an
  emergency notice, pictures, where it shows and when.

**Checked before publishing.** The campaign's own words are compared with the
record (`factConflicts` in `src/lib/nkl-campaign.ts`).

- These block publication until the record or the words are corrected:
  - a date or year that is not one of the edition's days or deadlines;
  - an amount that is not an approved fee or a published award;
  - a city other than the edition's;
  - a venue that is unconfirmed or different from the confirmed one;
  - "Register now" when registration is not open;
  - "early bird" outside the early period.
- These need the publisher to confirm that the federation's records support them:
  - the WKF, the Olympics, government recognition or affiliation;
  - sponsors, guests and endorsements;
  - participation numbers and prize money.

## What the visitor sees

| Where | What | When |
|---|---|---|
| Homepage | A full-width hero as the first screen: "MMAKF presents", the edition's name and year, city, dates, individual/team and kata/kumite (from its categories), the stage, the five actions in the owner's order (24 December 2026) — Register as Athlete, Register a Team, Become a Sponsor, Coach Accreditation, Explore Championship — and a countdown. Sponsor and coach show until the event starts. The federation's introduction (tagline, Register, search) follows straight after it. | While the campaign is on and "homepage first screen" is ticked |
| karate.net.in home and events pages | A band above the page's own hero: "Championship · Organised by MMAKF", the name and year, place, dates, stage, days to the first day, and the same five actions. Every link is an absolute www.mmakf.in address tagged `utm_source=karate.net.in&utm_medium=referral&utm_campaign=nkl2027` (`src/lib/kin-league.ts`). | Whenever the homepage hero would show (`siteFlagship`, 1.5 s limit; hidden if the database is slow or down) |
| Every public MMAKF page | A one-line strip under the masthead: NKL 2027, city, dates, stage, and the right action | Not on the homepage while its hero is on, not on the league's own pages, not on forms or payments |
| Masthead | An "NKL 2027" link in the bar, outside the menu, with a green dot while registration is open; first item in the menu panel; a footer link | Hidden on phones narrower than 400 px, where the phone button does the job |
| Phones and small tablets | A register button at the foot of the screen, clear of the safe areas and the floating dock; it hides while typing, while the homepage hero's own button is visible and while the menu is open, and stays closed for the visit once dismissed | While registration is open; never on forms, payments or account pages |
| Calendar, competitions, rankings, athletes, officials, clubs, training, registration centre, search, member area | One line written for that audience, in the page, never a popup | While "invitations" is ticked |
| Edition page | Share links (WhatsApp, Facebook, X, LinkedIn, email, the phone's share sheet, which reaches Instagram, copy link), the A4 poster, and the campaign's sharing picture, search title and description | Always (share and poster); campaign values when set |
| Emergency notice | Takes the strip's place on every page, including the league's own | When the office sets one |

**Stages** follow the record by themselves (`phaseOf`). Each stage brings its
own actions and countdown:

1. Announced
2. Early registration
3. Registration open
4. Late applications
5. Registration closed
6. Draws published
7. Check-in and weigh-in
8. Competition live
9. Provisional results
10. Official results
11. Archived (the campaign stops)

Results show as provisional until the record finalises them. No score or
participation figure is simulated.

**Pictures.** The default is the 2024 JKA World Cup kumite final (CC0, no credit
needed), with a separate portrait crop for phones in `public/media/nkl/`.

- The photograph is the poster frame.
- A video, once the office adds one, loads only for visitors who have not asked
  for reduced motion or reduced data.
- There is no carousel.

## Short addresses

`/nkl` goes to `/national-karate-league`, and `/nkl/2027` goes to the edition's
page. Both redirect with 308.

`/nkl/2027/<part>` redirects with 302 to the page that already does the job.
Campaign tags (`utm_*`, `ref`) are carried along.

| Part | Goes to |
|---|---|
| register | `/enter/<code>` |
| team-registration | `/compete/<code>` |
| categories | edition page, `#cat-h` |
| eligibility | edition page, `#pol-h` (or `#cat-h`) |
| fees | edition page, `#rf-h` |
| schedule, venue | edition page |
| awards | edition page, `#aw-h` |
| documents | edition page, `#pol-h` |
| faq | edition page, `#faq-h` |
| draws, results, medal-table | `/competitions?event=<id>` |
| live | `/live` |
| sponsors, sponsorship | edition sponsorship page |
| contact | `/contact` |
| accommodation, travel, athletes, teams, media, volunteers | **404, "not published yet"**, with a link back. These parts get pages when there is real content. |

`/nkl/2027/poster.svg` is the printable A4 poster. Add `?download=1` to save it
as a file.

## Admin → National Karate League → Campaign on the website

The page is `/admin/nkl-campaign`. It also appears in the Sport menu as
"NKL campaign" and as a tab on every NKL desk.

- **On the website now:** the version that is live (or the default), the stage,
  the countdown target, which placements are on, and the facts being shown.
  It links to the desks where the facts are changed.
- **New version:** the edition, headline, strip, emergency notice, hero picture
  and phone crop (files under `/media` only, with a required description),
  video, the countdown target (first day / next deadline / none), the five
  placements, a start and end time (India time), the search title and
  description, the sharing picture, and a note. Saving creates a *draft*;
  nothing on the site changes.
- **Versions:**
  - Each version shows its check against the record.
  - **Preview** opens the homepage as that version would look. Only you see it;
    it is never cached or indexed.
  - **Publish** retires the live version in the same transaction. The database
    allows only one live version.
  - **Take down** turns the campaign off.
  - **Publish again** on a retired version is the rollback.
- **Report, last 30 days:** views, clicks, registration pages opened, shares
  and posters, by screen size, by source (campaign tag or kind of site), by
  referral code and by Indian state. Entries come from the register: started,
  confirmed (individual / team), waiting for payment over a day, and
  confirmed by state.
- **Promotion kit:** the poster, tagged links for WhatsApp, email and print, the
  short addresses and share links. Add `&ref=<academy code>` to credit an
  academy.
- **History:** every draft, publication, take-down and rollback, from the
  audit log.

**Permissions:**

- Seeing the page: `competition:read`.
- Drafting and previewing: national `competition:write`.
- Publishing, taking down and rolling back: national `competition:sanction`
  (the President or the federation administrator).

**Before anyone publishes a version**, the current open edition shows with every
placement on and only its own facts. Once a version has been published, the
versions decide.

## Counting, privately

`POST /api/campaign/event` (`src/lib/nkl-track.ts` in the browser) records the
action, the campaign tag or kind of referring site, the screen size and the
Indian state the request came from (Vercel's header), as a count per day.

- There is no cookie and no identifier.
- Nothing is sent when the browser sends Global Privacy Control or Do Not Track.
- Only people are counted: a browser driven by a program (`navigator.webdriver`) sends nothing, and the endpoint drops crawlers, monitors, scripts and headless browsers by their user agent (`countable` in `src/db/campaigns.ts`). Our own checks of the live site are therefore not in the figures.
- karate.net.in's band is counted apart: `kin_view` and `kin_click_*`.
- The admin report's "Entries paid" counts entries with an active fee entitlement (refunds revoke it); free entries are not in it.
- Requests are rate-limited.

The figures are a floor, not a total.

## Database

- `drizzle/0145_site_campaigns.sql` adds two tables:
  - `site_campaigns`: versions, with a unique index for one live version per
    campaign, and checks on state, countdown and window.
  - `campaign_metrics`: daily counts, with a unique key per day and dimension.
- `drizzle/0146_data_api_lockdown.sql` is the Data API lockdown that must
  follow any migration that adds tables.

Both migrations only add things.

## Files

- **New:**
  - `src/lib/nkl-campaign.ts`
  - `src/db/campaigns.ts`
  - `src/db/campaign.schema.ts`
  - `src/lib/nkl-track.ts`
  - `src/components/NklFlagship.astro`, `NklStrip.astro`, `NklMobileCta.astro`,
    `NklInvite.astro`, `NklShare.astro`, `NklPageView.astro`
  - `src/pages/admin/nkl-campaign.astro`
  - `src/pages/api/campaign/event.ts`
  - `src/pages/nkl/index.astro`, `src/pages/nkl/[year]/index.astro`,
    `src/pages/nkl/[year]/[section].astro`, `src/pages/nkl/[year]/poster.svg.ts`
  - `public/media/nkl/kumite-final-portrait-{480,720}.webp`
  - `tests/nkl-campaign.test.ts`
- **Changed:**
  - `src/layouts/Base.astro`: strip, bar link, menu item, footer link, phone
    button. Never on karate.net.in (which has its own band, below) or the
    operations surface.
  - `src/components/kin/KinNklBand.astro`, `src/lib/kin-league.ts`,
    `src/pages/kin/index.astro`, `src/pages/kin/events/index.astro`,
    `src/styles/kin.css`: karate.net.in's band (24 December 2026).
  - `src/pages/index.astro`: the hero first; the federation introduction under
    it without repeating the photograph.
  - `src/pages/national-karate-league/[code].astro`: sharing, card, search
    overrides, counts.
  - `src/pages/enter/[code].astro`, `src/pages/compete/[code].astro`:
    registration-start counts.
  - The ten audience pages: one invitation each.
  - `src/components/NklAdminTabs.astro`
  - `src/lib/surface.ts`: admin menu.
  - `src/db/schema.ts`

## Kept as it was

Registration (`/enter`, `/compete`), payments, the fee register, edition
settings, awards, sponsors, draws, results, the edition page's content and
structured data and the federation's homepage sections are unchanged in
behaviour. The floating dock keeps clear of the hero's link row and tests its
round rim, not only its corners. karate.net.in gained only the band.

The strip sits under the masthead rather than above it. The masthead is fixed,
so a strip above it would also have to be fixed and would cost every phone
screen a line on every scroll. In the page's flow, it scrolls away.

## Checked

On 23 December 2026, on a local build with a throwaway database:

- tests/nkl-campaign.test.ts: 31 tests;
- the full suite: all passed;
- a browser walk-through: 94 of 94.

The walk-through covered:

- **Five widths**: phone 390 × 664, small 360 × 640, tablet 768 × 1024, desk 1440 × 900, laptop 1280 × 720. The name, dates, place and Register button sit above the fold at each.
- **24 December 2026, both sites**: twelve sizes from 320 × 568 to 1920 × 1080 on www.mmakf.in's homepage and karate.net.in's home and events pages. The name and all five actions are inside the first screen at every size, and a grid of hit-tests inside each action finds nothing floating over it (the dock had sat on Explore Championship at 360 × 640).
- **Layout**: no sideways scroll; at 1000 px and wider, the words stand clear of the athletes in the picture.
- **The phone register button**: it waits while the hero's own button is on screen. It stays out of the way of forms, of typing (including a field focused on arrival, as on /search) and of the dock.
- **The strip** keeps to two lines on a phone.
- **The admin campaign page**: a draft that contradicts the record is blocked; publish, take down and roll back work; the anonymous counts reach the report.
- **The A4 poster**: every line stays inside the page in fallback fonts.

How the first screen is laid out:

- **Phone**: the photograph takes about a quarter of the screen height (160–300 px). The facts follow in one column, and the format line moves below the buttons.
- **Tablet**: the photograph takes up to 460 px. The facts sit on one row.
- **1000 px and wider**: a split screen. The photograph covers the right two thirds; the words are on the left, over a dark fade.

## Not done, and why

| Item | Needs |
|---|---|
| Downloadable QR codes per coach and academy | No library is needed: `src/lib/qr.ts` encodes QR codes in the repository. The referral links and their download page are the next batch. |
| Hindi and Assamese pages | Reviewed translations from the office. Machine translation would be AI content and would need review and disclosure first. |
| Hero video, campaign photography | Licensed footage or the federation's own photographs, uploaded under `/media/nkl/`. |
| Shareable graphics per result, medal or academy | Built on the poster pattern once draws and results exist. |
| Accommodation, travel, volunteers, media, athletes and teams pages | Real content, such as hotel blocks and accreditation, from the office. |
| Bulk athlete import, save-and-resume, correction requests on entries | Changes to the registration engine. The current journeys are unchanged. |
| Livestream embeds, live tatami schedule on the public page | A streaming provider, plus the Tatami OS public view. |

## The office's inputs

1. Confirm the venue on the edition (Edition settings). It shows as "To be
   confirmed" until then.
2. Optionally publish a campaign version with a headline. Until then the
   default shows.
3. Approve the fees and their windows (Registration fees and deadlines). The
   stage line and the deadline countdown follow them.
4. Provide photographs or video you hold the rights to, if the default
   photograph is to be replaced.
