// Set up a competition edition in one act: the event, its categories, the
// public facts and their status, the participation policy, the sanction, and
// (when asked) registration opening — the brief's event wizard (Phase 5) for
// the case the federation needs first, a National Karate League edition.
//
// WHY ONE FUNCTION. Each step already exists and already enforces its own rule
// (createEvent, addCategory, setSeriesSettings, approvePolicy, transitionEvent,
// sanctionEvent). Doing them by hand meant forty-odd category forms and a
// sanction form that asked for an internal person id. This calls the same
// functions in order, inside ONE transaction, so a refusal at any step — a fee
// not in force, a missing sanction reference — leaves nothing half-made behind.
//
// WHAT IT NEVER DECIDES. Every fact, category and fee comes from the person
// setting the edition up, and the audit trail records them as that person's.
// The sanction carries the reference and the sanctioning person they give;
// the policy is approved only when they tick to approve it; a proposed date
// stays proposed.

import { and, asc, eq, inArray } from 'drizzle-orm';
import * as s from './schema';
import * as t from '@/db/team.schema';
import type { AuditContext } from './federation';
import { createEvent, addCategory, transitionEvent, sanctionEvent, CompetitionError } from './competition';
import { NKL_SERIES, NKL_POLICY_CODE, setSeriesSettings, draftPolicy, approvePolicy, type FactStatus } from './nkl';
import { feeRegister } from './fee-register';
import { savePricingPlan, validatePlan, categoryFeeCode, registrationCloses, type PricingPlan } from './registration-pricing';
import { loadAwardsCatalogue } from './edition-awards';
import { NKL_POLICY_V1 } from '@/data/nkl-policy';
import {
  WKF_AGE_GROUPS, ALL_AGE_GROUPS, WKF_TEAM_SIZE, WKF_RULES, DISCIPLINE_LABEL,
  type WkfGroupKey, type CategoryDiscipline, type Sex,
} from '@/data/wkf-categories';

type DB = any;

export class EditionSetupError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'EditionSetupError';
    this.code = code;
  }
}

export const DISCIPLINES: readonly CategoryDiscipline[] = ['kata', 'kumite', 'team_kata', 'team_kumite'];
const SEXES: readonly Sex[] = ['male', 'female'];
const SEX_CODE: Record<Sex, string> = { male: 'M', female: 'F' };
const SEX_LABEL: Record<Sex, string> = { male: 'Male', female: 'Female' };
const DISC_CODE: Record<CategoryDiscipline, string> = { kata: 'KAT', kumite: 'KUM', team_kata: 'TKAT', team_kumite: 'TKUM' };

/** The fee each discipline is entered under, by default: the approved event-entry fees. */
export const DEFAULT_ENTRY_FEES: Record<CategoryDiscipline, string> = {
  kata: 'event.kata',
  kumite: 'event.kumite',
  team_kata: 'event.tournament.team-entry',
  team_kumite: 'event.tournament.team-entry',
};

export interface CategoryChoice {
  group: WkfGroupKey;
  discipline: CategoryDiscipline;
  /** Kumite divisions for a national group with no WKF table (Under 12), as the office typed them. */
  weights?: Partial<Record<'male' | 'female', Array<{ kg: number; over: boolean }>>>;
}

export interface PlannedCategory {
  code: string;
  label: string;
  discipline: CategoryDiscipline;
  gender: Sex;
  ageGroup: string;
  minAgeYears: number;
  maxAgeYears: number | null;
  minWeightGrams: number | null;
  maxWeightGrams: number | null;
  teamSize: number | null;
  feeCode: string;
}

/**
 * The categories a set of ticks produces, in a stable order: by age group as
 * the WKF lists them, then kata before kumite, men before women, light to heavy.
 * Pure, so the form can show the count before anything is written.
 */
