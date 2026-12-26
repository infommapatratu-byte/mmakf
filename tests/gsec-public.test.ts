// KIN Global Security, public release part 1 (records kept privately: D-005,
// D-013, D-015): the catalogue, where each service stands, the approvals that
// make a page public, what each page shows, the menu entry, and the closing of
// the super administrator's way into a security account (S1). The database
// parts run on a throwaway PGlite with every migration.
process.env.ADMIN_SESSION_SECRET = 'gsec-public-secret-0123456789abcdef';
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { totp } from '../src/lib/mfa';
import { startMfaEnrolment, confirmMfaEnrolment, resetMfa } from '../src/db/mfa-accounts';
import { resetPassword } from '../src/db/accounts';
import { gsecAccess, gsecCan, enrolGsecStaff, grantGsecRole, bootstrapFirstDirector, verifyGsecAudit } from '../src/db/gsec';
import { isGsecMember, GSEC_MEMBER_RESET_REFUSAL } from '../src/db/gsec-guard';
import {
  setServiceStatus, currentAvailability, availabilityHistory, unitStates, approveUnits, withdrawUnit, publicSecurityState, gsecPublicOverview,
} from '../src/db/gsec-public';
import {
  GSEC_SERVICES, GSEC_AUDIENCES, GSEC_STATUSES, STATUS_INFO, STATUS_FLOW, REGULATED_STATUSES, nextStatuses, publicServices, serviceBySlug,
  serviceByCode, servicesFor, type GsecStatus,
} from '../src/lib/gsec/catalogue';
import {
  gsecUnits, unitHash, unitStrings, unitPath, UNIT_HOME, UNIT_SERVICES, serviceUnit, audienceUnit, isGsecUnit, KIN_CONTACT_NOTE, HOME,
  SERVICES_INDEX, FRAME, type GsecUnit,
} from '../src/lib/gsec/copy';
import { gsecConfig, type GsecConfig } from '../src/lib/gsec/config';
import {
  homeView, servicesView, serviceView, audienceView, audiencePublic, unitView, unitPublic, sitemapEntries, renderSecuritySitemap, viewStrings,
  layoutOf, wordsNotShown, type ViewState,
} from '../src/lib/gsec/views';
import { canOrder, standingIn, STARTING_STATUS, type Standing } from '../src/lib/gsec/standing';
import { securityHomeLive, forgetSecurityMenu } from '../src/lib/gsec/menu';
import { COUNTRIES, countryName } from '../src/lib/gsec/places';
import { appendGsecAuditRun, gsecMemberRun } from '../src/lib/gsec/audit-chain';
import { GSEC_ROLE_ACTIONS } from '../src/lib/gsec/roles';
import { kinRewrite } from '../src/lib/kin';
import { renderKinRobots, kinSitemapPaths } from '../src/lib/kin-seo';
import { DYNAMIC_ROUTE_POLICY } from '../src/lib/seo';

const read = (f: string) => readFileSync(f, 'utf8');
const CFG: GsecConfig = gsecConfig({});
let db: any; let client: PGlite;
const T0 = new Date('2026-12-26T06:00:00Z');
const at = (sec: number) => new Date(T0.getTime() + sec * 1000);
let clock = 600;
/** A later moment for each step-up, so every code is a fresh one. */
const tick = () => at((clock += 60));
const secrets = new Map<number, string>();
const me = (userId: number) => ({ via: 'user', principal: { userId } });
const code = (userId: number, when: Date) => totp(secrets.get(userId)!, when);

async function account(email: string, roles: string[] = []) {
  const [u] = await db.insert(s.users).values({ email }).returning({ id: s.users.id });
  for (const role of roles) await db.insert(s.roleBindings).values({ userId: u.id, role, scopeType: 'national', scopeId: null, status: 'active' } as any);
  const e = await startMfaEnrolment(db, u.id);
  await confirmMfaEnrolment(db, u.id, totp(e.secret, T0), T0);
  secrets.set(u.id, e.secret);
  return u.id as number;
}
/** After enrolment the holder sets up two-step sign-in again, if enrolment cleared it (src/db/gsec.ts enrolGsecStaff). */
async function holderSetsUp(userId: number, when: Date) {
  const [u] = await db.select({ enrolled: s.users.mfaEnrolledAt }).from(s.users).where(eq(s.users.id, userId));
  if (u.enrolled) return;
  const e = await startMfaEnrolment(db, userId);
  await confirmMfaEnrolment(db, userId, totp(e.secret, when), when);
  secrets.set(userId, e.secret);
}
async function migrated(c: PGlite) {
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of read(`drizzle/${f}`).split('--> statement-breakpoint')) if (st.trim()) await c.exec(st.trim());
  }
}
const run = (tx: any) => (text: string, params?: unknown[]) => tx.query(text, params as any[]).then((r: any) => r.rows as any[]);

let DIR: number, COMP: number, ADM: number, AN: number, SUPER: number, OTHER: number;
const NAMES = { DIR: 'Asha Director', COMP: 'Chitra Compliance', ADM: 'Dev Administrator', AN: 'Esha Analyst' };

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s });
  await migrated(client);
  DIR = await account('director@karate.net.in');
  COMP = await account('compliance@karate.net.in');
  ADM = await account('gsecadmin@karate.net.in');
  AN = await account('analyst@karate.net.in');
  SUPER = await account('root@karate.net.in', ['SUPER_ADMIN']);
  OTHER = await account('plain@karate.net.in', ['KIN_STAFF']);
  await client.transaction((tx) => bootstrapFirstDirector(run(tx), { email: 'director@karate.net.in', displayName: NAMES.DIR, operator: 'test' }, at(60)));
  const dir = await gsecAccess(db, me(DIR), at(60));
  let t = 60;
  for (const [email, name, role] of [['compliance@karate.net.in', NAMES.COMP, 'GSEC_COMPLIANCE'], ['gsecadmin@karate.net.in', NAMES.ADM, 'GSEC_ADMIN'], ['analyst@karate.net.in', NAMES.AN, 'GSEC_ANALYST']]) {
    const st = await enrolGsecStaff(db, dir, { email, displayName: name }, at(t));
    await holderSetsUp(st.userId, at(t));
    t += 120;
    await grantGsecRole(db, dir, { staffId: st.id, role, reason: 'Public release, part one', code: code(DIR, at(t)) }, at(t));
  }
});

// ─── The catalogue ─────────────────────────────────────────────────────────

