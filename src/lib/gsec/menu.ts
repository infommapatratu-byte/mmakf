// Whether Karate India Network's menu shows "KIN Global Security" (D-008, as
// amended by D-015): only while the security homepage is public, that is,
// while the approval in force for it covers its words as they are now, the
// same test the page itself applies (src/db/gsec-public.ts unitStates).
//
// Every KIN page renders the menu, and none of them needs the database for
// anything else, so the answer is kept for a minute per server, a lookup that
// takes longer than 300 ms or fails counts as "hidden" for that minute, and
// only one lookup runs at a time. While the next lookup runs, an expired
// "hidden" is used, but an expired "shown" never is: those requests wait for
// the fresh answer (at most 300 ms), so a homepage taken down on another server
// never keeps its menu entry and contact-form note past the minute. The pages
// of the security area never rely on this: each reads the approvals itself on
// every request.
//
// Its own small module, so that the layout imports one table and the copy,
// never the security gate (src/db/gsec.ts) or the accounts code behind it.
import { and, eq, isNull } from 'drizzle-orm';
import { isConfigured, db } from '@/db';
import { gsecContentApprovals } from '@/db/gsec.schema';
import { UNIT_HOME, unitHash } from './copy';
import { gsecConfig } from './config';

const TTL_MS = 60_000;
const LIMIT_MS = 300;
let cache: { at: number; value: boolean } | null = null;
let inflight: Promise<boolean> | null = null;

async function lookup(): Promise<boolean> {
  const [row] = await db().select({ hash: gsecContentApprovals.contentHash }).from(gsecContentApprovals)
    .where(and(eq(gsecContentApprovals.unit, UNIT_HOME), isNull(gsecContentApprovals.withdrawnAt))).limit(1);
  return Boolean(row) && row.hash === unitHash(UNIT_HOME, gsecConfig());
}

export interface MenuLookupOptions { configured?: boolean; lookup?: () => Promise<boolean>; limitMs?: number; now?: () => number }

export async function securityHomeLive(opts: MenuLookupOptions = {}): Promise<boolean> {
  const now = opts.now ?? Date.now;
  if (!(opts.configured ?? isConfigured())) return false;
  if (cache && now() - cache.at < TTL_MS) return cache.value;
  if (!inflight) {
    const limitMs = opts.limitMs ?? LIMIT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((_, reject) => {
      timer = setTimeout(() => reject(new Error('menu lookup timed out')), limitMs);
      (timer as { unref?: () => void }).unref?.();
    });
    inflight = Promise.race([(opts.lookup ?? lookup)(), timeout])
      .then((value) => value === true, () => false)
      .then((value) => { cache = { at: now(), value }; return value; })
      .finally(() => { if (timer) clearTimeout(timer); inflight = null; });
  }
  return cache && !cache.value ? false : inflight;
}

/** Forget the kept answer (tests, and right after a director approves or withdraws the homepage). */
export function forgetSecurityMenu(): void {
  cache = null;
}
