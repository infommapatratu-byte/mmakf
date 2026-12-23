/**
 * POST /api/auth/reset-password — WITHDRAWN on 23 December 2026 (master
 * corrective brief, issue 12: "Do not allow date of birth alone to reset an
 * account"). It reset a password with an email and a date of birth, or with an
 * institution's registration code; both can be learnt by others. It now
 * answers 410 with the way that works, so an old page or bookmark says what to
 * do instead of failing silently. The ways back in: /api/auth/recover.
 */
import type { APIRoute } from 'astro';

export const prerender = false;

export const POST: APIRoute = async () => new Response(JSON.stringify({
  error: 'Resetting a password with a date of birth has been withdrawn, because it was not safe enough. Use "Email me a link" at /account/recover, or ask the office.',
}), { status: 410, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
