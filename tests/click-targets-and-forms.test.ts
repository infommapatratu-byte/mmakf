// Owner, 3 December 2026: "when I click on the button it's taking to many other
// places … when I click on the application for school it goes to MMAKF Globe,
// not to the form … all forms are also not containing the appropriate
// sections".
//
// Two causes of the wrong destinations, both invisible layers over the page:
//   · the closed menu's group links were set `visibility: visible` inside a
//     hidden panel, so they stayed clickable at opacity 0 over every page;
//   · the search palette's global `.cp` rule (fixed, full screen) also matched
//     the /compete page's own `.cp` sections.
// The browser check that finds this class of fault on the built site is the
// "clicks land elsewhere" check in scripts/qa/site-audit.mjs.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  WIZARD_STEPS, stepFor, stepsFor, validateSubmission, kindSpecificAnswers,
} from '../src/db/applications';
import { registrationPath, registrationType } from '../src/data/registration-centre';
import { audienceBySlug } from '../src/data/audiences';

function files(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (e.name.endsWith('.astro')) out.push(p);
  }
  return out;
}

describe('a click lands on the control under the pointer', () => {
  const base = readFileSync('src/layouts/Base.astro', 'utf8');

  it('the closed menu panel takes no clicks, and its groups inherit its hidden state', () => {
    const rule = base.match(/\.nav-links \.nav-sub \{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/visibility:\s*inherit/);
    expect(rule).not.toMatch(/visibility:\s*visible/);
    expect(base).toMatch(/\.nav-links:not\(\.open\), \.nav-links:not\(\.open\) \* \{ pointer-events: none; \}/);
    // A sticky :hover on a phone cannot reopen a group of the closed panel.
    expect(base).toMatch(/\.nav-links:not\(\.open\) \.nav-item:hover > \.nav-sub/);
  });

  it('no page or component borrows a class that a global stylesheet lays over the whole screen', () => {
    const all = [...files('src/components'), ...files('src/layouts'), ...files('src/pages')];
    const overlays: Array<{ cls: string; owner: string }> = [];
    for (const f of files('src/components')) {
      const text = readFileSync(f, 'utf8');
      const global = text.split('<style is:global>')[1];
      if (!global) continue;
      for (const m of global.matchAll(/(?:^|\n)\s*\.([a-zA-Z][\w-]*)\s*\{([^}]*)\}/g)) {
        if (/position:\s*fixed/.test(m[2])) overlays.push({ cls: m[1], owner: f });
      }
    }
    expect(overlays.map((o) => o.cls)).toContain('cp');
    const borrowed: string[] = [];
    for (const { cls, owner } of overlays) {
      for (const f of all) {
        if (f === owner) continue;
        const text = readFileSync(f, 'utf8');
        for (const m of text.matchAll(/class="([^"{}]*)"/g)) {
          if (m[1].split(/\s+/).includes(cls)) borrowed.push(`${f.replace(/\\/g, '/')}: .${cls}`);
        }
      }
    }
    expect(borrowed).toEqual([]);
  });
});

