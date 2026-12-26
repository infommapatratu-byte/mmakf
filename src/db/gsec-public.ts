// KIN Global Security, public release part 1 (records kept privately,
// docs/security: D-005, D-008, D-013, D-015): where each catalogued service
// stands in each place, and the approvals that make a public page public.
//
// Four rules shape this file.
//
//  1. THE SAME GATE. Every staff read and change asks gsecAccess's answer for
//     a gsec.* action (src/lib/gsec/roles.ts); no KIN or MMAKF role is read here.
//  2. AVAILABLE IS EARNED, NOT SET. A service becomes Available in a place only
//     when its licences, insurance, qualified people and delivery partner are
//     recorded. The compliance records that would show that do not exist yet
//     (GSEC-130), so Available is refused here and by the table's own guard
//     (drizzle/0158): nothing can be ordered. A status is a public claim, so
//     each change needs a fresh code, follows the moves STATUS_FLOW allows, and
//     a service that needs a licence stays at Research, Awaiting authorisation
//     or Discontinued until the compliance module exists.
//  3. ONLY APPROVED WORDS ARE PUBLIC. A page is public while the one approval in
//     force for it covers the SHA-256 of everything it shows from code and
//     configuration (src/lib/gsec/copy.ts). The director approves what they
//     were shown: the review page posts each page's hash and a changed text is
//     refused. The approval names the director who gave it, never a name typed
//     in. Withdrawing the approval takes the page down at once.
//  4. NOTHING PERSONAL IN THE AUDIT. The audit chain gets services, places,
//     statuses, page names and hashes, never a reason or a note.
import { desc, eq, sql } from 'drizzle-orm';
import type { DB } from '@/db';
import * as s from '@/db/schema';
import { GsecError, gsecNeed, gsecStepUp, gsecAuditIn, type GsecAccess } from '@/db/gsec';
import {
  GSEC_SERVICES, GSEC_STATUSES, STATUS_INFO, nextStatuses, publicServices, serviceByCode, type GsecService, type GsecStatus,
} from '@/lib/gsec/catalogue';
import { gsecUnits, isGsecUnit, unitHash, unitLabel, type GsecUnit } from '@/lib/gsec/copy';
import { gsecConfig, type GsecConfig } from '@/lib/gsec/config';
import { isListedCountry, countryName } from '@/lib/gsec/places';
import { STARTING_STATUS, availableAnywhere, canOrder, standingIn, type Standing } from '@/lib/gsec/standing';

export { STARTING_STATUS, availableAnywhere, canOrder, standingIn, type Standing };

type Allowed = Extract<GsecAccess, { ok: true }>;

// ─── Availability ──────────────────────────────────────────────────────────

const isStatus = (v: unknown): v is GsecStatus => typeof v === 'string' && (GSEC_STATUSES as readonly string[]).includes(v);
const REGION = /^[A-Z0-9]{1,3}$/;
const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().replace(/\s+/g, ' ').slice(0, max);

