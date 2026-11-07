// The WhatsApp member desk: who wrote, what they asked, and the answer.
//
// WHO IS ASKING. WhatsApp itself proves the sender owns the number, so the
// sender is matched to the member records that carry that number — on the
// person row or as a filed contact. A family often shares one number, so a
// number can match several people; every answer covers each of them by name.
// A number that matches nobody is told how to add it, and is given nothing
// from anybody's record.
//
// WHAT IT ANSWERS. A short menu, by number or by word: fees due (with the page
// to pay on), certificates (with their verify links), courses, the timetable,
// and a way to reach the office. It reads; it never changes a record.
//
// EVERY MESSAGE IS KEPT (whatsapp_messages), both ways, so the office can see
// the conversation on /admin/whatsapp. Meta re-delivers anything it did not
// see acknowledged; the unique message id makes a re-delivery a no-op.

import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { whatsappMessages } from '@/db/whatsapp.schema';
import { formatINR } from '@/db/fees';
import { sendText, parseWebhook, type WhatsAppConfig } from '@/lib/whatsapp';

type DB = any;

const SITE = 'https://www.mmakf.in';

export interface MatchedMember {
  id: number;
  fullName: string;
  federationId: string;
}

/** The last ten digits — how an Indian mobile is written on every record. */
function last10(waId: string): string {
  const digits = String(waId).replace(/\D/g, '');
  return digits.slice(-10);
}

/** Member records carrying this WhatsApp number, on the person row or as a contact. */
export async function membersForNumber(db: DB, waId: string): Promise<MatchedMember[]> {
  const ten = last10(waId);
  if (ten.length < 10) return [];
  const rows = await db.execute(sql`
    select p.id, p.full_name as "fullName", p.federation_id as "federationId"
      from persons p
     where right(regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g'), 10) = ${ten}
       and p.status <> 'deceased'
    union
    select p.id, p.full_name, p.federation_id
      from person_contacts c
      join persons p on p.id = c.person_id
     where c.kind in ('phone', 'whatsapp')
       and c.status = 'active'
       and right(c.normalized, 10) = ${ten}
       and p.status <> 'deceased'
    order by 1
    limit 10
  `);
  const list = (Array.isArray(rows) ? rows : rows?.rows ?? []) as any[];
  return list.map((r) => ({ id: Number(r.id), fullName: String(r.fullName ?? r.full_name), federationId: String(r.federationId ?? r.federation_id) }));
}

export type Intent = 'menu' | 'fees' | 'classes' | 'certificates' | 'courses' | 'office';

/** What the message asks for. Anything unrecognised gets the menu. */
export function intentOf(text: string | null | undefined): Intent {
  const t = String(text ?? '').trim().toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return 'menu';
  if (/^(1|fee|fees|pay|payment|payments|due|dues|bill)\b/.test(t)) return 'fees';
  if (/^(2|class|classes|schedule|timetable|timing|timings)\b/.test(t)) return 'classes';
  if (/^(3|cert|certificate|certificates|grade|grades|belt|belts)\b/.test(t)) return 'certificates';
  if (/^(4|course|courses|learn|lesson|lessons)\b/.test(t)) return 'courses';
  if (/^(5|office|human|person|talk|call|contact|agent)\b/.test(t)) return 'office';
  return 'menu';
}

const MENU = [
  'Reply with a number:',
  '1 — Fees due and how to pay',
  '2 — Your class timetable',
  '3 — Your certificates',
  '4 — Your courses',
  '5 — Write to the federation office',
].join('\n');

const UNLINKED =
  `This WhatsApp number is not on any MMAKF member record yet, so there is nothing of yours to show.\n\n` +
  `• Already a member? Sign in at ${SITE}/my and add this mobile number to your record, or write to admin@mmakf.in.\n` +
  `• New? Register at ${SITE}/register.\n` +
  `• Anyone can check a certificate at ${SITE}/verify.`;

