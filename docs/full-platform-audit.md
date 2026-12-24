# Full platform audit — MMAKF and Karate India Network

Phase 0 of the owner's master corrective brief (23 December 2026). This audit was made from the code and a local preview of it. The production sites were not re-crawled in this round: the live findings are the ones the brief reports, each reproduced from the code.

## The platform

- **One codebase, two public sites**:
  - www.mmakf.in: the federation;
  - www.karate.net.in: Karate India Network, served from `src/pages/kin/*` by host.
- **Also served**: admin.mmakf.in, the office; the employee portal.
- **Hosting and stack**: Vercel (team edurankai, project mmakf). Astro 7, server-rendered. Postgres (Supabase) through drizzle.
- **Routes**: 411, listed in docs/route-inventory.csv, written by `node scripts/inventory.ts`.

| Site | Pages | Endpoints |
|---|---|---|
| www.mmakf.in (public) | 176 | 10 |
| admin | 103 | — |
| karate.net.in | 31 | 3 |
| employee portal | 5 | — |
| `/api/*` (both hosts) | — | 83 |

- **Roles**: 37, each with its actions, in docs/role-permission-matrix.md (from `src/lib/rbac.ts`).

## How it was audited

1. **Every live issue in the brief** was traced to its code, and the root cause is recorded in docs/defect-register.md.
2. **Every "Create an account" entry point** was followed to the account form and on to where it lands after sign-in. The result is docs/user-journey-matrix.csv. A page that answers 200 was not taken as working: the intended person had to be able to finish the intended task in a browser.
3. **Recovery** was read end to end (pages, API, database functions) and rated against brief section 09. See docs/authentication-workflows.md.
4. **Payments** were read from the provider layer to the webhook and reconciliation. See docs/payment-workflows.md. No real transaction was made.
5. **The fee register** was checked entry by entry for the admission rule:
   - 87 fees;
   - 17 say "no admission" (all extra classes), and none of them carries it;
   - 30 course and training fees carry it for a new student.

## Findings

| Area | Finding | Where it stands |
|---|---|---|
| Registration | The account form asked every newcomer for a training course, whatever they came for. Several entry points dropped where the person was going. | Fixed: issues 1, 2 (part), 5, 6, 7 |
| Checkout | Delivery text was shown for a basket with only courses or fees | Fixed: issue 3 |
| Fees | Extra-class rows led to a page naming the ₹500 admission. The charge itself was always right. | Fixed: issue 4 |
| Recovery | Date of birth, registration code, recovery questions and emailed plain-text passwords were all self-service ways in | Withdrawn: issue 12 |
| Language | Rule-speak on public pages ("confers nothing", "on this deployment") | Part fixed: issue 15 |
| Registration Centre | One dropdown of about 40 choices | Fixed: issue 8 |
| Karate India Network | Enquiries but no direct purchase; no customer accounts | Open: issues 9–11 |
| NKL visibility | League and sponsorship far down the page | Campaign built, not deployed: issue 13 |
| Recruitment | Evaluation and application problems | Open: issue 14 and the recruitment brief |
| Payments | No "do not pay again" message when money may have left; the basket only in the browser; some states missing | Open: docs/payment-workflows.md |

docs/remaining-work.md has the full list.