/** Every service's current standing in every place a status was set: the row with the highest id per service and place. */
export async function currentAvailability(db: DB): Promise<Map<string, Standing[]>> {
  const rows = await db.select({
    id: s.gsecServiceAvailability.id, serviceCode: s.gsecServiceAvailability.serviceCode, country: s.gsecServiceAvailability.country,
    region: s.gsecServiceAvailability.region, status: s.gsecServiceAvailability.status, setAt: s.gsecServiceAvailability.setAt,
  }).from(s.gsecServiceAvailability).orderBy(desc(s.gsecServiceAvailability.id));
  const seen = new Set<string>();
  const out = new Map<string, Standing[]>();
  for (const r of rows as any[]) {
    const key = `${r.serviceCode}|${r.country}|${r.region ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!isStatus(r.status)) continue;
    out.set(r.serviceCode, [...(out.get(r.serviceCode) ?? []), { country: r.country, region: r.region ?? null, status: r.status, setAt: new Date(r.setAt) }]);
  }
  for (const list of out.values()) list.sort((a, b) => (a.country === b.country ? (a.region ?? '').localeCompare(b.region ?? '') : a.country === 'IN' ? -1 : b.country === 'IN' ? 1 : countryName(a.country).localeCompare(countryName(b.country))));
  return out;
}

/** What must be recorded before Available can be set, and what is missing. Today the compliance records do not exist. */
export function availabilityGate(_service: GsecService, _country: string, _region: string | null): { ok: boolean; missing: string[] } {
  return { ok: false, missing: ['its licences, insurance, qualified people and delivery partners, recorded for that place in the compliance module, which is not built yet'] };
}

export interface StatusChange {
  serviceCode: unknown; country?: unknown; region?: unknown; status: unknown; reason: unknown;
  authority?: unknown; applicationRef?: unknown; code: unknown;
}

/** Record where a service stands in a place. A fresh code, a reason, and a move STATUS_FLOW allows. */
export async function setServiceStatus(db: DB, actor: GsecAccess, input: StatusChange, now = new Date()) {
  gsecNeed(actor, 'gsec.services:write');
  const service = serviceByCode(String(input.serviceCode ?? ''));
  if (!service) throw new GsecError('no_service', 'Choose a service from the catalogue.');
  const country = clean(input.country ?? 'IN', 2).toUpperCase() || 'IN';
  if (!isListedCountry(country)) throw new GsecError('bad_country', 'Choose a country from the list.');
  const region = clean(input.region, 3).toUpperCase() || null;
  if (region && !REGION.test(region)) throw new GsecError('bad_region', 'Give the state as its short code, such as JH, or leave it empty for the whole country.');
  if (!isStatus(input.status)) throw new GsecError('bad_status', 'Choose one of the statuses.');
  const to = input.status;
  const reason = clean(input.reason, 300);
  if (reason.length < 5) throw new GsecError('reason_required', 'Say why, in a few words. It is kept with the change for staff, and never shown on a public page.');
  const authority = clean(input.authority, 160) || null;
  const applicationRef = clean(input.applicationRef, 120) || null;
  if (to === 'awaiting_authorisation' && (!authority || authority.length < 3 || !applicationRef || applicationRef.length < 3)) {
    throw new GsecError('application_required', 'Awaiting authorisation says an application has been made: record the authority it was made to and its reference.');
  }
  const check = (from: GsecStatus) => {
    if (from === to) throw new GsecError('same', 'That is already its status there.');
    if (!nextStatuses(service, from).includes(to)) {
      const allowed = nextStatuses(service, from).filter((x) => x !== 'available').map((x) => STATUS_INFO[x].label);
      throw new GsecError('not_allowed', `From ${STATUS_INFO[from].label}, this service can move only to ${allowed.length ? allowed.join(', ') : 'nothing else yet'}.${service.regulated ? ' It needs a licence, so until the compliance module records one it stays at Research, Awaiting authorisation or Discontinued.' : ''}`);
    }
    if (to === 'available') {
      const gate = availabilityGate(service, country, region);
      if (!gate.ok) throw new GsecError('not_authorised', `Available is set only once these are recorded: ${gate.missing.join('; ')}.`);
    }
  };
  check(standingIn(await currentAvailability(db), service.code, country, region).status);
  await gsecStepUp(db, actor as Allowed, input.code, now);
  return db.transaction(async (tx: DB) => {
    // One change at a time for a service, so the move checked is the move made.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`gsec-availability:${service.code}`}))`);
    const from = standingIn(await currentAvailability(tx), service.code, country, region).status;
    check(from);
    const [row] = await tx.insert(s.gsecServiceAvailability).values({
      serviceCode: service.code, country, region, status: to, reason, authority, applicationRef, setByUserId: (actor as Allowed).userId, setAt: now,
    }).returning();
    await gsecAuditIn(tx, actor as Allowed, 'service.status', 'gsec_service_availability', row.id, { service: service.code, country, region, from, to }, now);
    return row;
  });
}

export interface AvailabilityRecord {
  id: number; serviceCode: string; country: string; region: string | null; status: string; reason: string;
  authority: string | null; applicationRef: string | null; setAt: Date; setBy: string | null;
}

/** Every status recorded, newest first, with its reason and who set it (their name in the directory): for staff only. */
export async function availabilityHistory(db: DB, actor: GsecAccess, limit = 2000): Promise<AvailabilityRecord[]> {
  gsecNeed(actor, 'gsec.services:read');
  const a = s.gsecServiceAvailability;
  const rows = await db.select({
    id: a.id, serviceCode: a.serviceCode, country: a.country, region: a.region, status: a.status, reason: a.reason,
    authority: a.authority, applicationRef: a.applicationRef, setAt: a.setAt, setBy: s.gsecStaff.displayName,
  }).from(a).leftJoin(s.gsecStaff, eq(s.gsecStaff.userId, a.setByUserId)).orderBy(desc(a.id)).limit(Math.min(Math.max(Math.trunc(limit) || 1, 1), 5000));
  return (rows as any[]).map((r) => ({ ...r, id: Number(r.id), region: r.region ?? null, authority: r.authority ?? null, applicationRef: r.applicationRef ?? null, setAt: new Date(r.setAt), setBy: r.setBy ?? null }));
}

