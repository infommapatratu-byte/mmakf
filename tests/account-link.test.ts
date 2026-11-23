// Linking a sign-in to its holder's member record (src/db/accounts.ts
// linkAccountToMember), and the edition setup's list of who may sanction
// (src/db/edition-setup.ts sanctionCandidates).
//
// The owner, 23 November 2026: their administrator sign-in is a different
// account from the one holding their member record, so their name was not in
// the "Sanctioned by" list.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import { linkAccountToMember } from '../src/db/accounts';
import { sanctionCandidates } from '../src/db/edition-setup';
import type { Principal } from '../src/lib/rbac';

let db: any;
const admin: Principal = { userId: 1, label: 'admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const coach: Principal = { userId: 9, label: 'coach', bindings: [{ role: 'INSTRUCTOR', scopeType: 'national', scopeId: null }] };
const ctx = (p: Principal = admin) => ({ principal: p, reason: 'test' }) as any;
let owner: { id: number; federationId: string };

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  owner = await createPerson(db, ctx(), { fullName: 'Test Owner' } as any);
  // The owner's member sign-in holds the record; their administrator sign-in holds none.
  await db.insert(s.users).values([
    { id: 1, email: 'admin@example.test', status: 'active' },
    { id: 2, email: 'member@example.test', status: 'active', personId: owner.id },
  ] as any);
  await db.insert(s.roleBindings).values({ userId: 1, role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null, status: 'active' } as any);
}, 120_000);

describe('linking a sign-in to a member record', () => {
  it('refuses a record another sign-in holds unless it is moved, with a reason', async () => {
    await expect(linkAccountToMember(db, ctx(), { userId: 1, memberId: owner.federationId })).rejects.toThrow(/linked to the sign-in member@example.test/);
    await expect(linkAccountToMember(db, ctx(), { userId: 1, memberId: owner.federationId, move: true })).rejects.toThrow(/Say why/);
    await expect(linkAccountToMember(db, ctx(coach), { userId: 1, memberId: owner.federationId, move: true, reason: 'x' })).rejects.toThrow();
    await expect(linkAccountToMember(db, ctx(), { userId: 1, memberId: 'MMAKF-MEM-0000-000000' })).rejects.toThrow(/No member record/);
    const r = await linkAccountToMember(db, ctx(), { userId: 1, memberId: owner.federationId.toLowerCase(), move: true, reason: 'The same person: the owner’s administrator sign-in.' });
    expect(r).toMatchObject({ linked: { federationId: owner.federationId }, movedFrom: ['member@example.test'] });
    const users = await db.select().from(s.users);
    expect(users.find((u: any) => u.id === 1).personId).toBe(owner.id);
    expect(users.find((u: any) => u.id === 2).personId).toBeNull();
    const audits = await db.select().from(s.auditEvents).where(eq(s.auditEvents.entityType, 'user'));
    expect(audits.some((a: any) => a.newValue?.linkedMember === owner.federationId)).toBe(true);
  });

  it('then the owner appears in the sanction list, as "Me" and as a national administrator', async () => {
    const asMe = await sanctionCandidates(db, owner.id);
    expect(asMe[0].label).toMatch(/Test Owner/);
    const forOthers = await sanctionCandidates(db, null);
    expect(forOthers.map((c) => c.label)).toEqual([expect.stringMatching(/^Federation admin — Test Owner \(MMAKF-MEM-/)]);
  });

  it('the pages are wired', () => {
    expect(readFileSync('src/pages/api/admin/accounts.ts', 'utf8')).toContain("case 'link-member'");
    expect(readFileSync('src/pages/admin/accounts.astro', 'utf8')).toContain('data-link-member');
    expect(readFileSync('src/pages/admin/nkl.astro', 'utf8')).toContain('Link member record');
  });
});
