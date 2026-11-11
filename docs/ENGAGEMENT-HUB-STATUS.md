# Floating dock, support, notifications and intelligence: status

The brief of 11 November 2026 (Enterprise Intelligence; Floating Navigation
and Engagement Hub; User Intelligence and Personalisation; Master Design
Reference) is being built in phases. This file records what is done, with its
evidence, and what each remaining phase needs. Nothing here is deployed until
the owner deploys it.

## Phase 1: the floating dock (done, not deployed)

| Item | Where | Evidence |
|---|---|---|
| Fixed bottom bar and separate WhatsApp button replaced by one floating dot | `src/layouts/Base.astro`, `src/components/FloatingDock.astro` | `tests/floating-dock.test.ts`, `tests/site-rules-2026-11-08.test.ts` |
| Charcoal dot, gold ring, nine gold dots, slow breathing glow | `FloatingDock.astro` styles | browser screenshots, phone and desktop |
| Press squashes it like rubber; opening grows the surface on a damped spring with unevenly bulging corners and squash-and-stretch | `src/lib/dock-physics.ts` (`springStep`, `morphRadii`, `stretchFromVelocity`) | unit tests: overshoot, settling time, radii |
| Six destinations by existing routes (Courses `/courses`, Shop `/shop`, Pay `/fees`, Clubs `/clubs`, My MMAKF `/my`, Events `/events`), staggered entry, current section marked | `FloatingDock.astro` | browser run |
| "Talk to MMAKF": WhatsApp (real office staff) and Contact | `FloatingDock.astro` | browser run |
| Drag with elastic edges, snap to the nearest side, versioned remembered position, corrupt values replaced | `dock-physics.ts` | unit tests; browser run on phone, tablet, desktop |
| Keyboard: Enter opens, focus moves in, Escape closes and returns focus; outside click closes; "Move to the left/right" button replaces dragging (WCAG 2.5.7) | `FloatingDock.astro` | browser run |
| Keeps off buttons, form fields and the shop basket bar; hides while typing | `nearestFreeY`, `data-dock-avoid` | browser run on 5 pages at 3 scroll depths |
| Reduced motion: no breathing, no rubber, short fade | CSS and script | browser run with reduced motion |
| No animation library added; hidden (not dead) without JavaScript | `package.json` unchanged | unit test |

Browser acceptance run: 88 checks across phone (390 px), tablet (820 px),
desktop (1280 px) and reduced motion, all passing.

## What the rest of the brief needs before it is built

| Phase | Needs first | Why |
|---|---|---|
| Live human support in the dock (conversations, queue, assignment, typing, read receipts, attachments) | Who answers and when; a staff role for it; a real-time transport (Vercel functions do not hold WebSockets: a hosted channel or short polling) | A chat window with nobody behind it would be a broken promise. Until then the dock offers WhatsApp, which real staff answer. |
| Web push and the in-app notification centre | VAPID key pair in the Vercel project (never in code); routing rules per role; the privacy notice in force | Push needs consent recorded against a published notice. |
| First-party behavioural events, journeys, funnels, segments, location | The privacy notice (audit ISS-01) and a consent model; children's data rules (DPDP s.9) | The brief itself requires notice and consent first; many members are children. The dock already emits `mmakf:dock` events in the page for this layer to collect; nothing is sent anywhere today. |
| Recommendations and personalisation | The event layer above, with enough real data | Recommendations without data would be invented. |
| Business, financial and federation intelligence dashboards | An inventory of existing metrics (finance, fee register, orders, memberships, gradings, command-centre registers) and agreed definitions | The admin already has finance, attention registers and reports; the next step is one metric dictionary, not new dashboards on new numbers. |
| Forecasting, anomaly detection, analytics assistant | The dashboards above, with history | A forecast needs a validated series; none is invented. |
