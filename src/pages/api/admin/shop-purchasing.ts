// /api/admin/shop-purchasing — suppliers, purchase orders, goods received.
// Every write goes through src/db/shop-purchasing.ts and its shop:write check.
import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { ForbiddenError } from '@/lib/rbac';
import type { AuditContext } from '@/db/federation';
import {
  addSupplier, createPurchaseOrder, receivePurchaseOrder, cancelPurchaseOrder, isPurchasingError,
} from '@/db/shop-purchasing';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : null);
/** Rupees typed by a person ("1,250.50") to whole paise, or null for blank. */
function paise(v: unknown): number | null | 'bad' {
  const t = String(v ?? '').replace(/[,\s₹]/g, '');
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return 'bad';
  return Math.round(Number(t) * 100);
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'admin-shop-purchasing', 120, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in first.' }, 401);
  if (identity.shared) return json({ error: 'Purchasing is done by a named person. Sign in with your own account.' }, 403);
  if (!isConfigured()) return json({ error: 'The shop is not available on this deployment.' }, 503);

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 65536) return json({ error: 'Request too large' }, 413);
    body = JSON.parse(raw || '{}');
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid request' }, 400);
  const ctx: AuditContext = { principal: identity.principal, ip: clientIp(request), reason: str(body.reason, 500) };

  try {
    switch (String(body.action ?? '')) {
      case 'add-supplier': {
        const row = await addSupplier(db(), ctx, {
          name: str(body.name, 160) ?? '', contactName: str(body.contactName, 160), phone: str(body.phone, 20),
          email: str(body.email, 200), gstin: str(body.gstin, 20), notes: str(body.notes, 1000),
        });
        return json({ ok: true, supplier: { id: row.id, name: row.name } }, 200);
      }
      case 'create-order': {
        const lines = [];
        for (const l of Array.isArray(body.lines) ? body.lines.slice(0, 60) : []) {
          if (!l || (!l.variantId && !l.qty)) continue;
          const cost = paise(l.unitCost);
          if (cost === 'bad') return json({ error: 'A unit cost is an amount in rupees, like 450 or 450.50.' }, 400);
          lines.push({ variantId: Number(l.variantId), qty: Number(l.qty), unitCostPaise: cost });
        }
        const r = await createPurchaseOrder(db(), ctx, {
          supplierId: Number(body.supplierId), lines, expectedOn: str(body.expectedOn, 10), notes: str(body.notes, 1000),
        });
        return json({ ok: true, ref: r.order.ref }, 200);
      }
      case 'receive': {
        const all = body.all === true;
        const quantities: Record<string, number> = {};
        if (!all && body.quantities && typeof body.quantities === 'object') {
          for (const [k, v] of Object.entries(body.quantities)) quantities[String(k)] = v === '' || v == null ? 0 : Number(v);
        }
        const r = await receivePurchaseOrder(db(), ctx, { orderId: Number(body.orderId), quantities: all ? 'all' : quantities });
        return json({ ok: true, ref: r.ref, status: r.status, units: r.received.reduce((n: number, x: { qty: number }) => n + x.qty, 0) }, 200);
      }
      case 'cancel': {
        await cancelPurchaseOrder(db(), ctx, { orderId: Number(body.orderId), reason: str(body.reason, 500) ?? '' });
        return json({ ok: true }, 200);
      }
      default:
        return json({ error: 'Unknown action', actions: ['add-supplier', 'create-order', 'receive', 'cancel'] }, 404);
    }
  } catch (err: any) {
    if (err instanceof ForbiddenError) return json({ error: 'Your account does not have permission to buy stock for the shop.', code: 'forbidden' }, 403);
    if (isPurchasingError(err)) return json({ error: err.message, code: err.code }, 409);
    console.error('[api/admin/shop-purchasing] unhandled', err);
    return json({ error: 'Purchasing did not answer.', code: 'internal' }, 500);
  }
};