describe('each applicant gets the form for their kind of institution', () => {
  const names = (answers: Record<string, unknown>, step: number) =>
    stepFor(WIZARD_STEPS[step - 1], answers).fields.map((f) => f.name);
  const field = (answers: Record<string, unknown>, step: number, name: string) =>
    stepFor(WIZARD_STEPS[step - 1], answers).fields.find((f) => f.name === name);

  it('keeps twenty steps, and step one is the same for everyone', () => {
    expect(stepsFor({ institutionType: 'school' })).toHaveLength(20);
    expect(names({ institutionType: 'school' }, 1)).toEqual(names({ institutionType: 'corporate' }, 1));
  });

  it('asks a school for its board, its classes and when in the school day', () => {
    const school = { institutionType: 'school' };
    expect(stepFor(WIZARD_STEPS[2], school).title).toBe('Your school');
    expect(names(school, 3)).toEqual(expect.arrayContaining(['schoolBoard', 'schoolClasses', 'schoolGender']));
    expect(field(school, 3, 'populationCount')!.label).toBe('Students in the school');
    expect(names(school, 4)).toContain('participatingClasses');
    expect(field(school, 8, 'timing')!.options!.map((o) => o.value)).toContain('after_school');
    expect(field(school, 7, 'programmeFormats')!.options!.map((o) => o.value)).toContain('pe_period');
    expect(names(school, 12)).toContain('verifiedInstructors');
    expect(names(school, 16)).toEqual(expect.arrayContaining(['consentForms', 'demonstration']));
    expect(field(school, 17, 'contactRole')!.label).toBe('Role at the school');
  });

  it('asks a company about its people and working hours, never a school board', () => {
    const company = { institutionType: 'corporate' };
    expect(stepFor(WIZARD_STEPS[2], company).title).toBe('Your company');
    expect(names(company, 3)).toEqual(expect.arrayContaining(['industry', 'workPattern']));
    expect(names(company, 3)).not.toContain('schoolBoard');
    expect(field(company, 3, 'populationCount')!.label).toBe('Employees');
    expect(field(company, 8, 'timing')!.options!.map((o) => o.value)).toContain('lunch');
    expect(names(company, 12)).not.toContain('verifiedInstructors');
  });

  it('validates only what this applicant was asked, against the choices they were shown', () => {
    const base = {
      institutionName: 'X', city: 'Ranchi', stateName: 'Jharkhand', requirements: 'Karate',
      contactName: 'A', contactEmail: 'a@example.test',
    };
    // A school's board means nothing to a company and is not checked for one.
    expect(validateSubmission({ ...base, institutionType: 'corporate', schoolBoard: 'not-a-board' })).toEqual([]);
    expect(validateSubmission({ ...base, institutionType: 'school', schoolBoard: 'not-a-board' }).map((p) => p.field)).toContain('schoolBoard');
    // "At lunch" is a company's choice, not a school's.
    expect(validateSubmission({ ...base, institutionType: 'school', timing: ['lunch'] }).map((p) => p.field)).toContain('timing');
    expect(validateSubmission({ ...base, institutionType: 'corporate', timing: ['lunch'] })).toEqual([]);
  });

  it('MMAKF Globe asks for the country and refuses India', () => {
    const globe = { institutionType: 'university', programme: 'globe' };
    expect(names(globe, 2)).toContain('country');
    expect(names({ institutionType: 'university' }, 2)).not.toContain('country');
    expect(field(globe, 2, 'stateName')!.label).toBe('State, province or region');
    expect(names(globe, 7)).toEqual(expect.arrayContaining(['globeComponents', 'localPartner']));
    const base = {
      ...globe, institutionName: 'Uni', city: 'Kathmandu', stateName: 'Bagmati', requirements: 'Club',
      contactName: 'A', contactEmail: 'a@example.test',
    };
    expect(validateSubmission({ ...base, country: 'India' }).map((p) => p.field)).toContain('country');
    expect(validateSubmission({ ...base })).not.toEqual([]);
    expect(validateSubmission({ ...base, country: 'Nepal' })).toEqual([]);
  });

  it('shows the office the answers that have no column, in the applicant’s words', () => {
    const rows = kindSpecificAnswers({
      institutionType: 'school', schoolBoard: 'cbse', schoolClasses: ['middle', 'secondary'],
      verifiedInstructors: true, website: 'https://school.example', contactName: 'In a column',
    });
    expect(rows).toEqual(expect.arrayContaining([
      { label: 'Board', value: 'CBSE' },
      { label: 'Classes in the school', value: 'Middle (classes VI to VIII), Secondary (classes IX and X)' },
      { label: 'Instructors with police verification', value: 'Yes' },
      { label: 'Website', value: 'https://school.example' },
    ]));
    expect(rows.some((r) => r.value === 'In a column')).toBe(false);
    expect(kindSpecificAnswers({ institutionType: 'university', programme: 'globe', country: 'Nepal' })[0])
      .toEqual({ label: 'Programme', value: 'MMAKF Globe (an institution outside India)' });
  });
});

describe('Register opens the form, not another page', () => {
  it('the institutions in the Registration Centre open their own application forms', () => {
    expect(registrationType('school')!.href).toBe('/learn/apply?audience=school');
    expect(registrationType('university')!.href).toBe('/learn/apply?audience=university');
    expect(registrationType('company')!.href).toBe('/learn/apply?audience=corporate');
    expect(registrationType('government')!.href).toBe('/learn/apply?audience=government');
    expect(registrationType('ngo')!.href).toBe('/learn/apply?audience=ngo');
    expect(registrationType('globe')!.href).toBe('/learn/apply?audience=university&programme=globe');
    for (const level of ['school', 'college', 'corporate', 'institution']) {
      expect(registrationPath('network')!.types.some((t) => t.href === `/affiliate-register?level=${level}`), level).toBe(true);
    }
  });

  it('the MMAKF Globe page proposes a Globe collaboration, not a university application', () => {
    expect(audienceBySlug('globe')!.action.href).toBe('/learn/apply?audience=university&programme=globe');
  });
});

