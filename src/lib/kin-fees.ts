// Karate India Network's affiliation fees. The owner, 3 December 2026: "i
// approve all fees of affiliation". Each KIN category shows the approved
// annual fee of the matching code in the fee register (src/db/public-fees.ts),
// read live, so a change made in the register reaches karate.net.in too.
//
// No figure is invented here. A category whose code has no approved figure
// (academy and institution until the office enters one), or that has no code
// at all (individual and athlete: only a range is on record, never a fee),
// says that its fee is being set.
import { findFee, type PublicFeeList } from '@/db/public-fees';

export const KIN_AFFILIATION_FEE_CODES: Record<string, string | null> = {
  individual: null,
  athlete: null,
  instructor: 'membership.instructor.annual',
  coach: 'membership.coach-affiliation.annual',
  academy: 'affiliation.academy.annual',
  club: 'affiliation.club-dojo.annual',
  dojo: 'affiliation.club-dojo.annual',
  district: 'affiliation.district-association.annual',
  state: 'affiliation.state-association.annual',
  school: 'affiliation.school.annual',
  college: 'affiliation.college-university.annual',
  university: 'affiliation.college-university.annual',
  institutional: 'affiliation.institutional.annual',
  corporate: 'affiliation.corporate.annual',
};

/** The approved annual fee for a KIN affiliation category, or null while it is being set. */
export function kinAffiliationFee(list: PublicFeeList | null, key: string): number | null {
  const code = KIN_AFFILIATION_FEE_CODES[key];
  if (!code || !list) return null;
  const f = findFee(list, code);
  return f && f.amountPaise != null && (f.state === 'payable' || f.state === 'scheduled') ? f.amountPaise : null;
}