export function planCategories(choices: CategoryChoice[], fees: Record<CategoryDiscipline, string> = DEFAULT_ENTRY_FEES): PlannedCategory[] {
  const wanted = new Set(choices.map((c) => `${c.group}:${c.discipline}`));
  const out: PlannedCategory[] = [];
  for (const g0 of ALL_AGE_GROUPS) {
    // A national group's kumite divisions are the office's (WKF groups keep the WKF table).
    const typed = choices.find((c) => c.group === g0.key && c.discipline === 'kumite')?.weights;
    const g = typed && !WKF_AGE_GROUPS.some((w) => w.key === g0.key)
      ? { ...g0, kumite: { male: typed.male ?? [], female: typed.female ?? [] } }
      : g0;
    for (const discipline of DISCIPLINES) {
      if (!wanted.has(`${g.key}:${discipline}`)) continue;
      for (const sex of SEXES) {
        const base = {
          discipline, gender: sex, ageGroup: g.name, minAgeYears: g.minAge, maxAgeYears: g.maxAge,
          feeCode: fees[discipline],
        };
        const name = `${g.name} ${SEX_LABEL[sex]} ${DISCIPLINE_LABEL[discipline]}`;
        const code = `${g.key}-${SEX_CODE[sex]}-${DISC_CODE[discipline]}`;
        if (discipline === 'kumite') {
          for (const w of g.kumite[sex]) {
            out.push({
              ...base,
              code: `${code}-${w.kg}${w.over ? 'P' : ''}`,
              label: `${name} ${w.over ? '+' : '−'}${w.kg} kg`,
              // "-60" is up to and including 60 kg; "+84" is over 84 kg.
              minWeightGrams: w.over ? w.kg * 1000 + 1 : null,
              maxWeightGrams: w.over ? null : w.kg * 1000,
              teamSize: null,
            });
          }
        } else {
          out.push({
            ...base, code, label: name, minWeightGrams: null, maxWeightGrams: null,
            teamSize: discipline === 'team_kata' || discipline === 'team_kumite' ? WKF_TEAM_SIZE[discipline][sex] : null,
          });
        }
      }
    }
  }
  return out;
}

export interface EditionSetupInput {
  title: string;
  editionLabel: string;
  startsOn: string;
  endsOn: string | null;
  datesStatus: FactStatus;
  city: string | null;
  cityStatus: FactStatus;
  venue: string | null;
  venueStatus: FactStatus;
  registrationClosesAt: Date | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  description?: string | null;
  categories: CategoryChoice[];
  fees?: Partial<Record<CategoryDiscipline, string>>;
  /** Tick to approve the participation policy text for entrants. */
  approvePolicy: boolean;
  /** Who sanctions the edition, and the federation reference it is sanctioned under. */
  sanctionedByPersonId: number | null;
  sanctionReference: string;
  /** Open registration now, or stop at published. */
  openRegistration: boolean;
  /**
   * The edition's price list (src/data/nkl-2027-pricing.ts): its approved fees
   * go on sale, every category is charged from it, and registration closes at
   * the end of its late period. Without one, the fees chosen above apply.
   */
  pricing?: PricingPlan | null;
  /** Load the approved awards catalogue (src/data/nkl-2027-awards.ts), published when asked. */
  awards?: { load: boolean; publish: boolean } | null;
}