describe('the catalogue', () => {
  it('defines each service once, in its area of work, with what it would be, need and never do', () => {
    expect(GSEC_SERVICES).toHaveLength(38);
    expect(new Set(GSEC_SERVICES.map((x) => x.code)).size).toBe(38);
    expect(new Set(GSEC_SERVICES.map((x) => x.slug)).size).toBe(38);
    for (const x of GSEC_SERVICES) {
      // The same pattern the table's own check holds (drizzle/0158).
      expect(x.code, x.code).toMatch(/^[A-Z]{3}-[A-Z0-9-]{2,40}$/);
      expect(x.code.startsWith(`${x.division}-`), x.code).toBe(true);
      expect(x.slug, x.code).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect([...GSEC_AUDIENCES, 'services', 'admin'] as string[]).not.toContain(x.slug);
      expect(x.wouldBe.length, x.code).toBeGreaterThan(60);
      expect(x.delivery.length, x.code).toBeGreaterThan(5);
      expect(x.needs.length, x.code).toBeGreaterThan(0);
      expect(x.limits.length, x.code).toBeGreaterThan(0);
      expect(x.audiences.length, x.code).toBeGreaterThan(0);
      for (const a of x.audiences) expect(GSEC_AUDIENCES as readonly string[], x.code).toContain(a);
    }
  });

  it('gives no page to matrimonial investigation, and keeps the two sensitive services off every audience page', () => {
    expect(publicServices()).toHaveLength(37);
    expect(serviceBySlug('matrimonial-investigation')).toBeNull();
    expect(serviceByCode('INV-MATRIMONIAL')?.public).toBe(false);
    expect(publicServices().filter((x) => x.sensitive).map((x) => x.slug).sort()).toEqual(['domestic-staff-verification', 'pre-matrimonial-verification']);
    for (const a of GSEC_AUDIENCES) expect(servicesFor(a).filter((x) => x.sensitive || !x.public), a).toEqual([]);
    expect(gsecUnits()).toHaveLength(44);
    expect(gsecUnits().filter((u) => u.startsWith('service:'))).toHaveLength(37);
    expect(isGsecUnit('service:matrimonial-investigation')).toBe(false);
  });

  it('a service that needs a licence moves only among Research, Awaiting authorisation and Discontinued', () => {
    const regulated = GSEC_SERVICES.filter((x) => x.regulated);
    expect(regulated.map((x) => x.code)).toContain('ACA-COURSES');
    expect(regulated.filter((x) => x.division === 'PRO')).toHaveLength(10);
    for (const x of regulated) for (const from of GSEC_STATUSES) {
      for (const to of nextStatuses(x, from)) expect([...REGULATED_STATUSES, 'available'], `${x.code} ${from}→${to}`).toContain(to);
    }
  });

  it('every status but Available says the service is not offered, and none claims more than is recorded', () => {
    for (const st of GSEC_STATUSES) {
      if (st === 'available') continue;
      expect(STATUS_INFO[st].meaning, st).toMatch(/\bNot offered\b/);
      expect(STATUS_INFO[st].brief, st).toMatch(/^Not offered(; no partner is contracted)?$/);
      // Discontinued is reached before any offer too, so nothing says the service once was offered.
      expect(`${STATUS_INFO[st].meaning} ${STATUS_INFO[st].brief}`, st).not.toMatch(/no longer|was offered|used to/i);
    }
    // A card shows the label and the brief only: Partner onboarding says no partner is contracted there too.
    expect(STATUS_INFO.partner_onboarding.brief).toBe('Not offered; no partner is contracted');
    for (const from of ['research', 'planned', 'under_development', 'partner_onboarding'] as GsecStatus[]) expect(STATUS_FLOW[from]).not.toContain('available');
    expect(STARTING_STATUS).toBe('research');
  });

  it('nothing can be ordered: only where Available and with an approved price, and neither exists', () => {
    for (const st of GSEC_STATUSES) expect(canOrder({ status: st }), st).toBe(false);
    expect(canOrder({ status: 'available' }, true)).toBe(true);
    expect(canOrder({ status: 'planned' }, true)).toBe(false);
  });
});

// ─── No claim the records do not support (C28) ─────────────────────────────

