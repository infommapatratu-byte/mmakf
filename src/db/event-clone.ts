// Start a new event from an earlier one's CONFIGURATION (docs/MASTER-TRACKER.md
// EVT-01): the next NKL edition, or this year's state championship from last
// year's.
//
// WHAT IS COPIED: the kind, the organising unit, venue and city (as proposed
// facts, never confirmed), contact details, description, rule set, the series,
// the participation policy code, the weigh-in tolerance and the after-draw
// substitution rule, and every category with its limits and entry-fee code.
//
// WHAT NEVER IS: people, entries, delegations, officials, payments, draws,
// bouts, results, the sanction, the status, the registration window and the
// withdrawal and substitution deadlines. A new edition is a draft that the
// federation sanctions again; its dates and deadlines are its own decision.
//
// Birth-year bounds move with the edition: when the new event starts N years
// after the old one, a category for those born 2008–2009 becomes 2009–2010,
// because karate regulations define age by year of birth. Without a new start
// date they are copied as they were, and the result says so.

import { asc, eq } from 'drizzle-orm';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { createEvent, addCategory, CompetitionError } from './competition';
import { setSeriesSettings, FACT_FIELDS } from './nkl';

type DB = any;

export interface CloneInput {
  sourceEventId: number;
  title: string;
  startsOn?: string | null;
  endsOn?: string | null;
  editionLabel?: string | null;
}

const shiftYears = (iso: string | null, years: number) => {
  if (!iso || !years) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  // 29 February in a year that has none becomes 28 February.
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return `${String(y + years).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
};

export async function cloneEventConfiguration(db: DB, ctx: AuditContext, input: CloneInput) {
  const [source] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, input.sourceEventId)).limit(1);
  if (!source) throw new CompetitionError('unknown_event', 'Unknown event.');
  const startsOn = input.startsOn || null;
  const endsOn = input.endsOn || null;
  if (startsOn && !/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) throw new CompetitionError('bad_date', 'Give the start date as YYYY-MM-DD.');
  if (endsOn && !/^\d{4}-\d{2}-\d{2}$/.test(endsOn)) throw new CompetitionError('bad_date', 'Give the end date as YYYY-MM-DD.');

  // createEvent checks competition:write in the organising unit's scope.
  const event = await createEvent(db, ctx, {
    title: input.title,
    kind: source.kind,
    startsOn,
    endsOn,
    venue: source.venue,
    city: source.city,
    stateUnitId: source.stateUnitId,
    districtUnitId: source.districtUnitId,
    organiserDojoId: source.organiserDojoId,
    contactEmail: source.contactEmail,
    contactPhone: source.contactPhone,
    description: source.description,
    rulesetVersion: source.rulesetVersion,
  });

  // Series settings: every public fact starts as proposed.
  const proposed = Object.fromEntries(Object.keys(FACT_FIELDS).map((k) => [k, 'proposed' as const]));
  await setSeriesSettings(db, ctx, event.id, {
    seriesCode: source.seriesCode,
    editionLabel: input.editionLabel ?? null,
    policyCode: source.policyCode,
    weightToleranceGrams: source.weightToleranceGrams,
    substitutionAfterDraw: source.substitutionAfterDraw as 'directorate' | 'never',
    factStatus: proposed,
  });

  const years = startsOn && source.startsOn ? Number(startsOn.slice(0, 4)) - Number(String(source.startsOn).slice(0, 4)) : 0;
  const categories = await db.select().from(s.eventCategories)
    .where(eq(s.eventCategories.eventId, source.id))
    .orderBy(asc(s.eventCategories.displayOrder), asc(s.eventCategories.code));
  let birthBoundsKept = 0;
  for (const c of categories as any[]) {
    if ((c.bornOnOrAfter || c.bornOnOrBefore) && !years) birthBoundsKept++;
    await addCategory(db, ctx, {
      eventId: event.id,
      code: c.code,
      label: c.label,
      discipline: c.discipline,
      gender: c.gender,
      ageGroup: c.ageGroup,
      minAgeYears: c.minAgeYears,
      maxAgeYears: c.maxAgeYears,
      bornOnOrAfter: shiftYears(c.bornOnOrAfter, years),
      bornOnOrBefore: shiftYears(c.bornOnOrBefore, years),
      minWeightGrams: c.minWeightGrams,
      maxWeightGrams: c.maxWeightGrams,
      minGradeOrdinal: c.minGradeOrdinal,
      minGradeKind: c.minGradeKind,
      teamSize: c.teamSize,
      drawFormat: c.drawFormat,
      maxEntries: c.maxEntries,
      entriesPerDojo: c.entriesPerDojo,
      feeCode: c.feeCode,
      displayOrder: c.displayOrder,
    });
  }

  await writeAudit(db, ctx, {
    entityType: 'competition_event', entityId: event.id, action: 'create',
    newValue: { clonedFrom: source.code, categories: categories.length, birthYearsShiftedBy: years },
  });
  const [row] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, event.id)).limit(1);
  return { event: row, categories: categories.length, yearsShifted: years, birthBoundsKept };
}
