// /api/my/photo — add or remove a profile photo, with consent.
//   { action: 'set', personId, image: data URL, consent: true }
//   { action: 'remove', personId }
// The rules (who may consent for whom) live in src/db/profile-photos.ts.
import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { setProfilePhoto, removeProfilePhoto, isPhotoError, type PhotoStore } from '@/db/profile-photos';
import { putUpload, deleteUpload, blobConfigured } from '@/lib/blob-store';
import { isIdentityError } from '@/db/identity';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

const store: PhotoStore = {
  put: async (bytes, contentType, pathname) => putUpload({ bytes, contentType, pathname, purpose: 'profile_photograph' }),
  del: (url) => deleteUpload(url),
};

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'profile-photo', 20, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in first.' }, 401);
  if (identity.shared) return json({ error: 'Sign in with your own account.' }, 403);
  if (!isConfigured()) return json({ error: 'Profiles are not available on this deployment.' }, 503);
  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 4_000_000) return json({ error: 'That photo is too large; choose a smaller one.' }, 413);
    body = JSON.parse(raw || '{}');
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  const ctx = { principal: identity.principal, ip: clientIp(request), reason: null };
  try {
    if (body?.action === 'remove') {
      const r = await removeProfilePhoto(db(), ctx as any, { subjectPersonId: Number(body.personId), reason: body.reason ?? null }, store);
      return json({ ok: true, ...r, message: 'The photo is removed and your consent withdrawn.' }, 200);
    }
    if (!blobConfigured()) return json({ error: 'Photo storage is not connected on this deployment, so the photo cannot be kept.' }, 503);
    const r = await setProfilePhoto(db(), ctx as any, { subjectPersonId: Number(body?.personId), image: body?.image, consent: body?.consent === true }, store);
    return json({ ok: true, ...r, message: 'The photo is on the profile, with your consent recorded.' }, 200);
  } catch (err: any) {
    if (isPhotoError(err)) return json({ error: err.message, code: err.code }, 400);
    if (isIdentityError?.(err)) return json({ error: err.message, code: err.code }, 400);
    console.error('[api/my/photo]', String(err?.message ?? err).slice(0, 200));
    return json({ error: 'The photo could not be saved. Please try again.' }, 500);
  }
};
