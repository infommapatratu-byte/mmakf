/**
 * POST /api/auth/recovery-questions — WITHDRAWN on 23 December 2026 (master
 * corrective brief, issue 12). Recovery questions are no longer a way back into
 * an account: their answers can often be found out by others. Answers already
 * given stay hashed and unused in security_answers until the office decides to
 * delete them. The ways back in: /api/auth/recover.
 */
import type { APIRoute } from 'astro';

export const prerender = false;

export const POST: APIRoute = async () => new Response(JSON.stringify({
  error: 'Recovery questions have been withdrawn. If you forget your password, use "Email me a link" at /account/recover.',
}), { status: 410, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