const who = (m: MatchedMember) => `${m.fullName} (${m.federationId})`;

/** The answer to one message. Reads only; changes nothing. */
export async function replyFor(db: DB, members: MatchedMember[], intent: Intent): Promise<string> {
  const greeting = members.length
    ? `Namaste${members.length === 1 ? ` ${members[0].fullName.split(' ')[0]}` : ''} 🙏 — MMAKF member desk.`
    : 'Namaste 🙏 — this is the MMAKF member desk.';

  if (intent === 'menu') return `${greeting}\n\n${MENU}`;
  if (intent === 'office') {
    return 'Your message is with the federation office. Someone will answer here, or by email from admin@mmakf.in, in working hours.\n\nWrite your question in your next message.';
  }
  if (!members.length) return UNLINKED;
  const ids = members.map((m) => m.id);

  if (intent === 'fees') {
    const due = await db.select({
      orderNo: s.orders.orderNo, totalPaise: s.orders.totalPaise, personId: s.orders.personId,
    }).from(s.orders)
      .where(and(inArray(s.orders.personId, ids), eq(s.orders.status, 'awaiting_payment')))
      .orderBy(desc(s.orders.id)).limit(10);
    if (!due.length) return `Nothing is due for ${members.map((m) => m.fullName).join(', ')}. Receipts: ${SITE}/my/orders`;
    const lines = due.map((o: any) => {
      const m = members.find((x) => x.id === o.personId);
      return `• ${o.orderNo} — ${formatINR(Number(o.totalPaise))}${members.length > 1 && m ? ` (${m.fullName})` : ''}`;
    });
    return `Fees due:\n${lines.join('\n')}\n\nPay securely at ${SITE}/my/orders (sign in first). Your receipt is emailed once the payment is confirmed.`;
  }

  if (intent === 'certificates') {
    const certs = await db.select({
      certificateNo: s.certificates.certificateNo, title: s.certificates.title,
      issuedOn: s.certificates.issuedOn, personId: s.certificates.personId,
    }).from(s.certificates)
      .where(and(inArray(s.certificates.personId, ids), eq(s.certificates.status, 'issued')))
      .orderBy(desc(s.certificates.issuedOn)).limit(15);
    if (!certs.length) return `No certificates are recorded for ${members.map(who).join(', ')}. Certificates from before the online register can be added by the office: write to admin@mmakf.in.`;
    const lines = certs.map((c: any) => {
      const m = members.find((x) => x.id === c.personId);
      return `• ${c.title} — ${c.certificateNo}, ${String(c.issuedOn).slice(0, 10)}${members.length > 1 && m ? ` (${m.fullName})` : ''}\n  ${SITE}/verify?id=${encodeURIComponent(c.certificateNo)}`;
    });
    return `Certificates:\n${lines.join('\n')}`;
  }

  if (intent === 'courses') {
    const rows = await db.select({
      title: s.courses.title, status: s.enrolments.status, progress: s.enrolments.progressPercent, personId: s.enrolments.personId,
    }).from(s.enrolments)
      .innerJoin(s.courses, eq(s.enrolments.courseId, s.courses.id))
      .where(inArray(s.enrolments.personId, ids))
      .orderBy(desc(s.enrolments.id)).limit(10);
    if (!rows.length) return `No course enrolments yet. See what you can join at ${SITE}/my/courses`;
    const lines = rows.map((r: any) => {
      const m = members.find((x) => x.id === r.personId);
      const status = String(r.status).replace(/_/g, ' ');
      return `• ${r.title} — ${status}${r.status === 'active' ? `, ${r.progress ?? 0}% done` : ''}${members.length > 1 && m ? ` (${m.fullName})` : ''}`;
    });
    return `Courses:\n${lines.join('\n')}\n\nContinue at ${SITE}/my/courses`;
  }

  // classes
  return `Your timetable, with any changes the club has announced: ${SITE}/my/schedule\nClub timings: ${SITE}/clubs`;
}

