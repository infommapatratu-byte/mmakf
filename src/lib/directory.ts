// One search across the federation's public registers.
//
// THE COMPLAINT. People were findable only if you knew which register they were
// in, and governance mixed office bearers with instructors and staff. Each kind
// of person now has its own register — and this one search reaches all of
// them, so a parent, a school or an organiser can type a name and land on the
// right page:
//
//   senior faculty    editorial list, faculty tier          → /people/<slug>
//   instructors and   publicFaculty() — active coach         → /teachers#t-<id>
//   coaches           profiles, verified grades
//   licence holders   publicOfficialsDirectory() —          → /officials
//                     instructors, examiners, officials
//   black belts       blackBeltRegister()                    → /athlete/<id>
//   federation team   publicTeam()                           → /team
//   office bearers    editorial list, governance tier        → /governance
//   clubs             publishableClubs()                     → /clubs/<slug>
//   courses           publicCatalogue()                      → /courses/<slug>
//
// EVERY SOURCE IS AN EXISTING PUBLIC READ. Nothing here widens what is public:
// each function already decides who may appear, and this only searches what
// they return. Athletes are found by federation ID (/athletes) and, by weight
// category, through the rankings — never by browsing a list of minors.

import { get } from '@/lib/storage';
import { leadershipTier, profileHref } from '@/lib/people';

type DB = any;

const fold = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Every word of the query appears somewhere in the fields. An empty query matches all. */
export function matchesQuery(q: string | null | undefined, fields: unknown[]): boolean {
  const words = fold(q).split(/\s+/).filter((w) => w.length > 0);
  if (!words.length) return true;
  const hay = fields.map(fold).join(' ');
  return words.every((w) => hay.includes(w));
}

export interface DirectoryHit { name: string; detail: string; href: string }
export interface DirectorySection { key: string; title: string; seeAll: string; hits: DirectoryHit[]; total: number }

const CAP = 8;

function section(key: string, title: string, seeAll: string, hits: DirectoryHit[]): DirectorySection {
  return { key, title, seeAll, hits: hits.slice(0, CAP), total: hits.length };
}