export interface EditionSetupResult {
  event: any;
  categories: number;
  policy: { code: string; version: string; approvedNow: boolean } | null;
  opened: boolean;
  pricing: { entered: number; closesAt: string } | null;
  awards: { created: number; published: number; proposed: number } | null;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Create, sanction and publish an edition — and open registration when asked —
 * in one transaction. Anything refused refuses all of it.
 */
export async function setupEdition(db: DB, ctx: AuditContext, input: EditionSetupInput, now: Date = new Date()): Promise<EditionSetupResult> {
  // ── What can be checked before anything is written ──
  const title = String(input.title ?? '').trim();
  if (!title) throw new EditionSetupError('title_required', 'The edition needs a title.');
  if (!ISO.test(String(input.startsOn ?? ''))) throw new EditionSetupError('dates_required', 'Give the first day of competition: every age category is worked out on that day.');
  if (input.endsOn && !ISO.test(input.endsOn)) throw new EditionSetupError('bad_date', 'The last day is not a date.');
  if (input.pricing) {
    validatePlan(input.pricing);
    const closes = registrationCloses(input.pricing);
    if ((closes.lateAt ?? closes.normalAt).getTime() <= now.getTime()) {
      throw new EditionSetupError('closes_in_past', 'Every price period of this price list has ended. Move its dates on before setting up the edition.');
    }
  } else if (input.registrationClosesAt && input.registrationClosesAt.getTime() <= now.getTime()) {
    throw new EditionSetupError('closes_in_past', 'Registration would close before it opens. Choose a later closing date, or leave it empty.');
  }
  const reference = String(input.sanctionReference ?? '').trim();
  if (!reference) throw new EditionSetupError('sanction_reference_required', 'Give the federation reference the edition is sanctioned under (a circular or decision number).');
  if (!input.sanctionedByPersonId) throw new EditionSetupError('sanctioning_person_required', 'Say who sanctions the edition.');

  const fees: Record<CategoryDiscipline, string> = { ...DEFAULT_ENTRY_FEES, ...(input.fees ?? {}) } as any;
  const plan = planCategories(input.categories ?? [], fees);
  if (!plan.length) throw new EditionSetupError('no_categories', 'Tick at least one age group and discipline; an edition without categories cannot take entries.');
  if (input.pricing) {
    for (const c of plan) {
      const code = categoryFeeCode(input.pricing, c);
      if (!code) throw new EditionSetupError('category_without_fee', `${c.label} has no fee in the price list (a team of ${c.teamSize}).`);
      c.feeCode = code;
    }
  }

  // NOTHING IS FREE. Every fee a category will charge must be an approved fee in
  // force today, or the edition would take entries nobody can pay for. A price
  // list puts its own fees on sale inside the transaction below.
  const register = input.pricing ? [] : await feeRegister(db, now);
  const usedCodes = input.pricing ? [] : [...new Set(plan.map((p) => p.feeCode))];
  for (const code of usedCodes) {
    const row = register.find((r) => r.code === code && r.state === 'approved');
    if (!row) throw new EditionSetupError('fee_not_in_force', `The entry fee ${code} is not an approved fee in force today. Approve it at Admin → Fees, or choose another fee.`);
    if (row.kind !== 'event_entry') throw new EditionSetupError('fee_wrong_kind', `${code} is a ${row.kind} fee, not an event-entry fee.`);
  }

  // One edition per label. A second "2027" is almost always the same form
  // submitted twice, and two live editions would split the entries between them.
  const label = String(input.editionLabel ?? '').trim();
  if (label) {
    const [twin] = await db.select({ code: s.competitionEvents.code, status: s.competitionEvents.status }).from(s.competitionEvents)
      .where(and(eq(s.competitionEvents.seriesCode, NKL_SERIES), eq(s.competitionEvents.editionLabel, label))).limit(1);
    if (twin && twin.status !== 'cancelled') {
      throw new EditionSetupError('edition_exists', `Edition ${label} already exists (${twin.code}, ${String(twin.status).replace(/_/g, ' ')}). Open it from the edition list instead.`);
    }
  }

  return db.transaction(async (tx: DB) => {
    // ── The event ──
    const event = await createEvent(tx, ctx, {
      title,
      kind: 'national_championship',
      startsOn: input.startsOn,
      endsOn: input.endsOn || input.startsOn,
      venue: input.venue?.trim() || null,
      city: input.city?.trim() || null,
      registrationOpensAt: input.openRegistration ? now : null,
      registrationClosesAt: input.registrationClosesAt,
      contactEmail: input.contactEmail?.trim() || null,
      contactPhone: input.contactPhone?.trim() || null,
      description: input.description?.trim() || null,
      rulesetVersion: `${WKF_RULES.title} ${WKF_RULES.version}`,
    });

    // ── Its price list: the fees on sale, the periods, the closing time ──
    const priced = input.pricing ? await savePricingPlan(tx, ctx, event.id, input.pricing, now) : null;

    // ── Its categories ──
    let order = 0;
    for (const c of plan) {
      await addCategory(tx, ctx, {
        eventId: event.id, code: c.code, label: c.label, discipline: c.discipline as any,
        gender: c.gender, ageGroup: c.ageGroup, minAgeYears: c.minAgeYears, maxAgeYears: c.maxAgeYears,
        minWeightGrams: c.minWeightGrams, maxWeightGrams: c.maxWeightGrams, teamSize: c.teamSize,
        feeCode: c.feeCode, displayOrder: order++,
      } as any);
    }

    // ── The participation policy ──
    const versions = await tx.select().from(s.competitionPolicies)
      .where(eq(s.competitionPolicies.code, NKL_POLICY_CODE)).orderBy(asc(s.competitionPolicies.id));
    let approved = versions.find((v: any) => v.status === 'approved') ?? null;
    let approvedNow = false;
    if (!approved && input.approvePolicy) {
      const draft = versions.find((v: any) => v.status === 'draft' && v.version === NKL_POLICY_V1.version)
        ?? (versions.some((v: any) => v.version === NKL_POLICY_V1.version) ? null : await draftPolicy(tx, ctx, NKL_POLICY_V1));
      if (!draft) throw new EditionSetupError('policy_unavailable', 'The participation policy text could not be loaded for approval.');
      approved = await approvePolicy(tx, ctx, { policyId: draft.id, note: `Approved when setting up ${title}` }, now);
      approvedNow = true;
    }
    if (input.openRegistration && !approved) {
      throw new EditionSetupError('policy_not_approved', 'Registration cannot open until the participation policy is approved. Tick to approve it, or leave registration closed for now.');
    }

    // ── Series settings and the status of each public fact ──
    await setSeriesSettings(tx, ctx, event.id, {
      seriesCode: NKL_SERIES,
      editionLabel: String(input.editionLabel ?? '').trim() || null,
      policyCode: approved ? NKL_POLICY_CODE : null,
      factStatus: {
        dates: input.datesStatus,
        ...(input.city?.trim() ? { city: input.cityStatus } : {}),
        ...(input.venue?.trim() ? { venue: input.venueStatus } : {}),
      },
    }, now);

    // ── Review, sanction, publication ──
    const why = `Edition set up at /admin/nkl`;
    await transitionEvent(tx, ctx, { eventId: event.id, to: 'technical_review', reason: why }, now);
    await transitionEvent(tx, ctx, { eventId: event.id, to: 'sanction_review', reason: why }, now);
    await sanctionEvent(tx, ctx, {
      eventId: event.id, sanctionedByPersonId: input.sanctionedByPersonId!, sanctionReference: reference,
      rulesetVersion: `${WKF_RULES.title} ${WKF_RULES.version}`, reason: why,
    }, now);
    await transitionEvent(tx, ctx, { eventId: event.id, to: 'published', reason: why }, now);
    if (input.openRegistration) {
      await transitionEvent(tx, ctx, { eventId: event.id, to: 'registration_open', reason: why }, now);
    }

    // ── Its awards: the approved catalogue, once ──
    const awards = input.awards?.load ? await loadAwardsCatalogue(tx, ctx, event.id, { publish: input.awards.publish }, now) : null;

    const [row] = await tx.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, event.id)).limit(1);
    return {
      event: row,
      categories: plan.length,
      policy: approved ? { code: approved.code, version: approved.version, approvedNow } : null,
      opened: input.openRegistration,
      pricing: priced ? { entered: priced.entered, closesAt: new Date(row.registrationClosesAt).toISOString() } : null,
      awards: awards ? { created: awards.created, published: awards.published, proposed: awards.proposed } : null,
    };
  });
}

