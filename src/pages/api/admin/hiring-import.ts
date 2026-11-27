// /api/admin/hiring-import — spreadsheet imports of vacancies, in small steps.
//
//   POST { action: 'start',  filename, totalRows, header }    → { id, ref, unknownColumns }
//   POST { action: 'stage',  id, header, rows: [{ n, c }] }   → { staged, valid, invalid }  (at most 300 rows)
//   POST { action: 'finish', id }                              → the checked import
//   POST { action: 'batch',  id, submit }                      → { created, remaining, done } (at most 200 rows)
//   POST { action: 'cancel', id }
//   GET  ?file=template | instructors | rejected&id=…          → a CSV to download
//
// The browser reads the file and drives these steps one at a time, so no
// request carries more than a few hundred rows and none runs long — however
// large the spreadsheet (owner, 27 November 2026: "do not cause anything which
// suddenly spikes the compute"). Every row is validated again here; nothing
// the browser concluded is trusted. An import never publishes anything: rows
// become drafts, or vacancies submitted for approval.

import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { ForbiddenError, assertCanAnywhere } from '@/lib/rbac';
import type { AuditContext } from '@/db/federation';
import {
  startImport, stageRows, finishImport, importBatch, cancelImport,
  templateCsv, karateInstructorSheetCsv, rejectedRowsCsv, isRecruitmentError,
} from '@/db/recruitment';

export const prerender = false;

const MAX_BODY = 3_500_000;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function csv(name: string, text: string) {
  // The byte-order mark makes Excel read the file as UTF-8.
  return new Response(`﻿${text}`, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

async function who(request: Request) {
  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return { error: json({ error: 'Your session has ended. Sign in again.' }, 401) };
  if (identity.shared) return { error: json({ error: 'Vacancies are imported by a named person. Sign in with your own account.' }, 403) };
  if (!isConfigured()) return { error: json({ error: 'The federation database is not configured on this deployment.' }, 503) };
  return { identity };
}

export const GET: APIRoute = async ({ request, url }) => {
  const rl = await rateLimit(request, 'hiring-import-file', 60, 600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const { identity, error } = await who(request);
  if (error) return error;
  try {
    assertCanAnywhere(identity!.principal, 'hiring:read');
    const file = url.searchParams.get('file');
    if (file === 'template') return csv('mmakf-vacancies-template.csv', templateCsv());
    if (file === 'instructors') return csv('mmakf-karate-instructors-by-state.csv', karateInstructorSheetCsv());
    if (file === 'rejected') {
      const id = Number(url.searchParams.get('id'));
      if (!Number.isInteger(id) || id < 1) return json({ error: 'Which import?' }, 400);
      return csv(`mmakf-import-${id}-refused-rows.csv`, await rejectedRowsCsv(db(), identity!.principal, id));
    }
    return json({ error: 'Unknown file', files: ['template', 'instructors', 'rejected'] }, 404);
  } catch (err: any) {
    if (err instanceof ForbiddenError) return json({ error: 'This account cannot read recruitment records.' }, 403);
    console.error('[api/admin/hiring-import] GET failed', err);
    return json({ error: 'The register did not answer.' }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  // A 20,000-row file is about 70 chunks to check and 100 batches to import.
  const rl = await rateLimit(request, 'hiring-import', 600, 600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const { identity, error } = await who(request);
  if (error) return error;

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: 'That part of the file is too large to send at once.' }, 413);
    body = JSON.parse(raw || '{}');
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }

  const ctx: AuditContext = { principal: identity!.principal, ip: clientIp(request), reason: null, authority: 'user' };
  const id = Number(body?.id);
  const needId = () => {
    if (!Number.isInteger(id) || id < 1) throw Object.assign(new Error('Which import?'), { status: 400 });
    return id;
  };
  try {
    switch (body?.action) {
      case 'start':
        return json({ ok: true, ...(await startImport(db(), ctx, { filename: String(body.filename ?? ''), totalRows: Number(body.totalRows), header: Array.isArray(body.header) ? body.header : [] })) }, 200);
      case 'stage':
        return json({ ok: true, ...(await stageRows(db(), ctx, needId(), { header: Array.isArray(body.header) ? body.header : [], rows: Array.isArray(body.rows) ? body.rows : [] })) }, 200);
      case 'finish': {
        const imp = await finishImport(db(), ctx, needId());
        return json({ ok: true, ref: imp.ref, validRows: imp.validRows, invalidRows: imp.invalidRows }, 200);
      }
      case 'batch':
        return json({ ok: true, ...(await importBatch(db(), ctx, needId(), { submit: body.submit === true })) }, 200);
      case 'cancel':
        await cancelImport(db(), ctx, needId());
        return json({ ok: true }, 200);
      default:
        return json({ error: 'Unknown action', actions: ['start', 'stage', 'finish', 'batch', 'cancel'] }, 404);
    }
  } catch (err: any) {
    if (err?.status === 400) return json({ error: err.message }, 400);
    if (err instanceof ForbiddenError) return json({ error: 'This account cannot import vacancies: it needs hiring:write.' }, 403);
    if (isRecruitmentError(err)) return json({ error: err.message, code: err.code }, 400);
    console.error('[api/admin/hiring-import] POST failed', err);
    return json({ error: 'The register did not answer. Nothing in this step was saved; try again.' }, 500);
  }
};
