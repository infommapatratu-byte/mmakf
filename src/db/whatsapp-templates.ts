// WhatsApp message templates — MMAKF's standard set, and Meta's decision on each.
//
// A business may start a conversation (an announcement, a reminder, an
// automated notice) ONLY with a template Meta has approved. So the library is
// the gate for everything business-initiated: a template that is not APPROVED
// is never sent, and the outbox records why.
//
// THE STANDARD SET is written to pass review: fixed wording around the
// variables, the federation named, an opt-out line on the one marketing
// template, English and Hindi. "Load the standard templates" puts them in the
// library; "Submit" sends each to Meta; "Sync" reads Meta's decisions back.

import { and, asc, eq } from 'drizzle-orm';
import { whatsappTemplates } from '@/db/whatsapp.schema';
import { listMetaTemplates, submitMetaTemplate, placeholderCount, type WhatsAppConfig } from '@/lib/whatsapp';

type DB = any;

export interface TemplateVariable { label: string; example: string }
export interface StandardTemplate {
  name: string;
  language: 'en' | 'hi';
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  purpose: string;
  body: string;
  variables: TemplateVariable[];
}

const NAME = { label: 'Recipient name (filled automatically)', example: 'Asha' };

export const STANDARD_TEMPLATES: StandardTemplate[] = [
  {
    name: 'mmakf_update', language: 'en', category: 'UTILITY',
    purpose: 'Automated notices: certificate issued, grading result, entry confirmed, class moved…',
    body: 'Namaste {{1}}, this is an update from MMAKF about your record: {{2}}. Details: {{3}}',
    variables: [NAME, { label: 'What happened', example: 'Your certificate has been issued' }, { label: 'Link', example: 'https://www.mmakf.in/my' }],
  },
  {
    name: 'mmakf_update', language: 'hi', category: 'UTILITY',
    purpose: 'स्वचालित सूचनाएँ (हिन्दी)',
    body: 'नमस्ते {{1}}, आपके MMAKF रिकॉर्ड के बारे में सूचना: {{2}}. विवरण: {{3}}',
    variables: [NAME, { label: 'क्या हुआ', example: 'आपका प्रमाणपत्र जारी हो गया है' }, { label: 'लिंक', example: 'https://www.mmakf.in/my' }],
  },
  {
    name: 'mmakf_fee_reminder', language: 'en', category: 'UTILITY',
    purpose: 'Fee due on an order the member has already started.',
    body: 'Namaste {{1}}, a payment of {{2}} for {{3}} is due on your MMAKF account (order {{4}}). You can pay securely at {{5}}. For help write to admin@mmakf.in.',
    variables: [NAME, { label: 'Amount', example: '₹1,500.00' }, { label: 'For', example: 'Course 01 – Taste the Discipline' }, { label: 'Order number', example: 'MMAKF-ORD-2026-000123' }, { label: 'Payment link', example: 'https://www.mmakf.in/my/orders' }],
  },
  {
    name: 'mmakf_fee_reminder', language: 'hi', category: 'UTILITY',
    purpose: 'शुल्क अनुस्मारक (हिन्दी)',
    body: 'नमस्ते {{1}}, आपके MMAKF खाते पर {{3}} के लिए {{2}} का भुगतान बाकी है (ऑर्डर {{4}}). सुरक्षित भुगतान यहाँ करें: {{5}}. सहायता के लिए admin@mmakf.in पर लिखें।',
    variables: [NAME, { label: 'राशि', example: '₹1,500.00' }, { label: 'किसके लिए', example: 'कोर्स 01' }, { label: 'ऑर्डर नंबर', example: 'MMAKF-ORD-2026-000123' }, { label: 'भुगतान लिंक', example: 'https://www.mmakf.in/my/orders' }],
  },
  {
    // The monthly fee falling due (automation 'fee_due_soon', src/db/fees-due.ts).
    // The automation named this template, but the standard set did not carry
    // it, so the reminder could never have been sent.
    name: 'mmakf_fee_due', language: 'en', category: 'UTILITY',
    purpose: 'A monthly fee falls due in the next three days.',
    body: 'Namaste {{1}}, your MMAKF monthly fee of {{2}} for {{3}} is due on {{4}}. You can pay securely at {{5}}. For help write to admin@mmakf.in.',
    variables: [NAME, { label: 'Amount', example: '₹1,500' }, { label: 'For', example: 'Standard Online Batch' }, { label: 'Due date', example: '1 December 2026' }, { label: 'Payment link', example: 'https://www.mmakf.in/my' }],
  },
  {
    name: 'mmakf_fee_due', language: 'hi', category: 'UTILITY',
    purpose: 'मासिक शुल्क देय (हिन्दी)',
    body: 'नमस्ते {{1}}, {{3}} के लिए आपका MMAKF मासिक शुल्क {{2}} {{4}} को देय है। सुरक्षित भुगतान यहाँ करें: {{5}}. सहायता के लिए admin@mmakf.in पर लिखें।',
    variables: [NAME, { label: 'राशि', example: '₹1,500' }, { label: 'किसके लिए', example: 'ऑनलाइन बैच' }, { label: 'देय तिथि', example: '1 दिसंबर 2026' }, { label: 'भुगतान लिंक', example: 'https://www.mmakf.in/my' }],
  },
  {
    name: 'mmakf_payment_received', language: 'en', category: 'UTILITY',
    purpose: 'Payment confirmed by the verified Razorpay webhook.',
    body: 'Namaste {{1}}, MMAKF has received your payment of {{2}} for {{3}} (order {{4}}). Your receipt has been emailed to you. Thank you.',
    variables: [NAME, { label: 'Amount', example: '₹1,500.00' }, { label: 'For', example: 'Course 01 – Taste the Discipline' }, { label: 'Order number', example: 'MMAKF-ORD-2026-000123' }],
  },
  {
    name: 'mmakf_payment_received', language: 'hi', category: 'UTILITY',
    purpose: 'भुगतान प्राप्त (हिन्दी)',
    body: 'नमस्ते {{1}}, MMAKF को {{3}} के लिए आपका {{2}} का भुगतान मिल गया है (ऑर्डर {{4}}). रसीद आपके ईमेल पर भेज दी गई है। धन्यवाद।',
    variables: [NAME, { label: 'राशि', example: '₹1,500.00' }, { label: 'किसके लिए', example: 'कोर्स 01' }, { label: 'ऑर्डर नंबर', example: 'MMAKF-ORD-2026-000123' }],
  },
  {
    name: 'mmakf_receipt', language: 'en', category: 'UTILITY',
    purpose: 'The official receipt of a verified payment: the same receipt number and link as the email.',
    body: 'Namaste {{1}}, MMAKF has received your payment of {{2}} for {{3}}. Receipt number {{4}}. View, print or save it as a PDF: {{5}}',
    variables: [NAME, { label: 'Amount', example: '₹1,500.00' }, { label: 'For', example: 'Course 01 – Taste the Discipline' }, { label: 'Receipt number', example: 'MMAKF/2026/00042' }, { label: 'Receipt link', example: 'https://www.mmakf.in/receipt/MMAKF%2F2026%2F00042?t=…' }],
  },
  {
    name: 'mmakf_receipt', language: 'hi', category: 'UTILITY',
    purpose: 'भुगतान की आधिकारिक रसीद (हिन्दी)',
    body: 'नमस्ते {{1}}, MMAKF को {{3}} के लिए आपका {{2}} का भुगतान मिल गया है। रसीद संख्या {{4}}। रसीद देखें, प्रिंट करें या PDF सहेजें: {{5}}',
    variables: [NAME, { label: 'राशि', example: '₹1,500.00' }, { label: 'किसके लिए', example: 'कोर्स 01' }, { label: 'रसीद संख्या', example: 'MMAKF/2026/00042' }, { label: 'रसीद लिंक', example: 'https://www.mmakf.in/receipt/…' }],
  },
  {
    // A password-reset code (src/db/account-recovery.ts). AUTHENTICATION
    // templates carry Meta's own wording; this body is what Meta shows, for
    // the preview. Submitted with a copy-code button and a 15-minute expiry.
    name: 'mmakf_login_code', language: 'en', category: 'AUTHENTICATION',
    purpose: 'A one-time code to reset a password, sent only when the person asks for it on the recovery page.',
    body: '{{1}} is your verification code. For your security, do not share this code.',
    variables: [{ label: 'Code', example: '482913' }],
  },
  {
    name: 'mmakf_announcement', language: 'en', category: 'MARKETING',
    purpose: 'Federation, state, district and club announcements (campaigns).',
    body: 'Namaste {{1}}, a notice from the Modern Martial Arts Karate-Do Federation of India: {{2}}. Read the full notice at {{3}}. Reply STOP to stop these messages.',
    variables: [NAME, { label: 'Notice', example: 'State championship entries open on 1 December' }, { label: 'Link', example: 'https://www.mmakf.in/events' }],
  },
  {
    name: 'mmakf_announcement', language: 'hi', category: 'MARKETING',
    purpose: 'घोषणाएँ (हिन्दी)',
    body: 'नमस्ते {{1}}, मॉडर्न मार्शल आर्ट्स कराटे-डो फेडरेशन ऑफ इंडिया की सूचना: {{2}}. पूरी सूचना यहाँ पढ़ें: {{3}}. ये संदेश बंद करने के लिए STOP लिखें।',
    variables: [NAME, { label: 'सूचना', example: '1 दिसंबर से राज्य चैंपियनशिप की प्रविष्टियाँ खुलेंगी' }, { label: 'लिंक', example: 'https://www.mmakf.in/events' }],
  },
  {
    name: 'mmakf_event_update', language: 'en', category: 'UTILITY',
    purpose: 'Tournament and grading participants: schedule, venue or draw changes.',
    body: 'Namaste {{1}}, an update about {{2}}: {{3}}. Details: {{4}}',
    variables: [NAME, { label: 'Event', example: 'Jharkhand State Championship 2026' }, { label: 'Update', example: 'the venue has moved to Ranchi indoor stadium' }, { label: 'Link', example: 'https://www.mmakf.in/events' }],
  },
];

