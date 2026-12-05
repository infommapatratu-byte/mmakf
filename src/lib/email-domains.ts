// Email addresses that can never receive mail: domains reserved for
// documentation and testing (RFC 2606, RFC 6761) and local-only names. An
// order or application giving one is a test or a probe, never a buyer.
//
// Owner, 5 December 2026, after a self-described security researcher's
// "test checkout probe" left unpaid order MMAKF-ORD-2026-000015 for
// probe@example.com: "make sure there should be no such issues".
const RESERVED_DOMAINS = new Set(['example.com', 'example.net', 'example.org']);
const RESERVED_TLDS = new Set(['example', 'test', 'invalid', 'localhost', 'local']);

/** True when the address is at a reserved or local-only domain, so no receipt could ever reach it. */
export function isUndeliverableEmail(email: unknown): boolean {
  const s = String(email ?? '').trim().toLowerCase();
  const at = s.lastIndexOf('@');
  if (at < 1 || at === s.length - 1) return false;
  const labels = s.slice(at + 1).replace(/\.$/, '').split('.').filter(Boolean);
  if (!labels.length) return false;
  if (RESERVED_TLDS.has(labels[labels.length - 1])) return true;
  return labels.length >= 2 && RESERVED_DOMAINS.has(labels.slice(-2).join('.'));
}

export const UNDELIVERABLE_EMAIL_MESSAGE =
  'Use an email address that can receive mail: the receipt and every message about this order are sent there.';
