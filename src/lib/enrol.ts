// The data a "Enrol" or "Pay" link carries so the page's own review
// (src/components/EnrolDialog.astro) can open in place. Only links to a fee
// paid from the fee list get them: a published course is still paid on its own
// course page, and a fee that cannot be paid today stays a plain link.
import type { PublicFee } from '@/db/public-fees';
import { isExtraClassFee, planOfExtra } from '@/lib/extra-classes';

export function enrolAttrs(f: PublicFee | null | undefined): Record<string, string> {
  if (!f || f.action.kind !== 'pay' || f.state !== 'payable' || f.amountPaise == null) return {};
  const extra = isExtraClassFee(f.code);
  return {
    'data-enrol': '',
    'data-code': f.code,
    'data-label': f.label,
    'data-paise': String(f.amountPaise),
    'data-monthly': f.perMonth ? '1' : '',
    'data-per-class': extra ? planOfExtra(f.code)?.unit ?? 'class' : '',
    // The one-time admission rides on a first training or course payment, never on an extra class.
    'data-admits': !extra && !f.code.startsWith('admission.') && (f.kind === 'training' || f.kind === 'course') ? '1' : '',
    'data-prepay': f.action.prepay ? '1' : '',
    ...(f.note ? { 'data-about': f.note } : {}),
  };
}