export interface TemplateRow {
  id: number;
  name: string;
  language: string;
  category: string;
  body: string;
  variables: TemplateVariable[];
  status: string;
  metaId: string | null;
  rejectedReason: string | null;
  syncedAt: Date | null;
}

export async function listTemplates(db: DB): Promise<TemplateRow[]> {
  return db.select().from(whatsappTemplates).orderBy(asc(whatsappTemplates.name), asc(whatsappTemplates.language));
}

export async function templateFor(db: DB, name: string, language: string): Promise<TemplateRow | null> {
  return (await db.select().from(whatsappTemplates)
    .where(and(eq(whatsappTemplates.name, name), eq(whatsappTemplates.language, language))).limit(1))[0] ?? null;
}

/** Put the standard set in the library. Existing rows (and Meta's decisions on them) are left alone. */
export async function loadStandardTemplates(db: DB): Promise<{ added: number }> {
  let added = 0;
  for (const t of STANDARD_TEMPLATES) {
    if (placeholderCount(t.body) !== t.variables.length) throw new Error(`Template ${t.name}/${t.language} has a variable count mismatch.`);
    const rows = await db.insert(whatsappTemplates).values({
      name: t.name, language: t.language, category: t.category, body: t.body, variables: t.variables, status: 'LOCAL',
    }).onConflictDoNothing().returning({ id: whatsappTemplates.id });
    added += rows.length;
  }
  return { added };
}