export interface WebhookReport {
  received: number;
  duplicates: number;
  replied: number;
  dryRuns: number;
  failed: number;
  statuses: number;
}

/**
 * Process one verified webhook delivery: store each inbound message once,
 * answer it, store the answer, and apply delivery statuses to what we sent.
 */
export async function handleWebhook(
  db: DB,
  cfg: WhatsAppConfig,
  payload: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<WebhookReport> {
  const { messages, statuses } = parseWebhook(payload);
  const report: WebhookReport = { received: 0, duplicates: 0, replied: 0, dryRuns: 0, failed: 0, statuses: 0 };

  for (const st of statuses) {
    const updated = await db.update(whatsappMessages)
      .set({ status: st.status, error: st.error, updatedAt: new Date() })
      .where(and(eq(whatsappMessages.waMessageId, st.id), eq(whatsappMessages.direction, 'out')))
      .returning({ id: whatsappMessages.id });
    if (updated.length) report.statuses++;
  }

  for (const msg of messages) {
    const members = await membersForNumber(db, msg.from);
    const intent = intentOf(msg.text);
    const inserted = await db.insert(whatsappMessages).values({
      direction: 'in',
      waMessageId: msg.id,
      waId: msg.from,
      kind: msg.type,
      body: msg.text ?? `[${msg.type}]`,
      status: intent === 'office' ? 'needs_office' : 'received',
      personIds: members.map((m) => m.id),
    }).onConflictDoNothing().returning({ id: whatsappMessages.id });
    if (!inserted.length) { report.duplicates++; continue; }
    report.received++;

    // The message right after "5 — write to the office" is the question itself:
    // it is marked for the office rather than answered with the menu again.
    const prev = (await db.select({ status: whatsappMessages.status, createdAt: whatsappMessages.createdAt })
      .from(whatsappMessages)
      .where(and(eq(whatsappMessages.waId, msg.from), eq(whatsappMessages.direction, 'in'), sql`${whatsappMessages.id} < ${inserted[0].id}`))
      .orderBy(desc(whatsappMessages.id)).limit(1))[0];
    const followsOffice = prev?.status === 'needs_office'
      && Date.now() - new Date(prev.createdAt).getTime() < 30 * 60 * 1000
      && intent === 'menu';
    if (followsOffice) {
      await db.update(whatsappMessages).set({ status: 'needs_office', updatedAt: new Date() }).where(eq(whatsappMessages.id, inserted[0].id));
    }

    const reply = followsOffice
      ? 'Thank you — the office has your question and will answer here. Reply MENU for anything else.'
      : await replyFor(db, members, intent);
    const sent = await sendText(cfg, msg.from, reply, fetchImpl);
    await db.insert(whatsappMessages).values({
      direction: 'out',
      waMessageId: sent.id,
      waId: msg.from,
      kind: 'text',
      body: reply,
      status: sent.dryRun ? 'dry_run' : sent.ok ? 'sent' : 'failed',
      error: sent.error,
      personIds: members.map((m) => m.id),
      inReplyTo: inserted[0].id,
    });
    // "Answered" only when the answer actually left. A dry run or a refused send
    // leaves the member's message as received, so the office can see it is
    // still unanswered.
    if (!followsOffice && intent !== 'office' && sent.ok && !sent.dryRun) {
      await db.update(whatsappMessages).set({ status: 'replied', updatedAt: new Date() }).where(eq(whatsappMessages.id, inserted[0].id));
    }
    if (sent.dryRun) report.dryRuns++;
    else if (sent.ok) report.replied++;
    else report.failed++;
  }
  return report;
}

/** The conversation log for the admin screen. */
export async function recentMessages(db: DB, limit = 60) {
  return db.select().from(whatsappMessages).orderBy(desc(whatsappMessages.id)).limit(limit);
}
