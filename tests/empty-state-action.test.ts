// Every empty state names a way forward — and a page never crashes for lack of one.
//
// THE OUTAGE THIS PINS. /clubs rendered <EmptyState> without its required
// `action` prop, and EmptyState read `action.href`. Production holds no clubs
// yet, so the empty branch ran on every visit and the page died mid-stream:
// "Cannot read properties of undefined (reading 'href')", 24 times in a day,
// on every deployment. The Props type says `action` is required, but .astro
// files are not type-checked in CI, so nothing caught it. This scan does.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.astro')) out.push(p);
  }
  return out;
}

describe('every <EmptyState> passes an action', () => {
  it('no call omits the required action prop', () => {
    const offenders: string[] = [];
    let calls = 0;
    for (const f of walk('src')) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/<EmptyState\b([\s\S]*?)\/>/g)) {
        calls++;
        const rel = f.split('\\').join('/');
        if (!/\baction=/.test(m[1])) offenders.push(`${rel}:${src.slice(0, m.index).split('\n').length}`);
      }
    }
    expect(calls).toBeGreaterThan(0);
    expect(offenders, 'these empty states would crash the page (action.href of undefined)').toEqual([]);
  });

  it('no state component is given a prop it does not have (description= was silently dropped)', () => {
    // technical-library passed `description` to EmptyState and ErrorState, which
    // take `body` — so every explanation, and the refusal message after a
    // decision, rendered as nothing: a refused click looked like a button that
    // did not work.
    const offenders: string[] = [];
    for (const f of walk('src')) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/<(EmptyState|ErrorState)\b([\s\S]*?)\/>/g)) {
        if (/\bdescription=/.test(m[2])) offenders.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the component itself survives a missing action instead of crashing the page', () => {
    const c = readFileSync('src/components/states/EmptyState.astro', 'utf8');
    expect(c).toMatch(/action\s*&&|action\?\./);
  });
});

describe('every <ErrorState> says what is safe', () => {
  it('no call omits the required safe prop', () => {
    const offenders: string[] = [];
    for (const f of walk('src')) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/<ErrorState\b([\s\S]*?)\/>/g)) {
        if (!/\bsafe=/.test(m[1])) offenders.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('an empty class register is not a dead end', () => {
  it('the register form is rendered even with nobody booked, with a walk-in field the server reads', () => {
    const page = readFileSync('src/pages/admin/timetable.astro', 'utf8');
    // "enter them below" used to point at a form that was only rendered when somebody was booked.
    expect(page).not.toMatch(/sheet\.rows\.length === 0 \? \(\s*<EmptyState/);
    expect(page).toContain('name="walkIns"');
    expect(page).toContain("field('walkIns')");
    expect(page).toMatch(/No member has the ID/);
  });
});