/**
 * The people who may be named as sanctioning an edition: current national
 * appointments (President, General Secretary …), everyone whose sign-in holds
 * a national role with the authority to sanction competitions, and the
 * signed-in person. A sign-in not yet linked to its holder's member record
 * shows no "Me": link it at Admin → Accounts and access, or name the person
 * by member ID on the form.
 */
export async function sanctionCandidates(db: DB, selfPersonId: number | null) {
  let rows: any[] = [];
  try {
    rows = await db.select({
      personId: t.teamAppointments.personId, title: t.teamAppointments.title,
      name: s.persons.fullName, federationId: s.persons.federationId,
    }).from(t.teamAppointments)
      .innerJoin(s.persons, eq(s.persons.id, t.teamAppointments.personId))
      .where(and(
        eq(t.teamAppointments.status, 'active' as any),
        eq(t.teamAppointments.scopeType, 'national' as any),
        inArray(t.teamAppointments.orgLevel, ['executive', 'director', 'head'] as any),
      ))
      .orderBy(asc(t.teamAppointments.orgLevel), asc(t.teamAppointments.title))
      .limit(40);
  } catch {
    rows = [];
  }
  const out = rows.map((r: any) => ({ personId: r.personId, label: `${r.title} — ${r.name}${r.federationId ? ` (${r.federationId})` : ''}` }));
  // National role holders who can sanction (FEDERATION_ADMIN, PRESIDENT …).
  try {
    const { ROLES, actionsForRole } = await import('@/lib/rbac');
    const sanctioning = (ROLES as readonly string[]).filter((r) => actionsForRole(r as any).includes('competition:sanction' as any));
    if (sanctioning.length) {
      const holders = await db.select({ personId: s.users.personId, role: s.roleBindings.role, name: s.persons.fullName, federationId: s.persons.federationId })
        .from(s.roleBindings).innerJoin(s.users, eq(s.users.id, s.roleBindings.userId)).innerJoin(s.persons, eq(s.persons.id, s.users.personId))
        .where(and(inArray(s.roleBindings.role, sanctioning), eq(s.roleBindings.scopeType, 'national' as any), eq(s.roleBindings.status, 'active' as any), eq(s.users.status, 'active')))
        .limit(40);
      for (const h of holders as any[]) {
        if (h.personId == null || out.some((o: any) => o.personId === h.personId)) continue;
        out.push({ personId: h.personId, label: `${String(h.role).replace(/_/g, ' ').toLowerCase().replace(/^./, (c: string) => c.toUpperCase())} — ${h.name}${h.federationId ? ` (${h.federationId})` : ''}` });
      }
    }
  } catch { /* the list still offers the appointments and "Me" */ }
  if (selfPersonId != null && !out.some((o: any) => o.personId === selfPersonId)) {
    const [me] = await db.select({ name: s.persons.fullName, federationId: s.persons.federationId }).from(s.persons)
      .where(eq(s.persons.id, selfPersonId)).limit(1);
    if (me) out.unshift({ personId: selfPersonId, label: `Me — ${me.name}${me.federationId ? ` (${me.federationId})` : ''}` });
  }
  return out as Array<{ personId: number; label: string }>;
}

