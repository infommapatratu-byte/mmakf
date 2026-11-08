// The academy catalogue joined to the federation's own published data.
//
// The catalogue (src/data/academy-catalogue.ts) holds the structure. The facts
// that already have an owner are READ, never restated: the minimum time in each
// Dan grade from the grading data /belt-system publishes (content key
// `beltGrading`), and what each kyu grade studies from the syllabus (content key
// `syllabus`). An office edit to either shows up here the same day.

import { get } from '@/lib/storage';
import { LEVELS, STAGES, minimumYears, type Level, type Stage } from '@/data/academy-catalogue';

export interface SyllabusRow { grade: string; belt: string; kihon: string; kata: string; kumite: string }

export interface LevelFacts {
  level: Level;
  /** The published minimum time in this grade, as written ("Minimum 2 years after Shodan"). */
  timeNote: string | null;
  minYears: number | null;
  /** What this grade studies toward the next one. */
  syllabus: SyllabusRow | null;
}

export interface StageFacts {
  stage: Stage;
  levels: LevelFacts[];
  /** Sum of the published minimum years from the stage's first grade to the grade that completes it; null when any is unpublished. */
  minYears: number | null;
}

export interface AcademyFacts {
  levels: LevelFacts[];
  stages: StageFacts[];
  /** Published minimum years from Shodan to Judan, or null when the data does not state every step. */
  shodanToJudan: number | null;
}

const firstWord = (v: unknown) => String(v ?? '').trim().split(/[\s—-]+/)[0].toLowerCase();

export async function academyFacts(): Promise<AcademyFacts> {
  let grading: any = null;
  let syllabus: any[] = [];
  try { grading = await get<any>('beltGrading'); } catch { grading = null; }
  try { syllabus = (await get<any[]>('syllabus')) ?? []; } catch { syllabus = []; }

  const danNotes = new Map<string, string>();
  for (const d of Array.isArray(grading?.dan) ? grading.dan : []) danNotes.set(firstWord(d?.rank), String(d?.note ?? ''));
  const rows = new Map<string, SyllabusRow>();
  for (const r of Array.isArray(syllabus) ? syllabus : []) if (r?.grade) rows.set(String(r.grade), r as SyllabusRow);

  const levels: LevelFacts[] = LEVELS.map((level) => {
    const note = level.kind === 'dan' ? danNotes.get(level.rankKey.toLowerCase()) ?? null : null;
    return {
      level,
      timeNote: note || null,
      minYears: minimumYears(note),
      syllabus: level.syllabusGrade ? rows.get(level.syllabusGrade) ?? null : null,
    };
  });
  const bySlug = new Map(levels.map((f) => [f.level.slug, f]));

  const spanYears = (fromSlug: string, toSlug: string): number | null => {
    const from = bySlug.get(fromSlug)?.level.order;
    const to = bySlug.get(toSlug)?.level.order;
    if (from == null || to == null) return null;
    let sum = 0;
    for (const f of levels) {
      if (f.level.order <= from || f.level.order > to) continue;
      if (f.minYears == null) return null;
      sum += f.minYears;
    }
    return sum;
  };

  const stages: StageFacts[] = STAGES.map((stage) => ({
    stage,
    levels: levels.filter((f) => f.level.stage === stage.key),
    minYears: stage.key === 'foundation' ? null : spanYears(stage.fromLevel, stage.toLevel),
  }));

  return { levels, stages, shodanToJudan: spanYears('shodan', 'judan') };
}

/** "10th Kyu · White Belt", "I Dan · Shodan" */
export function levelTitle(l: Level): string {
  return l.kind === 'kyu' ? `${l.name} · ${l.grade}` : `${l.name} · ${l.grade}`;
}