// ─── Approvals ─────────────────────────────────────────────────────────────

export type UnitState = 'awaiting_review' | 'published' | 'changed' | 'withdrawn';
export interface UnitApproval { id: number; contentHash: string; reviewerName: string; reviewerQualification: string; legalReview: string | null; approvedAt: Date }
export interface UnitView {
  unit: GsecUnit;
  state: UnitState;
  /** The hash of the page's words as they are now. */
  hash: string;
  /** The approval in force, if any (published, or changed since it was given). */
  approval: UnitApproval | null;
  /** The last withdrawal, when no approval is in force. */
  withdrawn: { at: Date; reason: string } | null;
}

/** Every page's state, from one read of the approvals. */
export async function unitStates(db: DB, cfg: GsecConfig = gsecConfig()): Promise<Map<GsecUnit, UnitView>> {
  const rows = await db.select().from(s.gsecContentApprovals).orderBy(desc(s.gsecContentApprovals.id));
  const live = new Map<string, any>();
  const last = new Map<string, any>();
  for (const r of rows as any[]) {
    if (!last.has(r.unit)) last.set(r.unit, r);
    if (!r.withdrawnAt && !live.has(r.unit)) live.set(r.unit, r);
  }
  const out = new Map<GsecUnit, UnitView>();
  for (const unit of gsecUnits()) {
    const hash = unitHash(unit, cfg);
    const r = live.get(unit);
    const l = last.get(unit);
    const approval: UnitApproval | null = r ? {
      id: Number(r.id), contentHash: r.contentHash, reviewerName: r.reviewerName, reviewerQualification: r.reviewerQualification,
      legalReview: r.legalReview ?? null, approvedAt: new Date(r.approvedAt),
    } : null;
    const state: UnitState = approval ? (approval.contentHash === hash ? 'published' : 'changed') : l ? 'withdrawn' : 'awaiting_review';
    out.set(unit, { unit, state, hash, approval, withdrawn: !approval && l?.withdrawnAt ? { at: new Date(l.withdrawnAt), reason: l.withdrawReason ?? '' } : null });
  }
  return out;
}

export interface ApproveInput {
  /** Each page approved, with the hash of the text the director was shown. */
  items: Array<{ unit: unknown; hash: unknown }>;
  qualification: unknown;
  legalReview?: unknown;
  confirm: unknown;
  code: unknown;
}

/**
 * Approve pages for publication, as the director signed in: their name from
 * the directory, the capacity they give, and a fresh code. Each page's hash
 * must be the one they were shown; an approval already in force for a page is
 * closed in the same transaction, so a page has one approval in force at most.
 */
