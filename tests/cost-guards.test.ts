// The settings that keep one visitor from costing sixty server renders, and one
// stuck query from costing five minutes of function time.
//
// 2026-11-07: every admin screen was timing out at Vercel's 300 s limit, the
// site was "ultra slow", and the Vercel and Supabase bills spiked. Two causes,
// both pinned here:
//   1. prefetchAll + 'viewport' prefetched every link that scrolled into view —
//      ~60 server-rendered, database-reading pages per page view.
//   2. postgres.js pipelining through Supabase's transaction pooler left a
//      backend waiting for ever, so each prefetched admin page hung 300 s.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { connectionOptions } from '../src/db';

describe('cost guards', () => {
  const cfg = readFileSync('astro.config.mjs', 'utf8');

  it('links are not all prefetched', () => {
    expect(cfg).toMatch(/prefetchAll:\s*false/);
    expect(cfg).not.toMatch(/defaultStrategy:\s*'viewport'/);
  });

  it('a function cannot run for Vercel\'s full five minutes', () => {
    const m = cfg.match(/maxDuration:\s*(\d+)/);
    expect(m).toBeTruthy();
    expect(Number(m![1])).toBeLessThanOrEqual(60);
  });

  it('queries are not pipelined on the connection', () => {
    const opts = connectionOptions('postgres://u:p@aws-0-ap-south-1.pooler.supabase.com:6543/postgres');
    expect(opts.max_pipeline).toBe(1);
    expect(opts.max).toBe(1);
  });
});