/** Search every public register for a query of at least two characters. */
export async function directorySearch(db: DB | null, q: string): Promise<DirectorySection[]> {
  const query = String(q ?? '').trim().slice(0, 60);
  if (query.length < 2) return [];
  const out: DirectorySection[] = [];
  const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => { try { return await fn(); } catch { return fallback; } };

  const leadership = ((await safe(() => get<any[]>('leadership'), [] as any[])) || []) as any[];
  const people = leadership.filter((p) => matchesQuery(query, [p.name, p.role, p.rank, p.specialty]));
  out.push(section('senior', 'Senior faculty and office bearers', '/governance', people.map((p) => ({
    name: String(p.name),
    detail: [p.role, p.rank, leadershipTier(p) === 'governance' ? 'Office bearer' : 'Senior faculty'].filter(Boolean).join(' · '),
    href: profileHref(p.name) ?? (leadershipTier(p) === 'governance' ? '/governance' : '/teachers'),
  }))));

  if (db) {
    const { publicFaculty } = await import('@/db/coaches');
    const faculty = await safe(() => publicFaculty(db, { limit: 500 }), [] as any[]);
    out.push(section('faculty', 'Instructors and coaches', `/teachers?q=${encodeURIComponent(query)}`,
      faculty.filter((m: any) => matchesQuery(query, [m.fullName, m.headline, m.verifiedGrade, m.statedGrade, m.dojo, m.district, m.state, m.baseCity]))
        .map((m: any) => ({
          name: m.fullName,
          detail: [m.verifiedGrade ?? (m.statedGrade ? `${m.statedGrade} (stated)` : null), m.dojo, m.state ?? m.baseCity].filter(Boolean).join(' · '),
          href: m.federationId ? `/teachers?q=${encodeURIComponent(m.fullName)}#t-${m.federationId}` : '/teachers',
        }))));

    const { publicOfficialsDirectory } = await import('@/db/officials');
    const LABEL = { instructor: 'Instructor licence', examiner: 'Examiner', official: 'Referee / judge / official' } as const;
    const licences: DirectoryHit[] = [];
    for (const registry of ['instructor', 'examiner', 'official'] as const) {
      const rows = await safe(() => publicOfficialsDirectory(db, registry), [] as any[]);
      for (const r of rows) {
        if (matchesQuery(query, [r.fullName, r.federationId, r.level, r.kind])) {
          licences.push({ name: r.fullName, detail: [LABEL[registry], r.level, r.kind].filter(Boolean).join(' · '), href: `/officials?registry=${registry}` });
        }
      }
    }
    out.push(section('licences', 'Licensed instructors, examiners and officials', '/officials', licences));

    const { blackBeltRegister } = await import('@/db/grading');
    const belts = await safe(() => blackBeltRegister(db, { q: query }), [] as any[]);
    out.push(section('blackbelts', 'Black belt register', `/black-belts?q=${encodeURIComponent(query)}`, belts.map((b: any) => ({
      name: b.fullName,
      detail: [b.gradeLabel, b.dojo, b.state].filter(Boolean).join(' · '),
      href: `/athlete/${encodeURIComponent(b.federationId)}`,
    }))));

    const { publicTeam } = await import('@/db/team');
    const team = await safe(() => publicTeam(db), [] as any[]);
    out.push(section('team', 'Federation team', '/team', team.filter((m: any) => matchesQuery(query, [m.fullName, m.title, m.department, m.scopeLabel]))
      .map((m: any) => ({ name: m.fullName, detail: [m.title, m.department, m.scopeLabel].filter(Boolean).join(' · '), href: '/team' }))));

    const { publishableClubs } = await import('@/db/clubs');
    const clubs = await safe(() => publishableClubs(db), [] as any[]);
    out.push(section('clubs', 'Clubs and dojos', '/clubs', clubs.filter((c: any) => matchesQuery(query, [c.name, c.city]))
      .map((c: any) => ({ name: c.name, detail: c.city ?? '', href: `/clubs/${c.slug}` }))));

    const { publicCatalogue } = await import('@/db/course-catalogue');
    const courses = await safe(() => publicCatalogue(db), [] as any[]);
    out.push(section('courses', 'Courses', '/courses', courses.filter((c: any) => matchesQuery(query, [c.title, c.summary, c.category, c.level]))
      .map((c: any) => ({ name: c.title, detail: [c.category, c.level].filter(Boolean).join(' · '), href: `/courses/${c.slug}` }))));
  }

  // The academy: grades, schools and careers, from the catalogue itself.
  const { LEVELS, SCHOOLS, PATHWAYS } = await import('@/data/academy-catalogue');
  out.push(section('academy', 'Academy: grades and schools', '/courses', [
    ...LEVELS.filter((l) => matchesQuery(query, [l.name, l.grade, l.meaning, 'grade belt dan kyu academy']))
      .map((l) => ({ name: `${l.name} · ${l.grade}`, detail: l.meaning.slice(0, 120), href: `/courses/levels/${l.slug}` })),
    ...SCHOOLS.filter((s) => matchesQuery(query, [s.name, s.mission, ...s.departments, 'school academy programme']))
      .map((s) => ({ name: s.name, detail: s.departments.join(' · '), href: `/courses/schools/${s.slug}` })),
  ]));
  out.push(section('careers', 'Careers in Karate', '/courses/careers',
    PATHWAYS.filter((p) => matchesQuery(query, [p.title, p.summary, p.mmakf, ...p.external, 'career careers job salary income']))
      .map((p) => ({ name: p.title, detail: p.mmakf ?? 'Qualifications set outside MMAKF', href: `/courses/careers/${p.slug}` }))));

  // Fees: from the same list /fees renders, so a search for "grading" or "fee"
  // lands on the row with the price and the Pay button. Works without a
  // database too — the office's master is the fallback there as on the page.
  const { publicFeeList, priceText, STATE_LABEL, feeAnchor } = await import('@/db/public-fees');
  const fees = await safe(() => publicFeeList(db), null);
  if (fees) {
    const hits: DirectoryHit[] = [];
    for (const g of fees.groups) {
      for (const f of g.fees) {
        if (!matchesQuery(query, [f.label, g.title, f.note, 'fee fees price prices pay payment cost'])) continue;
        hits.push({
          name: f.label,
          detail: [priceText(f), f.amountPaise != null ? STATE_LABEL[f.state] : null, g.title].filter(Boolean).join(' · '),
          href: f.action.kind === 'course' ? f.action.href : `/fees#${feeAnchor(f.code)}`,
        });
      }
    }
    out.push(section('fees', 'Fees', '/fees', hits));
  }
  return out.filter((x) => x.total > 0);
}
