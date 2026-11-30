// Who would pay, if this visitor enrolled now: the same answer /fees works out,
// for any page that takes a payment in place (src/components/EnrolDialog.astro).
//
// Owner, 30 November 2026: "when clicking on enroll it shows [it] as another
// page". A course page now opens the review and the payment window itself, so
// it needs to know what /fees knows: whether the visitor is signed in, whether
// the account has a member record, the payer's details for the receipt, the
// one-time admission still owed, the children the account may pay for, and
// whether online payment is switched on. Anonymous visitors cost nothing here:
// no session cookie, no database read.
import { eq } from 'drizzle-orm';
import { isConfigured, db } from '@/db';
import * as s from '@/db/schema';
import { viewerFor } from '@/lib/viewer';
import { admissionDueFor } from '@/db/public-fees';
import { activeProvider } from '@/lib/payments';
import { childrenFor } from '@/db/family';

export interface PayerContext {
  signedIn: boolean;
  /** Signed in AND the account has a member record (the thing payments hang on). */
  hasRecord: boolean;
  payer: { name: string; email: string; phone: string } | null;
  personId: number | null;
  /** The one-time admission the account's own record still owes, in paise (0 when none). */
  admissionDue: number;
  onlinePayment: boolean;
  /** The account itself, and each child it may pay for, each with its own admission still owed. */
  students: Array<{ id: number; name: string; admission: number }>;
}

export async function payerContext(astro: { request: Request; locals: any }): Promise<PayerContext> {
  let onlinePayment = false;
  try { onlinePayment = isConfigured() && !!activeProvider(); } catch { onlinePayment = false; }
  const out: PayerContext = { signedIn: false, hasRecord: false, payer: null, personId: null, admissionDue: 0, onlinePayment, students: [] };
  const viewer = await viewerFor(astro).catch(() => null);
  const userId = viewer?.identity?.userId ?? null;
  if (userId == null || !isConfigured()) return out;
  out.signedIn = true;
  try {
    const [u] = await db().select({ personId: s.users.personId, email: s.users.email }).from(s.users).where(eq(s.users.id, userId)).limit(1);
    const personId = u?.personId ?? null;
    if (personId == null) return out;
    const [p] = await db().select({ fullName: s.persons.fullName, phone: s.persons.phone }).from(s.persons).where(eq(s.persons.id, personId)).limit(1);
    out.hasRecord = true;
    out.personId = personId;
    out.payer = { name: p?.fullName ?? '', email: u?.email ?? '', phone: p?.phone ?? '' };
    out.admissionDue = await admissionDueFor(db(), personId);
    out.students = [{ id: personId, name: out.payer.name, admission: out.admissionDue }];
    try {
      for (const c of await childrenFor(db(), userId)) {
        if (c.mayPay) out.students.push({ id: c.personId, name: c.fullName, admission: await admissionDueFor(db(), c.personId) });
      }
    } catch { /* paying for oneself still works */ }
  } catch {
    out.hasRecord = false;
    out.payer = null;
  }
  return out;
}
