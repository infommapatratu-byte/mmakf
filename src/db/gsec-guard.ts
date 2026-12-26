// Whether an account is in KIN Global Security's directory (D-002, D-014).
//
// Asked by the shared administration before it resets an account's password
// or two-step sign-in. Resetting someone's credentials is acting as them, and
// a security member's account opens the security administration, which no
// MMAKF or KIN role may do: so a member's credentials are reset only by the
// owner's break-glass scripts (scripts/reset-password.ts, scripts/mfa-reset.ts),
// which hold the database themselves and write the reset to the security
// audit. Ending a member's sessions or disabling the account stays open to the
// shared administration: both contain, neither hands over.
//
// Its own file, reading one table, so that src/db/accounts.ts and
// src/db/mfa-accounts.ts can ask without importing the security gate.
import { and, eq, ne } from 'drizzle-orm';
import type { DB } from '@/db';
import { gsecStaff } from './gsec.schema';

export const GSEC_MEMBER_RESET_REFUSAL = 'This account is in KIN Global Security: its password and two-step sign-in are reset only by the owner’s scripts, never from the administration.';

/** The account's place in the security directory (its staff id), or null when it is not in it or was offboarded. */
export async function gsecMemberStaffId(db: DB, userId: number): Promise<number | null> {
  const [row] = await db.select({ id: gsecStaff.id }).from(gsecStaff).where(and(eq(gsecStaff.userId, userId), ne(gsecStaff.status, 'offboarded'))).limit(1);
  return row ? Number(row.id) : null;
}

export async function isGsecMember(db: DB, userId: number): Promise<boolean> {
  return (await gsecMemberStaffId(db, userId)) != null;
}
