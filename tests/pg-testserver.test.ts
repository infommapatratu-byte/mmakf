// scripts/pg-testserver.mjs keeps the wire protocol's rule for errors, so the
// suites that point a real app at it test the app and not PGlite's quirk.
//
// The quirk (measured 24 December 2026): PGlite answers a failed
// extended-protocol message with ErrorResponse AND ReadyForQuery at once, then
// another ReadyForQuery for the Sync. postgres.js, which sends the next
// statement before reading the first answer, then gave each answer to the
// statement before it: a failed query and a 'select 1' came back succeeded and
// failed, and /live hung on its second request in
// tests/live-error-disclosure.test.ts. Driven exactly as the app's own client
// is set up (src/db/index.ts connectionOptions(): max 1, max_pipeline 1,
// prepare false).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import postgres from 'postgres';

const PORT = 7300 + (process.pid % 400);
let srv: ChildProcess | null = null;
let app: ReturnType<typeof postgres> | null = null;
let other: ReturnType<typeof postgres> | null = null;

beforeAll(async () => {
  srv = spawn(process.execPath, ['scripts/pg-testserver.mjs', String(PORT), '4'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const up = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 30_000);
    srv!.stdout!.on('data', (d) => { if (String(d).includes('ready on')) { clearTimeout(timer); resolve(true); } });
    srv!.on('exit', () => { clearTimeout(timer); resolve(false); });
  });
  if (!up) throw new Error(`pg-testserver did not start on ${PORT}`);
  const url = `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`;
  const opts = { max: 1, idle_timeout: 20, connect_timeout: 10, prepare: false, max_pipeline: 1, ssl: false as const, onnotice: () => {} };
  app = postgres(url, opts);
  other = postgres(url, opts);
}, 60_000);

afterAll(async () => {
  await app?.end({ timeout: 5 }).catch(() => {});
  await other?.end({ timeout: 5 }).catch(() => {});
  srv?.kill();
});

/** Each statement's outcome, in order: 'ok' or 'failed'. */
const outcomes = async (qs: Array<Promise<unknown>>) =>
  (await Promise.allSettled(qs)).map((r) => (r.status === 'fulfilled' ? 'ok' : 'failed'));

describe('pg-testserver: an error answers only its own statement', () => {
  it('statements sent together each get their own answer around a failure', async () => {
    expect(await outcomes([app!`select 1 from "missing_a"`, app!`select 1`])).toEqual(['failed', 'ok']);
    expect(await outcomes([app!`select 1`, app!`select 1 from "missing_b"`, app!`select 2`])).toEqual(['ok', 'failed', 'ok']);
    expect(await outcomes([app!`select 1 from "x"`, app!`select 1 from "y"`, app!`select 1 from "z"`])).toEqual(['failed', 'failed', 'failed']);
    // And the right answer, not merely the right outcome.
    const [n] = await app!`select 42 as n`;
    expect(Number(n.n)).toBe(42);
  });

  it('a failed transaction fails, and the connection works after it', async () => {
    await expect(app!.begin(async (tx) => { await tx`select 1 from "missing_c"`; })).rejects.toThrow(/missing_c/);
    const [r] = await app!`select 7 as n`;
    expect(Number(r.n)).toBe(7);
  });

  it('a long answer that fails at its end, then the next statement: still each its own answer', async () => {
    // Thousands of rows, then a division by zero on the last: the answer is long enough to come in
    // pieces, and the error must still be found in it (review, 24 December 2026).
    const big = app!`select case when g < 20000 then g else 1 / (g - g) end as n from generate_series(1, 20000) g`;
    expect(await outcomes([big, app!`select 5 as n`])).toEqual(['failed', 'ok']);
    const [r] = await app!`select 6 as n`;
    expect(Number(r.n)).toBe(6);
  });

  // The clients share PGlite's one session (scripts/pg-testserver.mjs): statements without parameters,
  // as here, go in one piece; two clients with parameterized statements at once are not supported.
  it('serves more than one client when asked to, and a failure on one does not disturb the other', async () => {
    const [a, b] = await Promise.allSettled([app!`select 1 from "missing_d"`, other!`select 3 as n`]);
    expect(a.status).toBe('rejected');
    expect(b.status).toBe('fulfilled');
    expect(Number((b as any).value[0].n)).toBe(3);
  });
});
