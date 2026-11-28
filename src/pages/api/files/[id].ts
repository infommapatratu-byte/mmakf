// GET /api/files/<id> — a private file (src/db/private-files.ts), only to the
// owner of the record it belongs to, the desk that handles it, or — for a
// guest support conversation — whoever holds that conversation's secret link
// (?t=). Anyone else gets the same 404 as a file that does not exist.
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { identify } from '@/lib/session';
import { readFile } from '@/db/private-files';
import { guestTicketId } from '@/db/support-conversations';
import { downloadHeaders } from '@/lib/uploads';

export const prerender = false;

export const GET: APIRoute = async ({ params, request, url }) => {
  const id = Number(params.id);
  if (!isConfigured() || !Number.isInteger(id) || id < 1) return new Response('Not found', { status: 404 });
  const identity = await identify(request.headers.get('cookie')).catch(() => null);
  const principal = identity && !identity.shared ? identity.principal : null;
  const token = url.searchParams.get('t');
  const guest = token ? await guestTicketId(db(), token) : null;
  const f = await readFile(db(), principal, id, guest);
  if (!f) return new Response('Not found', { status: 404 });
  const headers = downloadHeaders({ contentType: f.contentType, displayFilename: f.filename, classification: 'confidential' });
  // Images and PDFs open in the browser; the sandboxed CSP above still applies.
  headers['Content-Disposition'] = headers['Content-Disposition'].replace(/^attachment/, 'inline');
  return new Response(f.bytes, { status: 200, headers });
};