describe('the affiliation form asks each level its own questions', async () => {
  const { AFFILIATION_LEVELS } = await import('../src/db/affiliation-payments');
  const { affiliationForm, affiliationAnswers } = await import('../src/data/affiliation-form');
  const { cleanDetails } = await import('../src/lib/detail-fields');

  it('has a section, a name label and a contact label for every level', () => {
    for (const l of AFFILIATION_LEVELS) {
      const f = affiliationForm(l.key);
      expect(f, l.key).not.toBeNull();
      expect(f!.fields.length, l.key).toBeGreaterThan(0);
      expect(f!.nameLabel, l.key).toMatch(/name/i);
    }
    expect(affiliationForm('school')!.fields.map((x) => x.name)).toEqual(expect.arrayContaining(['board', 'principal', 'students']));
    expect(affiliationForm('state')!.fields.map((x) => x.name)).toEqual(expect.arrayContaining(['president', 'generalSecretary', 'districts', 'clubs']));
    expect(affiliationForm('club')!.fields.map((x) => x.name)).toEqual(expect.arrayContaining(['chiefInstructor', 'chiefInstructorGrade', 'students']));
    expect(affiliationForm('__proto__')).toBeNull();
  });

  it('keeps only the chosen level’s answers, checked, and says what to correct', () => {
    const form = affiliationForm('club')!;
    const ok = cleanDetails(form.fields, {
      'ad.club.chiefInstructor': '  Sensei A  ', 'ad.club.chiefInstructorGrade': 'dan3', 'ad.club.students': '45',
      'ad.school.board': 'cbse', 'ad.club.notAQuestion': 'x',
    }, 'ad.club.');
    expect(ok).toEqual({ details: { chiefInstructor: 'Sensei A', chiefInstructorGrade: 'dan3', students: 45 }, problems: [] });
    const bad = cleanDetails(form.fields, { 'ad.club.students': 'forty', 'ad.club.chiefInstructorGrade': 'dan99' }, 'ad.club.');
    expect(bad.details).toEqual({});
    expect(bad.problems).toHaveLength(2);
  });

  it('shows the office the level’s answers in the words of the choices', () => {
    expect(affiliationAnswers({ affiliationLevel: 'club', affiliationDetails: { chiefInstructorGrade: 'dan3', students: 45 } }))
      .toEqual([{ label: 'Chief instructor’s grade', value: '3rd Dan' }, { label: 'Students training now', value: '45' }]);
    expect(affiliationAnswers({ affiliationLevel: 'school' })).toEqual([]);
  });

  it('the page and the API use the same question list', () => {
    const page = readFileSync('src/pages/affiliate-register.astro', 'utf8');
    const api = readFileSync('src/pages/api/affiliate/register.ts', 'utf8');
    expect(page).toContain('data-level-fields');
    expect(page).toContain('`ad.${l.key}.${f.name}`');
    expect(api).toContain('cleanDetails(form.fields, body, `ad.${level.key}.`)');
    expect(api).toContain('affiliationDetails: own.details');
  });
});

describe('the role application asks each role its own questions', async () => {
  const { APPLICABLE_ROLES } = await import('../src/db/onboarding');
  const { roleDetails } = await import('../src/data/role-details');

  it('has a section for every role that can be applied for, and none is required', () => {
    for (const r of APPLICABLE_ROLES) expect(roleDetails(r), r).not.toBeNull();
    expect(roleDetails('REFEREE')!.fields.map((f) => f.name)).toContain('licence');
    expect(roleDetails('INSTRUCTOR')!.fields.map((f) => f.name)).toContain('firstAid');
    expect(roleDetails('ATHLETE')!.fields.map((f) => f.name)).toEqual(expect.arrayContaining(['club', 'events']));
  });

  it('the page shows the chosen role’s section without a script, and files the answers under their labels', () => {
    const page = readFileSync('src/pages/join.astro', 'utf8');
    for (const r of APPLICABLE_ROLES) {
      expect(page).toContain(`.join-form:has(#ap-role option[value="${r}"]:checked) .join-more[data-role-details="${r}"]`);
    }
    expect(page).toContain('for (const a of detailAnswers(own?.fields ?? [], cleaned.details)) evidence[a.label] = a.value;');
    expect(page).not.toMatch(/<script[\s>]/);
  });
});
