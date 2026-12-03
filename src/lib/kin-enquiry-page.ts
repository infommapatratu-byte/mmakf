// The POST side of every Karate India Network form: read the submission,
// record it (src/db/kin-enquiries.ts), and answer 303 to the same page with
// the reference, so a refresh never sends it twice. Forms post to their own
// page, so they work without JavaScript.
import type { AstroGlobal } from 'astro';
import { isConfigured, db } from '@/db';
import { submitKinEnquiry, KinEnquiryError, KIN_DETAIL_FIELDS, type KinEnquiryKind } from '@/db/kin-enquiries';
import { readSubmission } from '@/lib/form-intake';
import { rateLimit } from '@/lib/ratelimit';

export interface KinFormState {
  values: Record<string, string | string[]>;
  error: string | null;
  field: string | null;
  /** The reference of an enquiry just sent. */
  sent: string | null;
}

const BASE = ['topic', 'organisation', 'contactName', 'designation', 'email', 'phone', 'city', 'state', 'message', 'consent'] as const;

export async function kinEnquiryPost(Astro: AstroGlobal, kind: KinEnquiryKind, opts: { path: string; topic?: string; orgRequired?: boolean }): Promise<Response | KinFormState> {
  const sentRaw = Astro.url.searchParams.get('sent') ?? '';
  const state: KinFormState = { values: {}, error: null, field: null, sent: /^KIN-ENQ-\d{4}-\d{6}$/.test(sentRaw) ? sentRaw : null };
  if (Astro.request.method !== 'POST') return state;
  Astro.response.headers.set('Cache-Control', 'no-store');
  const form = await readSubmission(Astro.request);
  for (const k of BASE) state.values[k] = String(form.get(k) ?? '');
  const details: Record<string, unknown> = {};
  for (const f of KIN_DETAIL_FIELDS[kind]) {
    if (f.kind === 'multi') { const all = form.getAll(f.name).map(String); details[f.name] = all; state.values[f.name] = all; }
    else { const v = String(form.get(f.name) ?? ''); details[f.name] = v; state.values[f.name] = v; }
  }
  if (!isConfigured()) {
    Astro.response.status = 503;
    state.error = 'Enquiries cannot be received just now. Please write to connect@karate.net.in.';
    return state;
  }
  const rl = await rateLimit(Astro.request, 'kin-enquiry', 10, 3600);
  if (!rl.ok) {
    Astro.response.status = 429;
    state.error = 'Too many enquiries from this connection in an hour. Please try again later, or write to connect@karate.net.in.';
    return state;
  }
  try {
    const r = await submitKinEnquiry(db(), {
      kind, topic: opts.topic ?? state.values.topic, organisation: state.values.organisation, contactName: state.values.contactName,
      designation: state.values.designation, email: state.values.email, phone: state.values.phone, city: state.values.city,
      state: state.values.state, message: state.values.message, consent: state.values.consent, sourcePath: opts.path, details,
      organisationRequired: opts.orgRequired === true,
    });
    return Astro.redirect(`${opts.path}?sent=${encodeURIComponent(r.ref)}#enquiry`, 303);
  } catch (err: any) {
    Astro.response.status = 400;
    if (err instanceof KinEnquiryError) { state.error = err.message; state.field = err.field ?? null; }
    else { console.error('[kin/enquiry] failed', err); state.error = 'Your enquiry could not be recorded just now. Nothing was saved; please try again, or write to connect@karate.net.in.'; }
    return state;
  }
}