export async function approveUnits(db: DB, actor: GsecAccess, input: ApproveInput, cfg: GsecConfig = gsecConfig(), now = new Date()) {
  gsecNeed(actor, 'gsec.copy:publish');
  const items: Array<{ unit: GsecUnit; hash: string }> = [];
  for (const it of input.items ?? []) {
    const unit = String(it?.unit ?? '');
    if (!isGsecUnit(unit)) throw new GsecError('bad_unit', 'Choose pages from the list.');
    if (items.some((x) => x.unit === unit)) continue;
    const hash = String(it?.hash ?? '');
    if (hash !== unitHash(unit, cfg)) throw new GsecError('changed', `The words of “${unitLabel(unit)}” changed after they were shown to you. Nothing was approved: read the pages again, then approve.`);
    items.push({ unit, hash });
  }
  if (!items.length) throw new GsecError('none', 'Choose at least one page to approve.');
  const qualification = clean(input.qualification, 160);
  if (qualification.length < 3) throw new GsecError('qualification_required', 'Say in what capacity you approve them, such as Director, KIN Global Security.');
  const legalReview = clean(input.legalReview, 300) || null;
  if (input.confirm !== 'yes' && input.confirm !== true) throw new GsecError('confirm_required', 'Confirm that you have read every word of each page and that it is true and lawful to publish.');
  const states = await unitStates(db, cfg);
  const todo = items.filter((it) => states.get(it.unit)?.state !== 'published');
  if (!todo.length) throw new GsecError('same', 'Every page you chose is already approved and public.');
  const a = actor as Allowed;
  await gsecStepUp(db, a, input.code, now);
  return db.transaction(async (tx: DB) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('gsec-copy'))`);
    const approved: GsecUnit[] = [];
    for (const it of todo) {
      const [live] = await tx.select().from(s.gsecContentApprovals)
        .where(sql`${s.gsecContentApprovals.unit} = ${it.unit} and ${s.gsecContentApprovals.withdrawnAt} is null`).limit(1).for('update');
      if (live && live.contentHash === it.hash) continue;
      if (live) {
        await tx.update(s.gsecContentApprovals).set({ withdrawnAt: now, withdrawnByUserId: a.userId, withdrawReason: 'Superseded by a newer approval.' })
          .where(eq(s.gsecContentApprovals.id, live.id));
      }
      const [row] = await tx.insert(s.gsecContentApprovals).values({
        unit: it.unit, contentHash: it.hash, reviewerStaffId: a.staffId, reviewerUserId: a.userId, reviewerName: a.displayName,
        reviewerQualification: qualification, legalReview, approvedAt: now,
      }).returning();
      await gsecAuditIn(tx, a, 'copy.approve', 'gsec_content_approvals', row.id, { unit: it.unit, hash: it.hash, superseded: live ? Number(live.id) : null }, now);
      approved.push(it.unit);
    }
    return { approved };
  });
}

/** Take a page down: the approval in force for it is withdrawn, with who and why. No code: taking down is the safe direction. */
export async function withdrawUnit(db: DB, actor: GsecAccess, input: { unit: unknown; reason: unknown }, now = new Date()) {
  gsecNeed(actor, 'gsec.copy:withdraw');
  const unit = String(input.unit ?? '');
  if (!isGsecUnit(unit)) throw new GsecError('bad_unit', 'Choose a page from the list.');
  const reason = clean(input.reason, 300);
  if (reason.length < 5) throw new GsecError('reason_required', 'Say why it is taken down, in a few words.');
  const a = actor as Allowed;
  return db.transaction(async (tx: DB) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('gsec-copy'))`);
    const [live] = await tx.select().from(s.gsecContentApprovals)
      .where(sql`${s.gsecContentApprovals.unit} = ${unit} and ${s.gsecContentApprovals.withdrawnAt} is null`).limit(1).for('update');
    if (!live) throw new GsecError('not_public', 'That page has no approval in force.');
    const [row] = await tx.update(s.gsecContentApprovals).set({ withdrawnAt: now, withdrawnByUserId: a.userId, withdrawReason: reason })
      .where(eq(s.gsecContentApprovals.id, live.id)).returning();
    await gsecAuditIn(tx, a, 'copy.withdraw', 'gsec_content_approvals', live.id, { unit }, now);
    return row;
  });
}

// ─── What the public pages read ────────────────────────────────────────────

export interface PublicState { cfg: GsecConfig; units: Map<GsecUnit, UnitView>; availability: Map<string, Standing[]> }

/** Read on every request: a page shows only what is approved now. A fault throws; the page then shows nothing unapproved. */
export async function publicSecurityState(db: DB, cfg: GsecConfig = gsecConfig()): Promise<PublicState> {
  const [units, availability] = await Promise.all([unitStates(db, cfg), currentAvailability(db)]);
  return { cfg, units, availability };
}

// ─── The overview's figures ────────────────────────────────────────────────

export async function gsecPublicOverview(db: DB, actor: GsecAccess, cfg: GsecConfig = gsecConfig()) {
  gsecNeed(actor, 'gsec.overview:read');
  const { units, availability } = await publicSecurityState(db, cfg);
  const byStatus = new Map<GsecStatus, number>();
  for (const svc of publicServices()) {
    const st = standingIn(availability, svc.code).status;
    byStatus.set(st, (byStatus.get(st) ?? 0) + 1);
  }
  const states = [...units.values()];
  return {
    services: publicServices().length,
    defined: GSEC_SERVICES.length,
    byStatus: GSEC_STATUSES.filter((x) => byStatus.has(x)).map((x) => [x, byStatus.get(x)!] as const),
    availableAnywhere: publicServices().filter((svc) => availableAnywhere(availability, svc.code)).length,
    pages: states.length,
    published: states.filter((u) => u.state === 'published').length,
    changed: states.filter((u) => u.state === 'changed').length,
  };
}