/** Send a LOCAL (or rejected and edited) template to Meta for review. */
export async function submitTemplate(db: DB, cfg: WhatsAppConfig, id: number, fetchImpl: typeof fetch = fetch) {
  const row = (await db.select().from(whatsappTemplates).where(eq(whatsappTemplates.id, id)).limit(1))[0];
  if (!row) throw new Error('No such template.');
  if (row.status === 'APPROVED' || row.status === 'PENDING') throw new Error(`That template is already ${row.status.toLowerCase()} at Meta.`);
  const vars = (row.variables ?? []) as TemplateVariable[];
  const res = await submitMetaTemplate(cfg, {
    name: row.name, language: row.language, category: row.category, body: row.body, examples: vars.map((v) => v.example),
  }, fetchImpl);
  await db.update(whatsappTemplates).set({ status: res.status || 'PENDING', metaId: res.id || null, rejectedReason: null, updatedAt: new Date() })
    .where(eq(whatsappTemplates.id, id));
  return res;
}

/** Read Meta's current decision on every template back into the library. */
export async function syncTemplates(db: DB, cfg: WhatsAppConfig, fetchImpl: typeof fetch = fetch): Promise<{ updated: number; added: number }> {
  const remote = await listMetaTemplates(cfg, fetchImpl);
  let updated = 0;
  let added = 0;
  for (const t of remote) {
    const lang = t.language.split('_')[0];
    const local = await templateFor(db, t.name, lang) ?? await templateFor(db, t.name, t.language);
    if (local) {
      await db.update(whatsappTemplates).set({
        status: t.status, metaId: t.id, rejectedReason: t.rejectedReason, syncedAt: new Date(), updatedAt: new Date(),
      }).where(eq(whatsappTemplates.id, local.id));
      updated++;
    } else {
      await db.insert(whatsappTemplates).values({
        name: t.name, language: lang, category: ['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(t.category) ? t.category : 'UTILITY',
        body: '(created directly in Meta — its wording is not held here)', variables: [], status: t.status, metaId: t.id,
        rejectedReason: t.rejectedReason, syncedAt: new Date(),
      }).onConflictDoNothing();
      added++;
    }
  }
  return { updated, added };
}
