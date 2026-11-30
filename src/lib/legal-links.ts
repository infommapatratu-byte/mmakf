// The footer's policy links, for the pages that are in force.
//
// /privacy-policy and /terms answer 404 until the federation publishes their
// documents (src/db/public-documents.ts), and the footer linked to them on every
// page, so every visitor who pressed them landed on "Page not found" (owner, 30
// November 2026: "see everywhere these errors are happening"). A link now
// appears once its document is in force. /data-deletion works from the start.
//
// COST. Read at most once every ten minutes per server instance, never per
// page view: the answer changes only when the office publishes a policy.
import { LEGAL_PAGES } from '@/db/public-documents';

const TTL_MS = 10 * 60 * 1000;
let cache: { at: number; codes: Set<string> } | null = null;

/** The legal pages to link to: always /data-deletion, and the others once their document is in force. */
export async function liveLegalPages(): Promise<Array<{ path: string; label: string }>> {
  if (!cache || Date.now() - cache.at > TTL_MS) {
    let codes = new Set<string>();
    try {
      const { isConfigured, db } = await import('@/db');
      if (isConfigured()) {
        const { publishedDocuments } = await import('@/db/public-documents');
        codes = new Set((await publishedDocuments(db())).map((d: any) => d.code));
      }
    } catch { codes = new Set(); }
    cache = { at: Date.now(), codes };
  }
  const codes = cache.codes;
  return LEGAL_PAGES.filter((p) => p.path === '/data-deletion' || codes.has(p.code)).map((p) => ({ path: p.path, label: p.path === '/data-deletion' ? 'Data deletion' : p.label }));
}