describe('the public words claim nothing that is not recorded', () => {
  const all = [...new Set([...gsecUnits().flatMap((u) => unitStrings(u, CFG)), KIN_CONTACT_NOTE, ...GSEC_SERVICES.flatMap((x) => [x.name, x.wouldBe, x.delivery, ...x.needs, ...x.limits])])];

  it('no licence, certification, team, office, customer, partner, figure, price or contact', () => {
    const CLAIMS: Array<[string, RegExp]> = [
      ['a licence or approval held', /\b(is|are|we're|we are|fully)\s+(licensed|certified|accredited|registered|empanelled|approved)\b/i],
      ['an ISO or other certificate', /\bISO\s?\d{4,5}\b|\bcertified by\b|\baccredited by\b/i],
      ['round-the-clock cover', /\b24\s?[x×/]\s?7\b|\bround[- ]the[- ]clock\b/i],
      ['a price', /₹|\bRs\.?\s?\d|\bINR\b|\$\s?\d|\bper (hour|day|month)\b/i],
      ['a count of anything', /\b\d{2,}\+?\s+(clients|customers|cases|years|agents|officers|guards|offices|cities|countries|experts|investigators)\b/i],
      ['a boast', /\b(trusted by|leading|best[- ]in|world[- ]class|no\.?\s?1|number one|india'?s (first|largest|best))\b/i],
      ['people or places it has', /\bour (team|offices?|clients|customers|partners|experts|agents|investigators|officers|guards|network|staff)\b/i],
      ['a way to make contact', /\bcall us\b|\bwhatsapp\b|\+\d{2}[\s-]?\d|\b\d{10}\b|\b(tele)?phone( number)?:|@[a-z0-9-]+\.[a-z]/i],
      ['a promise of a result', /\bguaranteed?\b(?! anyone)|\b100\s?%/i],
    ];
    const found = all.flatMap((t) => CLAIMS.filter(([, re]) => re.test(t)).map(([what]) => `${what}: ${t}`));
    expect(found).toEqual([]);
  });

  it('every service is described as what it would be, never as an offer', () => {
    for (const x of GSEC_SERVICES) {
      for (const t of [x.wouldBe, x.delivery, ...x.needs, ...x.limits]) expect(t, x.code).not.toMatch(/\b(we offer|we provide|we deliver|book now|order now|get started|contact us|enquire|sign up)\b/i);
    }
  });

  it('never names a page or address the security business does not have', () => {
    for (const t of all) {
      expect(t).not.toMatch(/mailto:|\/we\/contact|mmakf/i);
      expect(t).not.toMatch(/https?:\/\//);
    }
  });
});

// ─── Where each service stands ─────────────────────────────────────────────

describe('where each service stands', () => {
  it('a compliance officer records a status with a reason and a fresh code; it is audited without the reason', async () => {
    const comp = await gsecAccess(db, me(COMP), tick());
    const when = tick();
    const row = await setServiceStatus(db, comp, { serviceCode: 'CYB-ENTERPRISE', status: 'planned', reason: 'Scoping the assessment method', code: code(COMP, when) }, when);
    expect(row).toMatchObject({ serviceCode: 'CYB-ENTERPRISE', country: 'IN', region: null, status: 'planned', setByUserId: COMP });
    expect(standingIn(await currentAvailability(db), 'CYB-ENTERPRISE').status).toBe('planned');
    const [audit] = await db.select().from(s.gsecAudit).orderBy(sql`id desc`).limit(1);
    expect(audit).toMatchObject({ action: 'service.status', entity: 'gsec_service_availability', entityRef: String(row.id) });
    expect(audit.detail).toEqual({ service: 'CYB-ENTERPRISE', country: 'IN', region: null, from: 'research', to: 'planned' });
    expect(JSON.stringify(audit.detail)).not.toContain('Scoping');
    expect((await verifyGsecAudit(db)).ok).toBe(true);
    // A state of its own, read before the whole country.
    const w2 = tick();
    await setServiceStatus(db, comp, { serviceCode: 'CYB-ENTERPRISE', country: 'in', region: 'jh', status: 'under_development', reason: 'Pilot in Jharkhand first', code: code(COMP, w2) }, w2);
    const av = await currentAvailability(db);
    expect(standingIn(av, 'CYB-ENTERPRISE', 'IN', 'JH').status).toBe('under_development');
    expect(standingIn(av, 'CYB-ENTERPRISE', 'IN', 'KA').status).toBe('planned');
    expect(standingIn(av, 'CYB-AI').status).toBe('research');
    const hist = await availabilityHistory(db, comp);
    expect(hist[0]).toMatchObject({ serviceCode: 'CYB-ENTERPRISE', region: 'JH', setBy: NAMES.COMP, reason: 'Pilot in Jharkhand first' });
  });

  it('refuses what the catalogue does not allow, before asking for a code', async () => {
    const comp = await gsecAccess(db, me(COMP), tick());
    const an = await gsecAccess(db, me(AN), tick());
    const base = { serviceCode: 'CYB-AI', status: 'planned', reason: 'Scoping', code: '000000' };
    await expect(setServiceStatus(db, an, base, tick())).rejects.toMatchObject({ code: 'forbidden' });
    await expect(setServiceStatus(db, comp, { ...base, serviceCode: 'NOT-A-SERVICE' }, tick())).rejects.toMatchObject({ code: 'no_service' });
    await expect(setServiceStatus(db, comp, { ...base, country: 'ZZ' }, tick())).rejects.toMatchObject({ code: 'bad_country' });
    await expect(setServiceStatus(db, comp, { ...base, region: 'J-H' }, tick())).rejects.toMatchObject({ code: 'bad_region' });
    await expect(setServiceStatus(db, comp, { ...base, status: 'launched' }, tick())).rejects.toMatchObject({ code: 'bad_status' });
    await expect(setServiceStatus(db, comp, { ...base, reason: 'x' }, tick())).rejects.toMatchObject({ code: 'reason_required' });
    await expect(setServiceStatus(db, comp, { ...base, status: 'research' }, tick())).rejects.toMatchObject({ code: 'same' });
    // Paused describes a service that was offered.
    await expect(setServiceStatus(db, comp, { ...base, status: 'temporarily_unavailable' }, tick())).rejects.toMatchObject({ code: 'not_allowed' });
    // A service that needs a licence is not "planned" before it has one.
    await expect(setServiceStatus(db, comp, { ...base, serviceCode: 'PRO-PERSONAL' }, tick())).rejects.toMatchObject({ code: 'not_allowed', message: expect.stringContaining('needs a licence') });
    // Awaiting authorisation says an application was made: its authority and reference are required.
    await expect(setServiceStatus(db, comp, { ...base, status: 'awaiting_authorisation' }, tick())).rejects.toMatchObject({ code: 'application_required' });
    // A wrong code changes nothing.
    await expect(setServiceStatus(db, comp, base, tick())).rejects.toMatchObject({ code: 'bad_code' });
    expect(standingIn(await currentAvailability(db), 'CYB-AI').status).toBe('research');
  });

  it('ATTACK: Available cannot be set, by the application or by a statement straight to the table', async () => {
    const comp = await gsecAccess(db, me(COMP), tick());
    const w = tick();
    await setServiceStatus(db, comp, { serviceCode: 'PRO-EVENT', status: 'awaiting_authorisation', reason: 'Application made in Jharkhand', authority: 'Controlling Authority, Jharkhand', applicationRef: 'TEST-APP-1', code: code(COMP, w) }, w);
    // The move is allowed from there, and the gate still refuses it: the compliance records do not exist.
    await expect(setServiceStatus(db, comp, { serviceCode: 'PRO-EVENT', status: 'available', reason: 'Licence granted', code: '000000' }, tick())).rejects.toMatchObject({ code: 'not_authorised' });
    await expect(client.exec("INSERT INTO gsec_service_availability (service_code, status, reason) VALUES ('PRO-EVENT', 'available', 'forced')")).rejects.toThrow(/availability_gate/);
    for (const q of ["UPDATE gsec_service_availability SET status = 'planned' WHERE id = 1", 'DELETE FROM gsec_service_availability WHERE id = 1', 'TRUNCATE gsec_service_availability']) {
      await expect(client.exec(q), q).rejects.toThrow(/append_only/);
    }
    // The table's own checks hold without the application.
    await expect(client.exec("INSERT INTO gsec_service_availability (service_code, status, reason) VALUES ('PRO-EVENT', 'awaiting_authorisation', 'no reference')")).rejects.toThrow();
    await expect(client.exec("INSERT INTO gsec_service_availability (service_code, status, reason) VALUES ('PRO-EVENT', 'launched', 'not a status')")).rejects.toThrow();
    expect(standingIn(await currentAvailability(db), 'PRO-EVENT').status).toBe('awaiting_authorisation');
  });
});

// ─── Approvals ─────────────────────────────────────────────────────────────

describe('a page is public only while its approval covers its words', () => {
  it('nothing is public until a director approves it', async () => {
    const states = await unitStates(db, CFG);
    const state = await publicSecurityState(db, CFG);
    expect(states.size).toBe(44);
    for (const [u, v] of states) {
      expect(v.state, u).toBe('awaiting_review');
      expect(v.hash, u).toBe(unitHash(u, CFG));
      expect(unitPublic(state, u), u).toBe(false);
    }
    expect(sitemapEntries(state)).toEqual([]);
  });

  it('the approval names the director signed in, and refuses words changed after they were shown', async () => {
    const dir = await gsecAccess(db, me(DIR), tick());
    const comp = await gsecAccess(db, me(COMP), tick());
    const good = { items: [{ unit: UNIT_HOME, hash: unitHash(UNIT_HOME, CFG) }], qualification: 'Director, KIN Global Security', confirm: 'yes', code: '000000' };
    await expect(approveUnits(db, comp, good, CFG, tick())).rejects.toMatchObject({ code: 'forbidden' });
    await expect(approveUnits(db, dir, { ...good, items: [{ unit: UNIT_HOME, hash: 'f'.repeat(64) }] }, CFG, tick())).rejects.toMatchObject({ code: 'changed' });
    await expect(approveUnits(db, dir, { ...good, items: [{ unit: 'service:matrimonial-investigation', hash: 'x' }] }, CFG, tick())).rejects.toMatchObject({ code: 'bad_unit' });
    await expect(approveUnits(db, dir, { ...good, items: [] }, CFG, tick())).rejects.toMatchObject({ code: 'none' });
    await expect(approveUnits(db, dir, { ...good, qualification: 'x' }, CFG, tick())).rejects.toMatchObject({ code: 'qualification_required' });
    await expect(approveUnits(db, dir, { ...good, confirm: 'no' }, CFG, tick())).rejects.toMatchObject({ code: 'confirm_required' });
    await expect(approveUnits(db, dir, good, CFG, tick())).rejects.toMatchObject({ code: 'bad_code' });
    expect(await db.select().from(s.gsecContentApprovals)).toHaveLength(0);
    const w = tick();
    const r = await approveUnits(db, dir, { ...good, legalReview: 'Counsel, reference TEST-1', code: code(DIR, w), reviewerName: 'Somebody Else' } as any, CFG, w);
    expect(r.approved).toEqual([UNIT_HOME]);
    const [row] = await db.select().from(s.gsecContentApprovals);
    expect(row).toMatchObject({ unit: UNIT_HOME, contentHash: unitHash(UNIT_HOME, CFG), reviewerUserId: DIR, reviewerName: NAMES.DIR, reviewerQualification: 'Director, KIN Global Security', legalReview: 'Counsel, reference TEST-1', withdrawnAt: null });
    const [audit] = await db.select().from(s.gsecAudit).orderBy(sql`id desc`).limit(1);
    expect(audit).toMatchObject({ action: 'copy.approve', entity: 'gsec_content_approvals', entityRef: String(row.id) });
    expect(audit.detail).toEqual({ unit: UNIT_HOME, hash: unitHash(UNIT_HOME, CFG), superseded: null });
    const state = await publicSecurityState(db, CFG);
    expect(state.units.get(UNIT_HOME)!.state).toBe('published');
    expect(unitPublic(state, UNIT_HOME)).toBe(true);
    // Approved and public already: nothing to do.
    await expect(approveUnits(db, dir, { ...good, code: '000000' }, CFG, tick())).rejects.toMatchObject({ code: 'same' });
  });

  it('a change of brand or operating entity takes a page down until it is approved again, which supersedes the old approval', async () => {
    const other: GsecConfig = { ...CFG, legalEntity: 'Test Entity Private Limited' };
    expect(unitHash(UNIT_HOME, other)).not.toBe(unitHash(UNIT_HOME, CFG));
    expect(unitHash(UNIT_HOME, { ...CFG, brand: 'Another Brand' })).not.toBe(unitHash(UNIT_HOME, CFG));
    expect(new Set(gsecUnits().map((u) => unitHash(u, CFG))).size).toBe(44);
    expect((await unitStates(db, other)).get(UNIT_HOME)!.state).toBe('changed');
    expect(unitPublic(await publicSecurityState(db, other), UNIT_HOME)).toBe(false);
    const dir = await gsecAccess(db, me(DIR), tick());
    const w = tick();
    await approveUnits(db, dir, { items: [{ unit: UNIT_HOME, hash: unitHash(UNIT_HOME, other) }], qualification: 'Director', confirm: 'yes', code: code(DIR, w) }, other, w);
    const rows = await db.select().from(s.gsecContentApprovals).orderBy(s.gsecContentApprovals.id);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ withdrawnByUserId: DIR, withdrawReason: 'Superseded by a newer approval.' });
    expect(rows[0].withdrawnAt).not.toBeNull();
    expect(rows[1]).toMatchObject({ contentHash: unitHash(UNIT_HOME, other), withdrawnAt: null });
    expect((await unitStates(db, other)).get(UNIT_HOME)!.state).toBe('published');
    expect((await unitStates(db, CFG)).get(UNIT_HOME)!.state).toBe('changed');
  });

  it('ATTACK: the table keeps one approval in force per page, and never loses or rewrites one', async () => {
    const [live] = await db.select().from(s.gsecContentApprovals).where(sql`withdrawn_at is null`);
    const ins = (withdrawn: string) => `INSERT INTO gsec_content_approvals (unit, content_hash, reviewer_staff_id, reviewer_user_id, reviewer_name, reviewer_qualification${withdrawn ? ', withdrawn_at, withdrawn_by_user_id, withdraw_reason' : ''}) VALUES ('home', '${'a'.repeat(64)}', ${live.reviewerStaffId}, ${DIR}, 'Forger', 'Director'${withdrawn})`;
    await expect(client.exec(ins(''))).rejects.toThrow();
    await expect(client.exec(ins(`, now(), ${DIR}, 'Born withdrawn'`))).rejects.toThrow();
    // A restore (scripts/backup.mjs sets mmakf.restoring for its transaction) loads approvals already withdrawn, as they were kept.
    await client.exec(`BEGIN; SELECT set_config('mmakf.restoring', 'on', true); ${ins(`, now(), ${DIR}, 'Superseded by a newer approval.'`)}; ROLLBACK;`);
    // Even then, never a second approval in force.
    await expect(client.exec(`BEGIN; SELECT set_config('mmakf.restoring', 'on', true); ${ins('')}; COMMIT;`)).rejects.toThrow();
    await client.exec('ROLLBACK').catch(() => {});
    for (const q of [
      `UPDATE gsec_content_approvals SET content_hash = '${'b'.repeat(64)}' WHERE id = ${live.id}`,
      `UPDATE gsec_content_approvals SET reviewer_name = 'Someone' WHERE id = ${live.id}`,
      `DELETE FROM gsec_content_approvals WHERE id = ${live.id}`,
      'TRUNCATE gsec_content_approvals',
    ]) await expect(client.exec(q), q).rejects.toThrow();
    // A withdrawn approval cannot be brought back.
    const [old] = await db.select().from(s.gsecContentApprovals).where(sql`withdrawn_at is not null`);
    await expect(client.exec(`UPDATE gsec_content_approvals SET withdrawn_at = NULL, withdrawn_by_user_id = NULL, withdraw_reason = NULL WHERE id = ${old.id}`)).rejects.toThrow();
    expect(await db.select().from(s.gsecContentApprovals)).toHaveLength(2);
  });

  it('compliance can take a page down at once, with a reason and no code; an analyst cannot', async () => {
    const other: GsecConfig = { ...CFG, legalEntity: 'Test Entity Private Limited' };
    const an = await gsecAccess(db, me(AN), tick());
    const comp = await gsecAccess(db, me(COMP), tick());
    await expect(withdrawUnit(db, an, { unit: UNIT_HOME, reason: 'Not right' }, tick())).rejects.toMatchObject({ code: 'forbidden' });
    await expect(withdrawUnit(db, comp, { unit: UNIT_HOME, reason: 'x' }, tick())).rejects.toMatchObject({ code: 'reason_required' });
    await expect(withdrawUnit(db, comp, { unit: UNIT_SERVICES, reason: 'Never approved' }, tick())).rejects.toMatchObject({ code: 'not_public' });
    await withdrawUnit(db, comp, { unit: UNIT_HOME, reason: 'Counsel asked for a change' }, tick());
    const v = (await unitStates(db, other)).get(UNIT_HOME)!;
    expect(v.state).toBe('withdrawn');
    expect(v.withdrawn?.reason).toBe('Counsel asked for a change');
    const [audit] = await db.select().from(s.gsecAudit).orderBy(sql`id desc`).limit(1);
    expect(audit).toMatchObject({ action: 'copy.withdraw' });
    expect(audit.detail).toEqual({ unit: UNIT_HOME });
    expect((await verifyGsecAudit(db)).ok).toBe(true);
    // The overview counts what is so.
    const o = await gsecPublicOverview(db, comp, CFG);
    expect(o).toMatchObject({ services: 37, defined: 38, availableAnywhere: 0, pages: 44, published: 0, changed: 0 });
  });

  it('who may do what with the pages and the statuses', () => {
    const can = (role: keyof typeof GSEC_ROLE_ACTIONS, a: string) => (GSEC_ROLE_ACTIONS[role] as readonly string[]).includes(a);
    expect(can('GSEC_DIRECTOR', 'gsec.copy:publish')).toBe(true);
    for (const r of Object.keys(GSEC_ROLE_ACTIONS) as Array<keyof typeof GSEC_ROLE_ACTIONS>) {
      if (r !== 'GSEC_DIRECTOR') expect(can(r, 'gsec.copy:publish'), r).toBe(false);
      if (r !== 'GSEC_DIRECTOR' && r !== 'GSEC_COMPLIANCE') expect(can(r, 'gsec.services:write'), r).toBe(false);
    }
    expect(can('GSEC_ADMIN', 'gsec.copy:withdraw')).toBe(true);
    expect(can('GSEC_AUDITOR', 'gsec.copy:withdraw')).toBe(false);
  });
});

// ─── What a page shows ─────────────────────────────────────────────────────

const APPROVAL = { reviewerName: 'Asha Director', reviewerQualification: 'Director, KIN Global Security', approvedAt: new Date('2026-12-26T06:00:00Z') };
function stateWith(live: GsecUnit[], availability = new Map<string, Standing[]>(), cfg: GsecConfig = CFG): ViewState {
  return {
    cfg, availability,
    units: new Map(gsecUnits().map((u) => [u, live.includes(u) ? { state: 'published', approval: APPROVAL } : { state: 'awaiting_review', approval: null }])),
  };
}
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The words a set of approved pages covers: each string exactly, or a template of them filled in. */
function covered(units: GsecUnit[], cfg: GsecConfig = CFG, extra: string[] = []) {
  const exact = new Set<string>(extra);
  const templates: RegExp[] = [];
  for (const u of units) for (const t of unitStrings(u, cfg)) {
    if (/\{\w+\}/.test(t)) templates.push(new RegExp(`^${t.split(/\{\w+\}/).map(esc).join('(.+?)')}$`, 's'));
    else exact.add(t);
  }
  return (t: string) => exact.has(t) || templates.some((r) => r.test(t));
}
const uncovered = (strings: string[], ok: (t: string) => boolean) => strings.filter((t) => !ok(t));

describe('what each page shows', () => {
  it('ATTACK: a page approved alone shows only its own approved words: nothing of a page that is not public', () => {
    for (const u of gsecUnits()) {
      const v = unitView(stateWith([u]), u);
      expect(uncovered(viewStrings(v), covered([u])), u).toEqual([]);
      expect(viewStrings(v).join(' '), u).not.toMatch(/[{}]/);
    }
  });

  it('with every page public, each shows only approved words; the preview shows the most a page can', () => {
    const ok = covered(gsecUnits());
    for (const u of gsecUnits()) {
      expect(uncovered(viewStrings(unitView(stateWith(gsecUnits()), u)), ok), u).toEqual([]);
      const p = unitView(stateWith([]), u, { preview: { name: 'Asha Director', qualification: 'Director', date: T0 } });
      expect(uncovered(viewStrings(p), ok), `preview ${u}`).toEqual([]);
      // The preview's links are inert.
      for (const b of p.blocks) if (b.kind === 'para') for (const part of b.parts) expect(part.href ?? null, u).toBeNull();
      for (const c of p.crumbs) expect(c.href, u).toBeNull();
    }
  });

  it('the homepage lists areas and audiences only once their pages are public, and links nowhere that answers 404', () => {
    const alone = homeView(stateWith([UNIT_HOME]));
    expect(alone.blocks.some((b) => b.kind === 'cards')).toBe(false);
    expect(viewStrings(alone)).toContain(HOME.offeredNone);
    expect(alone.disclosure).toContain('Drafted with AI assistance. Read in full and approved for publication by Asha Director, Director, KIN Global Security, on 26 December 2026; each service, area of work or audience summarised here carries its own approval, on its own page.');
    expect(alone.meta.indexable).toBe(true);
    const svc = serviceUnit('cybersecurity-assessment');
    const fuller = homeView(stateWith([UNIT_HOME, UNIT_SERVICES, svc, audienceUnit('business')]));
    const cards = fuller.blocks.filter((b) => b.kind === 'cards') as any[];
    expect(cards).toHaveLength(2);
    expect(cards[1].cards.map((c: any) => c.href)).toEqual(['/security/business']);
    // An audience page with its words approved but no public service is not public, so it is not listed.
    expect(audiencePublic(stateWith([UNIT_HOME, audienceUnit('government')]), 'government')).toBe(false);
    expect(homeView(stateWith([UNIT_HOME, audienceUnit('government')])).blocks.some((b) => b.kind === 'cards')).toBe(false);
  });

  it('the index lists a service only while its page is public', () => {
    const none = servicesView(stateWith([UNIT_SERVICES]));
    expect(none.blocks.filter((b) => b.kind === 'cards')).toHaveLength(0);
    expect(viewStrings(none).filter((t) => t === SERVICES_INDEX.emptyArea)).toHaveLength(11);
    const one = servicesView(stateWith([UNIT_HOME, UNIT_SERVICES, serviceUnit('cybersecurity-assessment')]));
    const cards = one.blocks.filter((b) => b.kind === 'cards') as any[];
    expect(cards).toHaveLength(1);
    expect(cards[0].cards[0]).toMatchObject({ heading: 'Cybersecurity assessment', href: '/security/services/cybersecurity-assessment' });
    expect(cards[0].cards[0].status.text).toBe('Status in India: Research. Not offered.');
  });

  it('a service page says in its title, description and status that it is not offered', () => {
    for (const x of publicServices()) {
      const v = serviceView(stateWith([serviceUnit(x.slug)]), x);
      expect(v.meta.title, x.code).toBe(`${x.name} (not offered) — KIN Global Security`);
      expect(v.meta.description, x.code).toMatch(/^Not offered \(Research\)\. KIN Global Security does not provide this service anywhere yet/);
      if (x.regulated) expect(v.meta.description, x.code).toContain('it would need a licence before it could be offered, and none is held');
      expect(v.status?.text, x.code).toBe(`Status in India: Research. ${STATUS_INFO.research.meaning}`);
      expect(v.path).toBe(`/security/services/${x.slug}`);
      expect(v.canonical).toBe(`https://www.karate.net.in/security/services/${x.slug}`);
    }
  });

  it('is indexed from Planned, never a sensitive page, and the government page only once the operating entity is named', () => {
    const x = serviceByCode('CYB-ENTERPRISE')!;
    const live = [UNIT_HOME, UNIT_SERVICES, serviceUnit(x.slug), audienceUnit('government')];
    expect(serviceView(stateWith(live), x).meta.indexable).toBe(false);
    // Judged by India, the status the page states: Planned elsewhere, or in one state, does not index a page at Research.
    const abroad = new Map<string, Standing[]>([[x.code, [{ country: 'AE', region: null, status: 'planned', setAt: T0 }, { country: 'IN', region: 'JH', status: 'planned', setAt: T0 }]]]);
    expect(serviceView(stateWith(live, abroad), x).meta.indexable).toBe(false);
    const planned = new Map<string, Standing[]>([[x.code, [{ country: 'IN', region: null, status: 'planned', setAt: T0 }]]]);
    expect(serviceView(stateWith(live, planned), x).meta.indexable).toBe(true);
    expect(audienceView(stateWith(live, planned), 'government').meta.indexable).toBe(false);
    expect(audienceView(stateWith(live, planned, { ...CFG, legalEntity: 'Test Entity Private Limited' }), 'government').meta.indexable).toBe(true);
    const sensitive = serviceByCode('INV-PREMARITAL')!;
    const pl = new Map<string, Standing[]>([[sensitive.code, [{ country: 'IN', region: null, status: 'planned', setAt: T0 }]]]);
    expect(serviceView(stateWith([serviceUnit(sensitive.slug)], pl), sensitive).meta.indexable).toBe(false);
  });

  it('shows where else a status is recorded, by place and status only', () => {
    const x = serviceByCode('CYB-ENTERPRISE')!;
    const av = new Map<string, Standing[]>([[x.code, [
      { country: 'IN', region: null, status: 'planned', setAt: T0 },
      { country: 'IN', region: 'JH', status: 'under_development', setAt: T0 },
      { country: 'AE', region: null, status: 'research', setAt: T0 },
    ]]]);
    const v = serviceView(stateWith([serviceUnit(x.slug)], av), x);
    const table = v.blocks.find((b) => b.kind === 'table') as any;
    expect(table.rows.map((r: any) => [r.where, r.text])).toEqual([['India, JH', 'Under development'], [countryName('AE'), 'Research']]);
    // The place names are approved words (unitContent holds them); only the state's code, JH, is what was recorded.
    expect(uncovered(viewStrings(v).filter((t) => t !== 'India, JH'), covered([serviceUnit(x.slug)]))).toEqual([]);
    expect(unitStrings(serviceUnit(x.slug))).toEqual(expect.arrayContaining(COUNTRIES.map((c) => c.name)));
  });

  it('the layout gets the page’s own head, and a breadcrumb trail of public levels only', () => {
    const x = serviceByCode('CYB-ENTERPRISE')!;
    const alone = layoutOf(serviceView(stateWith([serviceUnit(x.slug)]), x));
    expect(alone).toMatchObject({ variant: 'security', path: `/security/services/${x.slug}`, noindex: true, title: `${x.name} (not offered) — KIN Global Security` });
    expect(alone.breadcrumbs).toEqual([{ name: x.name, url: `/security/services/${x.slug}` }]);
    expect(alone.security).toEqual({ canonical: `https://www.karate.net.in/security/services/${x.slug}`, siteName: 'KIN Global Security', crumbRoot: 'Karate India Network', footer: expect.stringContaining('takes no enquiries yet') });
    const full = layoutOf(serviceView(stateWith([UNIT_HOME, UNIT_SERVICES, serviceUnit(x.slug)]), x));
    expect(full.breadcrumbs.map((c) => c.url)).toEqual(['/security', '/security/services', `/security/services/${x.slug}`]);
  });

  it('the security sitemap lists only public, indexable pages, with the day each was approved', () => {
    const x = serviceByCode('CYB-ENTERPRISE')!;
    const planned = new Map<string, Standing[]>([[x.code, [{ country: 'IN', region: null, status: 'planned', setAt: T0 }]]]);
    const st = stateWith([UNIT_HOME, UNIT_SERVICES, serviceUnit(x.slug), serviceUnit('ai-security-assessment'), serviceUnit('pre-matrimonial-verification')], planned);
    const entries = sitemapEntries(st);
    expect(entries.map((e) => e.loc).sort()).toEqual(['https://www.karate.net.in/security', 'https://www.karate.net.in/security/services', `https://www.karate.net.in/security/services/${x.slug}`]);
    const xml = renderSecuritySitemap(entries);
    expect(xml).toContain('<url><loc>https://www.karate.net.in/security</loc><lastmod>2026-12-26</lastmod></url>');
    expect(renderSecuritySitemap([])).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n');
    expect(renderSecuritySitemap([{ loc: 'https://x.test/a&b', lastmod: null }])).toContain('<loc>https://x.test/a&amp;b</loc></url>');
    expect(sitemapEntries(stateWith([]))).toEqual([]);
    // Without the homepage nothing is public, so nothing is listed.
    expect(sitemapEntries(stateWith([UNIT_SERVICES, serviceUnit(x.slug)], planned))).toEqual([]);
  });

  it('every page but the homepage is public only while the homepage is', () => {
    const x = serviceByCode('CYB-ENTERPRISE')!;
    const rest = gsecUnits().filter((u) => u !== UNIT_HOME);
    const noHome = stateWith(rest);
    for (const u of gsecUnits()) expect(unitPublic(noHome, u), u).toBe(false);
    expect(servicesView(noHome).blocks.filter((b) => b.kind === 'cards')).toHaveLength(0);
    const all = stateWith(gsecUnits());
    for (const u of gsecUnits()) expect(unitPublic(all, u), u).toBe(true);
    expect(unitPublic(stateWith([UNIT_HOME]), serviceUnit(x.slug))).toBe(false);
    expect(unitPublic(stateWith([UNIT_HOME, serviceUnit(x.slug)]), serviceUnit(x.slug))).toBe(true);
  });

  it('a page that shows other pages’ summaries says each is approved with its own page', () => {
    const all = stateWith(gsecUnits());
    for (const u of gsecUnits()) {
      const d = unitView(all, u).disclosure!;
      if (u.startsWith('service:')) expect(d, u).not.toContain('summarised here');
      else expect(d, u).toContain('; each service, area of work or audience summarised here carries its own approval, on its own page.');
    }
    expect(FRAME.disclosureSummaries.startsWith(FRAME.disclosure.split(' This is a check')[0].replace(/\.$/, ''))).toBe(true);
  });

  it('the review shows every word an approval covers: the page, the words outside its body, and the rest listed', () => {
    const preview = { name: 'Asha Director', qualification: 'Director', date: T0 };
    const IDENT = /^(?:[a-z0-9]+(?:[:_-][a-z0-9]+)*|[A-Z]{2,4}(?:-[A-Z]+)?)$/;
    for (const u of gsecUnits()) {
      const v = unitView(stateWith([]), u, { preview });
      const shown = [...viewStrings(v).filter((t) => t !== v.frame.crumbsLabel), ...(u === UNIT_HOME ? [KIN_CONTACT_NOTE, CFG.brand] : [])];
      const rest = wordsNotShown(u, shown, CFG);
      const ok = covered([], CFG, [...shown, ...rest]);
      // Every string the hash covers is shown, filled in from a template that is shown, listed, or an identifier.
      for (const t of unitStrings(u, CFG)) {
        if (IDENT.test(t) || ok(t) || rest.includes(t)) continue;
        const re = new RegExp(`^${t.split(/\{\w+\}/).map(esc).join('(.+?)')}$`, 's');
        expect(/\{\w+\}/.test(t) && shown.some((x) => re.test(x)), `${u}: ${t}`).toBe(true);
      }
      expect(rest.filter((t) => shown.includes(t)), u).toEqual([]);
    }
    // A service page lists the other statuses’ words and the place names; the homepage lists the operating-entity wording it does not show.
    const svc = wordsNotShown(serviceUnit('cybersecurity-assessment'), viewStrings(unitView(stateWith([]), serviceUnit('cybersecurity-assessment'), { preview })), CFG);
    expect(svc).toEqual(expect.arrayContaining([STATUS_INFO.awaiting_authorisation.meaning, 'United Arab Emirates', 'Where else a status is recorded']));
    expect(wordsNotShown(UNIT_HOME, viewStrings(homeView(stateWith([]), { preview })), CFG)).toContain(HOME.entitySet);
  });
});

// ─── The menu entry ────────────────────────────────────────────────────────

describe('KIN’s menu shows KIN Global Security only while its homepage is public', () => {
  beforeEach(() => forgetSecurityMenu());

  it('asks once a minute, and keeps the answer', async () => {
    let calls = 0; let now = 1_000_000;
    const opts = { configured: true, now: () => now, lookup: async () => { calls += 1; return true; } };
    expect(await securityHomeLive(opts)).toBe(true);
    expect(await securityHomeLive({ ...opts, lookup: async () => { calls += 1; return false; } })).toBe(true);
    expect(calls).toBe(1);
    // A minute later an expired "shown" is never used: the request waits for the fresh answer.
    now += 61_000;
    expect(await securityHomeLive({ ...opts, lookup: async () => { calls += 1; return false; } })).toBe(false);
    expect(calls).toBe(2);
    expect(await securityHomeLive(opts)).toBe(false);
    expect(calls).toBe(2);
    // An expired "hidden" is used while the next lookup runs: hiding never waits.
    now += 61_000;
    let release: (v: boolean) => void = () => {};
    expect(await securityHomeLive({ ...opts, lookup: () => new Promise<boolean>((r) => { calls += 1; release = r; }) })).toBe(false);
    expect(await securityHomeLive(opts)).toBe(false);
    expect(calls).toBe(3);
    release(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(await securityHomeLive(opts)).toBe(true);
    expect(calls).toBe(3);
  });

  it('a fault, a slow answer or no database means no entry, and one lookup runs at a time', async () => {
    expect(await securityHomeLive({ configured: false, lookup: async () => true })).toBe(false);
    forgetSecurityMenu();
    expect(await securityHomeLive({ configured: true, lookup: async () => { throw new Error('down'); } })).toBe(false);
    forgetSecurityMenu();
    expect(await securityHomeLive({ configured: true, limitMs: 20, lookup: () => new Promise<boolean>(() => {}) })).toBe(false);
    forgetSecurityMenu();
    let calls = 0;
    const slow = () => new Promise<boolean>((r) => { calls += 1; setTimeout(() => r(true), 10); });
    const both = await Promise.all([securityHomeLive({ configured: true, lookup: slow }), securityHomeLive({ configured: true, lookup: slow })]);
    expect(both).toEqual([true, true]);
    expect(calls).toBe(1);
    // Anything but true is no entry.
    forgetSecurityMenu();
    expect(await securityHomeLive({ configured: true, lookup: async () => 'yes' as unknown as boolean })).toBe(false);
  });
});

// ─── S1: no administrator takes over a security account ────────────────────

describe('a security member’s credentials are reset only by the owner’s scripts', () => {
  const superCtx = () => ({ principal: { userId: SUPER, label: 'root', bindings: [{ role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null }] }, reason: 'test', authority: 'user' }) as any;

  it('ATTACK: the super administrator cannot reset a member’s password or two-step sign-in', async () => {
    expect(await isGsecMember(db, COMP)).toBe(true);
    expect(await isGsecMember(db, OTHER)).toBe(false);
    const [before] = await db.select().from(s.users).where(eq(s.users.id, COMP));
    await expect(resetPassword(db, superCtx(), COMP)).rejects.toMatchObject({ code: 'gsec_member', message: GSEC_MEMBER_RESET_REFUSAL });
    await expect(resetMfa(db, superCtx().principal, COMP)).rejects.toMatchObject({ code: 'gsec_member', message: GSEC_MEMBER_RESET_REFUSAL });
    const [after] = await db.select().from(s.users).where(eq(s.users.id, COMP));
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.mfaEnrolledAt).toEqual(before.mfaEnrolledAt);
    expect(after.sessionEpoch).toBe(before.sessionEpoch);
    expect((await gsecAccess(db, me(COMP), tick())).ok).toBe(true);
    // Anyone else's are reset as before.
    const r = await resetPassword(db, superCtx(), OTHER);
    expect(r.oneTimePassword).toBeTruthy();
    await resetMfa(db, superCtx().principal, OTHER);
  });

  it('the owner’s scripts write the reset to the security audit, which still verifies', async () => {
    await client.transaction(async (tx) => {
      const m = await gsecMemberRun(run(tx), COMP);
      expect(m?.staffId).toBeGreaterThan(0);
      expect(await gsecMemberRun(run(tx), OTHER)).toBeNull();
      await appendGsecAuditRun(run(tx), { actorLabel: 'recovery-cli', action: 'account.reset', entity: 'users', entityRef: String(COMP), detail: { staffId: m!.staffId, what: 'password' } }, tick());
    });
    const [audit] = await db.select().from(s.gsecAudit).orderBy(sql`id desc`).limit(1);
    expect(audit).toMatchObject({ actorLabel: 'recovery-cli', action: 'account.reset', entityRef: String(COMP) });
    expect((await verifyGsecAudit(db)).ok).toBe(true);
    for (const f of ['scripts/reset-password.ts', 'scripts/mfa-reset.ts']) {
      const t = read(f);
      expect(t, f).toContain("from '../src/lib/gsec/audit-chain.ts'");
      expect(t, f).toContain('gsecMemberRun(run, ');
      expect(t, f).toContain("action: 'account.reset'");
    }
  });
});

// ─── Wired into karate.net.in ──────────────────────────────────────────────

describe('wired into karate.net.in', () => {
  const PUBLIC_PAGES = ['src/pages/kin/security/index.astro', 'src/pages/kin/security/services/index.astro', 'src/pages/kin/security/services/[slug].astro', 'src/pages/kin/security/[segment].astro'];
  const ADMIN_PAGES = ['index', 'people', 'services', 'content', 'review', 'audit'].map((p) => `src/pages/kin/security/admin/${p}.astro`);
  const GSEC_CODE = [
    ...readdirSync('src/lib/gsec').map((f) => join('src/lib/gsec', f)),
    'src/db/gsec.ts', 'src/db/gsec-public.ts', 'src/db/gsec-guard.ts', 'src/db/gsec.schema.ts',
    'src/components/kin/GsecPage.astro', 'src/components/kin/GsecFrame.astro', 'src/components/kin/GsecMoved.astro', 'src/components/kin/GsecUnavailable.astro',
    ...PUBLIC_PAGES, ...ADMIN_PAGES, 'src/pages/kin/security-sitemap.xml.ts',
  ];

  it('no security file asks the shared roles anything, or writes raw HTML', () => {
    for (const f of GSEC_CODE) {
      expect(existsSync(f), f).toBe(true);
      const t = read(f);
      expect(t, f).not.toMatch(/from ['"]@\/lib\/rbac['"]|\bcanAnywhere\(|\bassertCan\w*\(|\bresolvePrincipal\(/);
      expect(t, f).not.toContain('set:html');
    }
  });

  it('the public pages read no cookie, query or header, and no shared cache keeps them', () => {
    for (const f of [...PUBLIC_PAGES, 'src/lib/gsec/public-page.ts', 'src/lib/gsec/views.ts', 'src/components/kin/GsecPage.astro']) {
      const t = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(t, f).not.toMatch(/cookie|searchParams|Astro\.url\.search|headers\.get\(|identify\(/i);
      expect(t, f).not.toContain('s-maxage');
      expect(t, f).not.toMatch(/mailto:|\/we\/contact/);
    }
    for (const f of PUBLIC_PAGES) expect(read(f), f).toContain("prerender = false");
    expect(read('src/lib/gsec/public-page.ts')).toContain("export const PUBLIC_PAGE_CACHE = 'public, max-age=0, must-revalidate';");
    // A form sent to the account page's old address goes to the new one.
    expect(read('src/pages/kin/security/index.astro')).toContain("if (Astro.request.method === 'POST') return new Response(null, { status: 303, headers: { Location: `${ACCOUNT}?moved=1`, 'Cache-Control': 'no-store' } });");
    expect(read('src/pages/kin/account/security.astro')).toContain("const moved = Astro.url.searchParams.get('moved') === '1';");
  });

  it('every admin page asks the security gate first, is not indexed or stored, and shows notices by fixed code', () => {
    for (const f of ADMIN_PAGES) {
      const t = read(f);
      expect(t, f).toContain('gsecAccess(db(), identity');
      expect(t, f).toContain("'Cache-Control', 'no-store");
      expect(t, f).toContain('noindex');
      expect(t, f).not.toMatch(/searchParams\.get\('done'\) \?\? ''\)\.slice/);
      expect(t, f).not.toContain('console.error(');
      expect(t, f).not.toMatch(/gsecCan\(access, '(?!gsec\.)/);
    }
    for (const f of ['content', 'review'].map((p) => `src/pages/kin/security/admin/${p}.astro`)) expect(read(f), f).toContain('forgetSecurityMenu();');
    // The review shows the words a page publishes outside its body, and lists the rest its approval covers.
    const review = read('src/pages/kin/security/admin/review.astro');
    for (const x of ['{view.meta.title}', '{view.meta.description}', '{view.frame.footer}', '{KIN_CONTACT_NOTE}', '{cfg.brand}', 'wordsNotShown(u, shownOf(u, view), cfg)', '<GsecPage view={view} inert />']) expect(review, x).toContain(x);
    // A page already public is drawn as it is, with the approval in force; only a page not yet public is a preview.
    expect(review).toContain("state!.units.get(u)?.state === 'published' ? unitView(state!, u) : unitView(state!, u, { preview })");
    // A refused take-down never shows the last success, and keeps what was chosen.
    const content = read('src/pages/kin/security/admin/content.astro');
    expect(content).toContain("const doneKey = Astro.request.method === 'GET' ? Astro.url.searchParams.get('done') ?? '' : '';");
    expect(content).toContain('<form method="post" class="k-form" action={here}>');
    expect(content).toContain('selected={r.unit === kept.unit}');
    // Statuses that cannot be read are not shown as Research.
    const services = read('src/pages/kin/security/admin/services.astro');
    expect(services).toContain('{readOk && GSEC_DIVISIONS.map((d) => (');
    expect(services).toContain('const from = chosen && readOk ?');
    // The preview's headings sit under the review's own, with no second navigation landmark.
    const page = read('src/components/kin/GsecPage.astro');
    expect(page).toContain('{inert ? <h3 class="gp-title">{view.title}</h3> : <h1 class="gp-title">{view.title}</h1>}');
    expect(page).toContain('(inert ? <h4 class="gp-h">{b.text}</h4>');
    expect(page).toContain('{inert ? <h5 class="gp-card-h">');
    expect(page.match(/<nav /g)).toHaveLength(1);
    // A review link keeps its page through sign-in, and sign-in still never leaves the site.
    const rule = read('src/pages/kin/sign-in.astro').match(/const asked = (\/.+\/)\.test\(raw\)/)![1];
    const re = new RegExp(rule.slice(1, -1));
    for (const ok of ['/security/admin/review?unit=service%3Apersonal-protection', '/security/admin/review?pending=1', '/account/security']) expect(re.test(ok), ok).toBe(true);
    for (const bad of ['//evil.example/x', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)', '/a b']) expect(re.test(bad), bad).toBe(false);
    const frame = read('src/components/kin/GsecFrame.astro');
    expect(frame).toContain('<a href="/account/security">Set it up</a>');
    expect(frame).not.toMatch(/gsecCan\(access, '(?!gsec\.)/);
  });

  it('the layout keeps the security pages apart: their own head, no KIN contact, no page-view analytics', () => {
    const l = read('src/layouts/KinLayout.astro');
    expect(l).toContain("window.va('beforeSend', function () { return null; });");
    // Judged by the address the visitor asked for too: a hidden /security address is answered by the KIN 404, whose path is /404.
    expect(l).toContain("const untracked = inSecurity(path) || inSecurity(Astro.locals.kinPath ?? '');");
    const mw = read('src/middleware.ts');
    expect(mw).toContain('if (kin && !context.locals.kinRouted) context.locals.kinPath = url.pathname;');
    expect(mw.indexOf('context.locals.kinPath = url.pathname')).toBeLessThan(mw.indexOf('if (kin) context.locals.kinRouted = true;'));
    for (const p of ['src/pages/kin/security/services/index.astro', 'src/pages/kin/security/services/[slug].astro', 'src/pages/kin/security/[segment].astro']) expect(read(p), p).toContain("Astro.rewrite('/kin/404')");
    expect(l).toContain("{sec ? <p>{sec.footer}</p> : <p><a href={`mailto:${KIN.email}`}>{KIN.email}</a></p>}");
    expect(l).toContain('<a href="/account/security">Password and security</a>');
    expect(l).toContain("const graphs = [path === '/' && !sec ? orgLd : null, crumbLd, ...jsonLd].filter(Boolean);");
    expect(read('src/pages/kin/we/contact.astro')).toContain('{securityLive && <p class="k-note">{KIN_CONTACT_NOTE}</p>}');
  });

  it('routes, robots and sitemaps', () => {
    expect(kinRewrite('/security-sitemap.xml')).toBe('/kin/security-sitemap.xml');
    expect(kinRewrite('/security')).toBe('/kin/security');
    expect(kinRewrite('/security/services/cybersecurity-assessment')).toBe('/kin/security/services/cybersecurity-assessment');
    expect(kinRewrite('/account/security')).toBe('/kin/account/security');
    expect(kinSitemapPaths().filter((p) => p.startsWith('/security') || p.startsWith('/account'))).toEqual([]);
    const robots = renderKinRobots();
    expect(robots).toContain('Disallow: /security/admin\n');
    // The administration's pages are files at /security/admin whatever the configuration: kept out under any.
    const saved = { o: process.env.GSEC_ORIGIN, b: process.env.GSEC_BASE_PATH };
    try {
      process.env.GSEC_ORIGIN = 'https://security.example.org';
      expect(renderKinRobots()).toContain('Disallow: /security/admin\n');
      expect(renderKinRobots()).not.toContain('security-sitemap');
      delete process.env.GSEC_ORIGIN; process.env.GSEC_BASE_PATH = '/global-security';
      expect(renderKinRobots()).toContain('Disallow: /security/admin\nDisallow: /global-security/admin\n');
    } finally {
      if (saved.o === undefined) delete process.env.GSEC_ORIGIN; else process.env.GSEC_ORIGIN = saved.o;
      if (saved.b === undefined) delete process.env.GSEC_BASE_PATH; else process.env.GSEC_BASE_PATH = saved.b;
    }
    expect(robots).toContain('Sitemap: https://www.karate.net.in/security-sitemap.xml\n');
    expect(robots).not.toMatch(/^Disallow: \/security\/?$/m);
    expect(robots).not.toMatch(/^Disallow: \/security\/(services|request|interest)/m);
    expect(DYNAMIC_ROUTE_POLICY['/kin/security/services/[slug]']).toContain('NOT expanded here');
    expect(DYNAMIC_ROUTE_POLICY['/kin/security/[segment]']).toContain('NOT expanded here');
    expect(unitPath(UNIT_HOME)).toBe('/security');
    expect(unitPath(audienceUnit('government'))).toBe('/security/government');
  });
});