/** The approved event-entry fees in force, for the fee choice on the form. */
export async function entryFeeOptions(db: DB, now: Date = new Date()) {
  const register = await feeRegister(db, now);
  return register
    .filter((r) => r.kind === 'event_entry' && r.state === 'approved')
    .map((r) => ({ code: r.code, label: r.label, amountPaise: r.amountPaise }));
}

export { CompetitionError };

/**
 * Add categories to an edition that already exists: an age group not chosen
 * at setup, or the national Under-12 group (owner, 25 November 2026: "we will
 * also accept applications from under-12 categories"). A code the edition
 * already has is skipped, so running it twice adds nothing. A priced edition's
 * new categories take its own entry fees (the individual fee, or the team fee
 * for the team's size); a team size with no fee in the price list is refused
 * rather than added unpriced.
 */
export async function addEditionCategories(db: DB, ctx: AuditContext, eventId: number, choices: CategoryChoice[]) {
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!event) throw new EditionSetupError('unknown_event', 'No such edition.');
  if (!choices.length) throw new EditionSetupError('no_categories', 'Tick at least one age group and discipline.');
  const existing = await db.select({ code: s.eventCategories.code, displayOrder: s.eventCategories.displayOrder }).from(s.eventCategories).where(eq(s.eventCategories.eventId, eventId));
  const have = new Set((existing as any[]).map((c) => c.code));
  const planned = planCategories(choices).filter((c) => !have.has(c.code));
  const { parsePlan } = await import('./registration-pricing');
  const plan = parsePlan(event.registrationPricing);
  if (plan) {
    for (const c of planned) {
      const code = categoryFeeCode(plan, c as any);
      if (!code) throw new EditionSetupError('category_without_fee', `${c.label} has no fee in this edition's price list (a team of ${c.teamSize ?? '?'}). Add a team fee for that size first.`);
      c.feeCode = code;
    }
  }
  let order = (existing as any[]).reduce((m, c) => Math.max(m, Number(c.displayOrder) || 0), 0) + 1;
  for (const c of planned) {
    await addCategory(db, ctx, {
      eventId, code: c.code, label: c.label, discipline: c.discipline as any,
      gender: c.gender, ageGroup: c.ageGroup, minAgeYears: c.minAgeYears, maxAgeYears: c.maxAgeYears,
      minWeightGrams: c.minWeightGrams, maxWeightGrams: c.maxWeightGrams, teamSize: c.teamSize,
      feeCode: c.feeCode, displayOrder: order++,
    } as any);
  }
  return { added: planned.map((c) => c.label), skipped: planCategories(choices).length - planned.length };
}
