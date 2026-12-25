// The 8-seat internship listings (migration 0151) are written by
// scripts/hiring/internship-listings.mjs from the role map
// (src/data/hiring/role-map.ts). The migration must be exactly what the
// script writes today, so the map and the database never disagree, and each
// listing must carry the terms the policy requires (src/lib/hiring/policy.ts).

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { listingRows, listingReference, internshipStages, LISTING_SCHEDULE } from '../scripts/hiring/internship-listings.mjs';
import { internshipSpecialisations, SEATS_PER_INTERNSHIP } from '../src/data/hiring/role-map';
import { defaultStages } from '../src/db/recruitment';
import { internshipProblems, INTERNSHIP } from '../src/lib/hiring/policy';

describe('the internship listings migration', () => {
  it('is exactly what the script writes from the role map', () => {
    const out = execFileSync(process.execPath, ['scripts/hiring/internship-listings.mjs', '--check'], { encoding: 'utf8' });
    expect(out).toMatch(/0151 matches the role map/);
  });

  it('has one listing per specialisation, with a stable reference and address', () => {
    const rows = listingRows();
    const specs = internshipSpecialisations();
    expect(rows.length).toBe(specs.length);
    expect(new Set(rows.map((r: any) => r.code)).size).toBe(rows.length);
    expect(new Set(rows.map((r: any) => r.ref)).size).toBe(rows.length);
    expect(new Set(rows.map((r: any) => r.slug)).size).toBe(rows.length);
    for (const r of rows) expect(r.ref).toBe(listingReference(r.code));
    expect(listingReference('HR.records')).toBe(listingReference('HR.records'));
    const sql = readFileSync('drizzle/0151_internship_listings.sql', 'utf8');
    expect(sql).toContain(`${rows.length} listings, ${rows.length * SEATS_PER_INTERNSHIP} seats.`);
  });

  it('gives each listing the stages the desk gives a new internship in its department', () => {
    for (const r of listingRows()) {
      expect(r.stages, r.code).toEqual(defaultStages('internship', r.dept));
      expect(internshipStages(r.dept)).toEqual(defaultStages('internship', r.dept));
    }
  });

  it('writes listings that meet the internship rules once a supervisor is named', () => {
    for (const r of listingRows()) {
      const problems = internshipProblems({
        level: 'internship', employmentType: 'intern', payKind: 'unpaid', country: 'India', title: r.title,
        description: r.description, responsibilities: r.responsibilities, qualifications: r.qualifications,
        experience: r.experience, skills: r.skills, minExperienceYears: 0,
        durationMinMonths: INTERNSHIP.minMonths, durationMaxMonths: INTERNSHIP.maxMonths, hoursPerWeek: INTERNSHIP.hoursPerWeek,
        learningGoals: r.learningGoals, schedule: LISTING_SCHEDULE, acceptanceCriteria: r.acceptance, minAge: 18,
      });
      expect(problems, r.code).toEqual([]);
      expect(r.learningGoals.split('\n').map((l: string) => l.split(':')[0])).toEqual(['Learn', 'Show it']);
      expect(r.title.endsWith(' Intern')).toBe(true);
    }
  });
});
