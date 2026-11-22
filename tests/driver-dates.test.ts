// A Date bound inside a raw `sql` template breaks on the production driver.
//
// drizzle's postgres-js driver installs pass-through serializers for the
// timestamp types, so `sql`${table.endsAt} > ${someDate}`` sends the Date object
// itself and postgres.js throws ("The string argument must be of type string…
// Received an instance of Date"). PGlite, which every other test uses, accepts
// it — so this was invisible until the teaching timetable placed its first
// class against a real postgres.js connection on 10 November 2026: every class
// at a dojo failed in the scheduling engine's conflict check.
//
// Compare timestamp columns with lt()/gt()/lte()/gte(), which map the value
// through the column on every driver, or bind `${d.toISOString()}::timestamptz`.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|astro)$/.test(f) ? [p] : [];
  });
}

describe('no Date is bound inside a raw sql comparison on a timestamp column', () => {
  it('src/ compares timestamp columns with lt()/gt(), not sql`${col} > ${date}`', () => {
    const bad: string[] = [];
    // Any *At column (startsAt, endsAt, registrationOpensAt…): the public
    // entry catalogue bound `now` this way on registrationOpensAt/ClosesAt.
    const pat = /sql`\$\{[\w.]+\.\w+At\} [<>]=? \$\{\w+\}`/;
    for (const f of files('src')) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => { if (pat.test(line)) bad.push(`${f}:${i + 1}`); });
    }
    expect(bad).toEqual([]);
  });
});
