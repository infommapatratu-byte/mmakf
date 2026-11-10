// The WhatsApp desk: who wrote, what they may ask, and the answer.
//
// WHO IS ASKING — TWO LEVELS OF TRUST.
//   • MATCHED: the sender's number is on member records (a family often shares
//     one). WhatsApp proves the sender holds the number, so the desk answers
//     what is not private: certificates (public on /verify anyway) and the
//     timetable link.
//   • LINKED: the number was linked to an MMAKF account with a one-time code
//     from /my ("LINK 123456"). Only a linked number sees fees, enrolments and
//     membership standing — a phone number alone never authorises anything
//     sensitive — and only a linked STAFF account gets the office commands,
//     each checked against that account's own permissions and scope.
//   A member ID typed into WhatsApp never opens anybody's record; members are
//   only ever shown the records that carry their own number or account.
//
// CONSENT. STOP (रोकें / बंद) opts the number out of everything MMAKF starts;
// START or JOIN opts it in; linking opts it in. Replies to a member who wrote
// are the 24-hour service window and need no opt-in.
//
// LANGUAGE. English and Hindi: HINDI / हिन्दी switches, ENGLISH switches back,
// and a message written in Devanagari is answered in Hindi.
//
// EVERY MESSAGE IS KEPT (whatsapp_messages), both ways, for the office inbox.
// Meta re-delivers anything it did not see acknowledged; the unique message id
// makes a re-delivery a no-op.

import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { whatsappMessages } from '@/db/whatsapp.schema';
import { formatINR } from '@/db/fees';
import { writeAudit } from '@/db/federation';
import { resolvePrincipal } from '@/db/users';
import { can, canAnywhere, visibleScopes, type Principal } from '@/lib/rbac';
import { adminNavFor } from '@/lib/surface';
import { sendText, parseWebhook, type WhatsAppConfig } from '@/lib/whatsapp';
import { contactState, touchInbound, optIn, optOut, setLanguage, consumeLinkCode } from '@/db/whatsapp-contacts';
import { applyOutboxStatus } from '@/db/whatsapp-outbox';
import { pendingApprovals } from '@/lib/approvals';
import { listCampaigns } from '@/db/whatsapp-campaigns';

type DB = any;
type Lang = 'en' | 'hi';

const SITE = 'https://www.mmakf.in';
const STAFF_LINK_MAX_DAYS = 90;
const RATE_WINDOW_MIN = 10;
const RATE_MAX = 30;

export interface MatchedMember {
  id: number;
  fullName: string;
  federationId: string;
}

function last10(waId: string): string {
  return String(waId).replace(/\D/g, '').slice(-10);
}

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : r?.rows ?? []);

/** Member records carrying this WhatsApp number, on the person row or as a contact. */
export async function membersForNumber(db: DB, waId: string): Promise<MatchedMember[]> {
  const ten = last10(waId);
  if (ten.length < 10) return [];
  const rows = rowsOf(await db.execute(sql`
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
  `));
  return rows.map((r) => ({ id: Number(r.id), fullName: String(r.fullName ?? r.full_name), federationId: String(r.federationId ?? r.federation_id) }));
}

export type Intent =
  | 'menu' | 'fees' | 'classes' | 'certificates' | 'courses' | 'office' | 'membership'
  | 'stop' | 'start' | 'link' | 'hindi' | 'english'
  | 'admin' | 'approvals' | 'tasks' | 'dues' | 'member_lookup' | 'campaigns' | 'events';

/** What the message asks for. Anything unrecognised gets the menu. */
export function intentOf(text: string | null | undefined): Intent {
  const raw = String(text ?? '').trim();
  const t = raw.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return 'menu';
  if (/^(stop|unsubscribe|stop all|रोकें|रोको|बंद)$/.test(t)) return 'stop';
  if (/^(start|join|subscribe|शुरू)$/.test(t)) return 'start';
  if (/^link\s*\d{6}$/.test(t)) return 'link';
  if (/^(hindi|हिन्दी|हिंदी)$/.test(t)) return 'hindi';
  if (/^(english|अंग्रेज़ी|अंग्रेजी)$/.test(t)) return 'english';
  if (/^(admin|office desk|a0)$/.test(t)) return 'admin';
  if (/^(a1|approvals?)$/.test(t)) return 'approvals';
  if (/^(a2|tasks?|my tasks)$/.test(t)) return 'tasks';
  if (/^(a3|dues|fee dues)$/.test(t)) return 'dues';
  if (/^(a4|member)\s+[a-z0-9-]{6,40}$/.test(t)) return 'member_lookup';
  if (/^(a5|campaigns?|announcements?)$/.test(t)) return 'campaigns';
  if (/^(a6|events?|today s events)$/.test(t)) return 'events';
  if (/^(1|fee|fees|pay|payment|payments|due|dues|bill|शुल्क|फीस|भुगतान)\b/.test(t)) return 'fees';
  if (/^(2|class|classes|schedule|timetable|timing|timings|कक्षा|समय)\b/.test(t)) return 'classes';
  if (/^(3|cert|certificate|certificates|grade|grades|belt|belts|प्रमाणपत्र)\b/.test(t)) return 'certificates';
  if (/^(4|course|courses|learn|lesson|lessons|कोर्स)\b/.test(t)) return 'courses';
  if (/^(5|office|human|person|talk|call|contact|agent|संपर्क)\b/.test(t)) return 'office';
  if (/^(6|membership|member status|सदस्यता)\b/.test(t)) return 'membership';
  return 'menu';
}

const T = {
  en: {
    greet: (n: string | null) => `Namaste${n ? ` ${n}` : ''} 🙏 — MMAKF member desk.`,
    menu: [
      'Reply with a number:',
      '1 — Fees due and how to pay',
      '2 — Your class timetable',
      '3 — Your certificates',
      '4 — Your courses',
      '5 — Write to the federation office',
      '6 — Your membership',
      'TEACH — classes you are asked to teach (coaches)',
      'HINDI — हिन्दी में',
      'STOP — no more updates',
    ].join('\n'),
    staffLine: 'ADMIN — office desk',
    unlinked: `This WhatsApp number is not on any MMAKF member record yet, so there is nothing of yours to show.\n\n• Already a member? Sign in at ${SITE}/my and link this number (WhatsApp card).\n• New? Register at ${SITE}/register.\n• Anyone can check a certificate at ${SITE}/verify.`,
    needLink: `For your privacy, fees, courses and membership are shown only to a number linked to your MMAKF account.\n\nSign in at ${SITE}/my → WhatsApp → "Link my WhatsApp", then send the code here as: LINK 123456`,
    office: 'Your message is with the federation office. Someone will answer here, or by email from admin@mmakf.in, in working hours.\n\nWrite your question in your next message.',
    officeAck: 'Thank you — the office has your question and will answer here. Reply MENU for anything else.',
    stopped: 'Done — MMAKF will not send you updates on WhatsApp. You can still write to us any time. Reply START to receive updates again.',
    started: 'Done — you will receive MMAKF updates on WhatsApp. Reply STOP any time to stop them.',
    linked: 'This number is now linked to your MMAKF account. You will receive MMAKF updates here; reply STOP any time to stop them. Reply MENU to begin.',
    linkBad: `That code did not work. Codes last ${15} minutes and work once — get a new one at ${SITE}/my.`,
    linkMany: 'Too many attempts from this number. Try again in an hour.',
    lang: 'Language set to English. Reply MENU to begin.',
    nothingDue: (who: string) => `Nothing is due for ${who}. Receipts: ${SITE}/my/orders`,
    feesHead: 'Fees due:',
    feesFoot: `Pay securely at ${SITE}/my/orders (sign in first). Your receipt is emailed once the payment is confirmed.`,
    noCerts: (who: string) => `No certificates are recorded for ${who}. Hold belts or certificates from before? Send them for approval at ${SITE}/belt-record`,
    certsHead: 'Certificates:',
    noCourses: `No course enrolments yet. See what you can join at ${SITE}/courses`,
    coursesHead: 'Courses:',
    coursesFoot: `Continue at ${SITE}/my/courses`,
    classes: `Your timetable, with any changes the club has announced: ${SITE}/my/schedule\nClub timings: ${SITE}/clubs`,
    noMembership: (who: string) => `No membership is recorded for ${who}. Register or renew at ${SITE}/registration`,
    staffMenu: [
      'MMAKF office desk:',
      'A1 — Approvals waiting for you',
      'A2 — Your open tasks',
      'A3 — Fees due in your area',
      'A4 MMAKF-MEM-… — Look up a member',
      'A5 — Recent announcements',
      'A6 — Events in the next 7 days',
      'A7 — This week\'s classes and who teaches them',
      'ASSIGN <class code> <member ID> — ask a coach to teach a class',
      'CANCEL <class no.> <reason> — cancel one class',
      'MENU — member menu',
    ].join('\n'),
    notStaff: 'The office desk is for federation staff with a linked account. Reply MENU for the member menu.',
    relink: `Your WhatsApp link is more than ${STAFF_LINK_MAX_DAYS} days old. For the office desk, link it again from ${SITE}/my.`,
  },
  hi: {
    greet: (n: string | null) => `नमस्ते${n ? ` ${n}` : ''} 🙏 — MMAKF सदस्य डेस्क।`,
    menu: [
      'नंबर लिखकर उत्तर दें:',
      '1 — बकाया शुल्क और भुगतान',
      '2 — आपकी कक्षा का समय',
      '3 — आपके प्रमाणपत्र',
      '4 — आपके कोर्स',
      '5 — फेडरेशन कार्यालय को लिखें',
      '6 — आपकी सदस्यता',
      'TEACH — आपको पढ़ाने के लिए कहा गया कक्षाएँ (प्रशिक्षक)',
      'ENGLISH — in English',
      'STOP — अपडेट बंद करें',
    ].join('\n'),
    staffLine: 'ADMIN — कार्यालय डेस्क',
    unlinked: `यह WhatsApp नंबर अभी किसी MMAKF सदस्य रिकॉर्ड पर नहीं है।\n\n• पहले से सदस्य? ${SITE}/my पर साइन इन करें और यह नंबर जोड़ें (WhatsApp कार्ड)।\n• नए हैं? ${SITE}/register पर पंजीकरण करें।\n• कोई भी प्रमाणपत्र ${SITE}/verify पर जाँच सकता है।`,
    needLink: `आपकी गोपनीयता के लिए शुल्क, कोर्स और सदस्यता केवल आपके MMAKF खाते से जुड़े नंबर पर दिखाए जाते हैं।\n\n${SITE}/my पर साइन इन करें → WhatsApp → "Link my WhatsApp", फिर कोड यहाँ भेजें: LINK 123456`,
    office: 'आपका संदेश फेडरेशन कार्यालय तक पहुँच गया है। कार्य समय में यहाँ या admin@mmakf.in से उत्तर मिलेगा।\n\nअगले संदेश में अपना प्रश्न लिखें।',
    officeAck: 'धन्यवाद — कार्यालय को आपका प्रश्न मिल गया है और यहीं उत्तर देगा। कुछ और के लिए MENU लिखें।',
    stopped: 'हो गया — MMAKF अब आपको WhatsApp पर अपडेट नहीं भेजेगा। आप कभी भी हमें लिख सकते हैं। फिर से अपडेट पाने के लिए START लिखें।',
    started: 'हो गया — आपको WhatsApp पर MMAKF अपडेट मिलेंगे। बंद करने के लिए कभी भी STOP लिखें।',
    linked: 'यह नंबर अब आपके MMAKF खाते से जुड़ गया है। आपको यहाँ अपडेट मिलेंगे; बंद करने के लिए STOP लिखें। शुरू करने के लिए MENU लिखें।',
    linkBad: `यह कोड काम नहीं किया। कोड 15 मिनट तक और केवल एक बार चलता है — ${SITE}/my से नया कोड लें।`,
    linkMany: 'इस नंबर से बहुत अधिक प्रयास हुए। एक घंटे बाद फिर कोशिश करें।',
    lang: 'भाषा हिन्दी कर दी गई है। शुरू करने के लिए MENU लिखें।',
    nothingDue: (who: string) => `${who} के लिए कोई शुल्क बाकी नहीं है। रसीदें: ${SITE}/my/orders`,
    feesHead: 'बकाया शुल्क:',
    feesFoot: `सुरक्षित भुगतान ${SITE}/my/orders पर करें (पहले साइन इन करें)। भुगतान की पुष्टि होते ही रसीद ईमेल पर आएगी।`,
    noCerts: (who: string) => `${who} के लिए कोई प्रमाणपत्र दर्ज नहीं है। पुराने बेल्ट या प्रमाणपत्र स्वीकृति के लिए भेजें: ${SITE}/belt-record`,
    certsHead: 'प्रमाणपत्र:',
    noCourses: `अभी कोई कोर्स नामांकन नहीं है। कोर्स देखें: ${SITE}/courses`,
    coursesHead: 'कोर्स:',
    coursesFoot: `आगे जारी रखें: ${SITE}/my/courses`,
    classes: `आपकी कक्षा का समय और क्लब द्वारा घोषित बदलाव: ${SITE}/my/schedule\nक्लब समय: ${SITE}/clubs`,
    noMembership: (who: string) => `${who} के लिए कोई सदस्यता दर्ज नहीं है। पंजीकरण/नवीनीकरण: ${SITE}/registration`,
    staffMenu: [
      'MMAKF कार्यालय डेस्क:',
      'A1 — आपकी स्वीकृति की प्रतीक्षा में',
      'A2 — आपके खुले कार्य',
      'A3 — आपके क्षेत्र में बकाया शुल्क',
      'A4 MMAKF-MEM-… — सदस्य खोजें',
      'A5 — हाल की घोषणाएँ',
      'A6 — अगले 7 दिनों के कार्यक्रम',
      'A7 — इस सप्ताह की कक्षाएँ और प्रशिक्षक',
      'ASSIGN <कक्षा कोड> <सदस्य ID> — प्रशिक्षक से पढ़ाने का अनुरोध',
      'CANCEL <कक्षा संख्या> <कारण> — एक कक्षा रद्द करें',
      'MENU — सदस्य मेनू',
    ].join('\n'),
    notStaff: 'कार्यालय डेस्क केवल जुड़े हुए खाते वाले फेडरेशन कर्मचारियों के लिए है। सदस्य मेनू के लिए MENU लिखें।',
    relink: `आपका WhatsApp लिंक ${STAFF_LINK_MAX_DAYS} दिन से पुराना है। कार्यालय डेस्क के लिए ${SITE}/my से फिर से जोड़ें।`,
  },
} as const;

const who = (m: MatchedMember) => `${m.fullName} (${m.federationId})`;

export interface DeskContext {
  members: MatchedMember[];
  linked: boolean;
  staff: Principal | null;
  staffLinkFresh: boolean;
  language: Lang;
}

/** Who is writing: matched records, whether the number is linked, and staff authority if any. */
export async function deskContext(db: DB, waId: string, now: Date = new Date()): Promise<DeskContext> {
  const contact = await contactState(db, waId);
  const members = await membersForNumber(db, waId);
  let staff: Principal | null = null;
  if (contact.userId) {
    const user = (await db.select().from(s.users).where(eq(s.users.id, contact.userId)).limit(1))[0];
    if (user && user.status !== 'disabled') {
      const principal = await resolvePrincipal(db, user.id, user.sessionEpoch ?? 0);
      if (principal && adminNavFor((a) => canAnywhere(principal, a as any)).length > 0) staff = principal;
      if (user.personId && !members.some((m) => m.id === user.personId)) {
        const p = (await db.select({ id: s.persons.id, fullName: s.persons.fullName, federationId: s.persons.federationId })
          .from(s.persons).where(eq(s.persons.id, user.personId)).limit(1))[0];
        if (p) members.unshift({ id: p.id, fullName: p.fullName, federationId: p.federationId });
      }
    }
  }
  const fresh = !!contact.linkedAt && now.getTime() - new Date(contact.linkedAt).getTime() < STAFF_LINK_MAX_DAYS * 86_400_000;
  return { members, linked: !!contact.userId, staff, staffLinkFresh: fresh, language: contact.language };
}

/** The answer to one member-desk message. Reads only; changes nothing. */
export async function replyFor(db: DB, ctx: DeskContext | MatchedMember[], intent: Intent): Promise<string> {
  // Older callers pass just the matched members (treated as linked, English).
  const c: DeskContext = Array.isArray(ctx) ? { members: ctx, linked: true, staff: null, staffLinkFresh: false, language: 'en' } : ctx;
  const L = T[c.language];
  const members = c.members;
  const first = members.length === 1 ? members[0].fullName.split(' ')[0] : null;

  if (intent === 'menu') return `${L.greet(first)}\n\n${L.menu}${c.staff ? `\n${L.staffLine}` : ''}`;
  if (intent === 'office') return L.office;
  if (intent === 'classes') return L.classes;
  if (!members.length) return L.unlinked;
  const ids = members.map((m) => m.id);

  if (intent === 'certificates') {
    const certs = await db.select({
      certificateNo: s.certificates.certificateNo, title: s.certificates.title,
      issuedOn: s.certificates.issuedOn, personId: s.certificates.personId,
    }).from(s.certificates)
      .where(and(inArray(s.certificates.personId, ids), eq(s.certificates.status, 'issued')))
      .orderBy(desc(s.certificates.issuedOn)).limit(15);
    if (!certs.length) return L.noCerts(members.map(who).join(', '));
    const lines = certs.map((x: any) => {
      const m = members.find((y) => y.id === x.personId);
      return `• ${x.title} — ${x.certificateNo}, ${String(x.issuedOn).slice(0, 10)}${members.length > 1 && m ? ` (${m.fullName})` : ''}\n  ${SITE}/verify?id=${encodeURIComponent(x.certificateNo)}`;
    });
    return `${L.certsHead}\n${lines.join('\n')}`;
  }

  // Everything below is private: a linked number only.
  if (!c.linked) return L.needLink;

  if (intent === 'fees') {
    const due = await db.select({ orderNo: s.orders.orderNo, totalPaise: s.orders.totalPaise, personId: s.orders.personId })
      .from(s.orders)
      .where(and(inArray(s.orders.personId, ids), eq(s.orders.status, 'awaiting_payment')))
      .orderBy(desc(s.orders.id)).limit(10);
    if (!due.length) return L.nothingDue(members.map((m) => m.fullName).join(', '));
    const lines = due.map((o: any) => {
      const m = members.find((x) => x.id === o.personId);
      return `• ${o.orderNo} — ${formatINR(Number(o.totalPaise))}${members.length > 1 && m ? ` (${m.fullName})` : ''}`;
    });
    return `${L.feesHead}\n${lines.join('\n')}\n\n${L.feesFoot}`;
  }

  if (intent === 'courses') {
    const rows = await db.select({
      title: s.courses.title, status: s.enrolments.status, progress: s.enrolments.progressPercent, personId: s.enrolments.personId,
    }).from(s.enrolments)
      .innerJoin(s.courses, eq(s.enrolments.courseId, s.courses.id))
      .where(inArray(s.enrolments.personId, ids))
      .orderBy(desc(s.enrolments.id)).limit(10);
    if (!rows.length) return L.noCourses;
    const lines = rows.map((r: any) => {
      const m = members.find((x) => x.id === r.personId);
      return `• ${r.title} — ${String(r.status).replace(/_/g, ' ')}${r.status === 'active' ? `, ${r.progress ?? 0}%` : ''}${members.length > 1 && m ? ` (${m.fullName})` : ''}`;
    });
    return `${L.coursesHead}\n${lines.join('\n')}\n\n${L.coursesFoot}`;
  }

  if (intent === 'membership') {
    const today = new Date().toISOString().slice(0, 10);
    const rows = await db.select().from(s.memberships).where(inArray(s.memberships.personId, ids)).orderBy(desc(s.memberships.validFrom)).limit(20);
    const lines: string[] = [];
    for (const m of members) {
      const mine = rows.filter((r: any) => r.personId === m.id);
      const live = mine.find((r: any) => r.status === 'active' && String(r.validFrom) <= today && (!r.validTo || String(r.validTo) >= today));
      lines.push(live
        ? `• ${m.fullName}: ${String(live.category)} — active${live.validTo ? ` until ${String(live.validTo).slice(0, 10)}` : ''}`
        : `• ${m.fullName}: ${mine[0] ? `${String(mine[0].category)} — ${String(mine[0].status)}` : 'no membership on record'}`);
    }
    return lines.length ? lines.join('\n') : L.noMembership(members.map(who).join(', '));
  }
  return `${L.greet(first)}\n\n${L.menu}`;
}

/** The office commands, for a linked staff account — each within its own permissions. */
export async function staffReply(db: DB, c: DeskContext, intent: Intent, text: string, waId: string): Promise<string> {
  const L = T[c.language];
  if (!c.staff) return L.notStaff;
  if (!c.staffLinkFresh) return L.relink;
  const p = c.staff;
  if (intent === 'admin') return L.staffMenu;

  if (intent === 'approvals') {
    const q = await pendingApprovals(db, p, { limit: 10 });
    if (!q.items.length) return 'No approvals are waiting for you.';
    return `Approvals waiting for you (${q.items.length}${q.complete ? '' : '+'}):\n${q.items.slice(0, 10).map((i: any) => `• ${i.label} — ${String(i.target?.entityType ?? '').replace(/_/g, ' ')} #${i.target?.entityId ?? ''}`).join('\n')}\n\nDecide at ${SITE}/admin/approvals`;
  }

  if (intent === 'tasks') {
    const rows = rowsOf(await db.execute(sql`select ref, title, due_at as "dueAt" from tasks
      where assigned_user_id = ${p.userId} and status in ('open', 'in_progress', 'blocked') order by due_at nulls last limit 10`));
    if (!rows.length) return 'You have no open tasks.';
    return `Your open tasks:\n${rows.map((r) => `• ${r.ref} — ${r.title}${r.dueAt ? ` (due ${String(r.dueAt).slice(0, 10)})` : ''}`).join('\n')}\n\n${SITE}/admin/tasks`;
  }

  if (intent === 'dues') {
    if (!canAnywhere(p, 'finance:read') && !canAnywhere(p, 'person:read')) return 'Fee dues need finance or member access, which this account does not hold.';
    const scope = visibleScopes(p, canAnywhere(p, 'finance:read') ? 'finance:read' : 'person:read');
    if (scope.kind === 'none') return 'No fee dues are within your scope.';
    const conds: any[] = [sql`o.status = 'awaiting_payment'`];
    if (scope.kind === 'scoped') {
      const parts: any[] = [];
      if (scope.states.length) parts.push(sql`p.state_unit_id in (${sql.join(scope.states.map((x) => sql`${x}`), sql`, `)})`);
      if (scope.districts.length) parts.push(sql`p.district_unit_id in (${sql.join(scope.districts.map((x) => sql`${x}`), sql`, `)})`);
      if (scope.dojos.length) parts.push(sql`p.dojo_id in (${sql.join(scope.dojos.map((x) => sql`${x}`), sql`, `)})`);
      if (!parts.length) return 'No fee dues are within your scope.';
      conds.push(sql`(${sql.join(parts, sql` or `)})`);
    }
    const [r] = rowsOf(await db.execute(sql`select count(*)::int as n, coalesce(sum(o.total_paise), 0)::bigint as total
      from orders o join persons p on p.id = o.person_id where ${sql.join(conds, sql` and `)}`));
    return `Orders awaiting payment in your area: ${Number(r?.n ?? 0)}, totalling ${formatINR(Number(r?.total ?? 0))}.\n\n${SITE}/admin/revenue`;
  }

  if (intent === 'member_lookup') {
    const id = String(text).trim().split(/\s+/).pop()!.toUpperCase();
    const person = (await db.select().from(s.persons).where(sql`upper(${s.persons.federationId}) = ${id}`).limit(1))[0];
    // The same refusal for "no such member" and "not yours to see", so the
    // command cannot be used to discover which IDs exist outside one's scope.
    if (!person || !can(p, 'person:read', { stateUnitId: person.stateUnitId, districtUnitId: person.districtUnitId, dojoId: person.dojoId })) {
      return `No member ${id} is within your access.`;
    }
    const today = new Date().toISOString().slice(0, 10);
    const rank = (await db.select({ g: s.rankRecords.gradeLabel }).from(s.rankRecords)
      .where(and(eq(s.rankRecords.personId, person.id), eq(s.rankRecords.status, 'active'))).limit(1))[0];
    const ms = (await db.select().from(s.memberships).where(eq(s.memberships.personId, person.id)).orderBy(desc(s.memberships.validFrom)).limit(1))[0];
    const dojo = person.dojoId ? (await db.select({ n: s.dojos.name }).from(s.dojos).where(eq(s.dojos.id, person.dojoId)).limit(1))[0]?.n : null;
    await writeAudit(db, { principal: p, authority: 'whatsapp', reason: 'Member looked up from the WhatsApp office desk' }, {
      entityType: 'person', entityId: person.id, action: 'export', newValue: { via: 'whatsapp', to: waId.slice(0, 4) + '…' },
    });
    const live = ms && ms.status === 'active' && String(ms.validFrom) <= today && (!ms.validTo || String(ms.validTo) >= today);
    return [
      `${person.fullName} — ${person.federationId}`,
      `Status: ${person.status}`,
      `Grade: ${rank?.g ?? 'none on record'}`,
      `Membership: ${ms ? `${ms.category}, ${live ? 'in force' : ms.status}${ms.validTo ? ` (to ${String(ms.validTo).slice(0, 10)})` : ''}` : 'none on record'}`,
      dojo ? `Club: ${dojo}` : null,
      `${SITE}/admin/membership`,
    ].filter(Boolean).join('\n');
  }

  if (intent === 'campaigns') {
    if (!canAnywhere(p, 'notification:send') && !canAnywhere(p, 'notification:read')) return 'Announcements need notification access, which this account does not hold.';
    const rows = await listCampaigns(db, p, 5);
    if (!rows.length) return 'No WhatsApp announcements yet.';
    return `Recent announcements:\n${rows.map((r: any) => `• #${r.id} ${r.title} — ${r.status.replace(/_/g, ' ')}; sent ${r.counts.sent + r.counts.delivered + r.counts.read}, delivered ${r.counts.delivered + r.counts.read}, failed ${r.counts.failed}`).join('\n')}\n\n${SITE}/admin/whatsapp/campaigns`;
  }

  if (intent === 'events') {
    const from = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const rows = await db.select({ title: s.competitionEvents.title, startsOn: s.competitionEvents.startsOn, venue: s.competitionEvents.venue, status: s.competitionEvents.status })
      .from(s.competitionEvents).where(sql`${s.competitionEvents.startsOn} between ${from} and ${to}`).limit(10);
    if (!rows.length) return 'No events in the next 7 days.';
    return `Events in the next 7 days:\n${rows.map((r: any) => `• ${String(r.startsOn).slice(0, 10)} ${r.title}${r.venue ? ` — ${r.venue}` : ''} (${String(r.status).replace(/_/g, ' ')})`).join('\n')}`;
  }
  return L.staffMenu;
}

const STAFF_INTENTS = new Set<Intent>(['admin', 'approvals', 'tasks', 'dues', 'member_lookup', 'campaigns', 'events']);

/**
 * Teaching commands (src/db/teaching.ts): TEACH, ACCEPT n, DECLINE n, and for
 * the office A7, ASSIGN and CANCEL. They parse as 'menu' here, so they are
 * tried before the menu is sent; null means "not a teaching command".
 */
async function teachingCommandFor(db: DB, ctx: DeskContext, text: string): Promise<string | null> {
  const { teachingCommand } = await import('@/db/teaching');
  return teachingCommand(db, ctx, text);
}

export interface WebhookReport {
  received: number;
  duplicates: number;
  replied: number;
  dryRuns: number;
  failed: number;
  statuses: number;
  ignored: number;
}

/**
 * Process one verified webhook delivery: store each inbound message once,
 * apply consent and linking keywords, answer, store the answer, and apply
 * delivery statuses to everything MMAKF sent.
 */
export async function handleWebhook(
  db: DB,
  cfg: WhatsAppConfig,
  payload: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<WebhookReport> {
  const { messages, statuses } = parseWebhook(payload);
  const report: WebhookReport = { received: 0, duplicates: 0, replied: 0, dryRuns: 0, failed: 0, statuses: 0, ignored: 0 };

  for (const st of statuses) {
    const updated = await db.update(whatsappMessages)
      .set({ status: st.status, error: st.error, updatedAt: new Date() })
      .where(and(eq(whatsappMessages.waMessageId, st.id), eq(whatsappMessages.direction, 'out')))
      .returning({ id: whatsappMessages.id });
    const outbox = await applyOutboxStatus(db, st.id, st.status, st.error);
    if (updated.length || outbox) report.statuses++;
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
    const inId = inserted[0].id;
    await touchInbound(db, msg.from);

    // Abuse protection: a burst from one number is recorded, not answered.
    const [{ n: recent }] = await db.select({ n: sql<number>`count(*)::int` }).from(whatsappMessages)
      .where(and(eq(whatsappMessages.waId, msg.from), eq(whatsappMessages.direction, 'in'),
        gte(whatsappMessages.createdAt, new Date(Date.now() - RATE_WINDOW_MIN * 60_000))));
    if (Number(recent) > RATE_MAX) {
      await db.update(whatsappMessages).set({ status: 'ignored', updatedAt: new Date() }).where(eq(whatsappMessages.id, inId));
      report.ignored++;
      continue;
    }

    // Language: an explicit choice wins; otherwise Devanagari is answered in Hindi.
    if (intent === 'hindi') await setLanguage(db, msg.from, 'hi');
    if (intent === 'english') await setLanguage(db, msg.from, 'en');
    const ctx = await deskContext(db, msg.from);
    if (intent !== 'english' && /[ऀ-ॿ]/.test(msg.text ?? '')) ctx.language = 'hi';
    const L = T[ctx.language];

    // The message right after "5 — write to the office" is the question itself.
    const prev = (await db.select({ status: whatsappMessages.status, createdAt: whatsappMessages.createdAt })
      .from(whatsappMessages)
      .where(and(eq(whatsappMessages.waId, msg.from), eq(whatsappMessages.direction, 'in'), sql`${whatsappMessages.id} < ${inId}`))
      .orderBy(desc(whatsappMessages.id)).limit(1))[0];
    const followsOffice = prev?.status === 'needs_office'
      && Date.now() - new Date(prev.createdAt).getTime() < 30 * 60 * 1000
      && intent === 'menu';
    if (followsOffice) {
      await db.update(whatsappMessages).set({ status: 'needs_office', updatedAt: new Date() }).where(eq(whatsappMessages.id, inId));
    }

    let reply: string;
    let teachingReply: string | null = null;
    if (followsOffice) reply = L.officeAck;
    else if (intent === 'stop') { await optOut(db, msg.from); reply = L.stopped; }
    else if (intent === 'start') { await optIn(db, msg.from, 'keyword'); reply = L.started; }
    else if (intent === 'link') {
      const res = await consumeLinkCode(db, msg.from, String(msg.text ?? '').replace(/\D/g, ''));
      reply = res.ok ? T[(await contactState(db, msg.from)).language].linked : res.reason === 'too_many_attempts' ? L.linkMany : L.linkBad;
    } else if (intent === 'hindi' || intent === 'english') reply = T[intent === 'hindi' ? 'hi' : 'en'].lang;
    else if (intent === 'menu' && (teachingReply = await teachingCommandFor(db, ctx, msg.text ?? ''))) reply = teachingReply;
    else if (STAFF_INTENTS.has(intent)) reply = await staffReply(db, ctx, intent, msg.text ?? '', msg.from);
    else reply = await replyFor(db, ctx, intent);

    const sent = await sendText(cfg, msg.from, reply, fetchImpl);
    await db.insert(whatsappMessages).values({
      direction: 'out',
      waMessageId: sent.id,
      waId: msg.from,
      kind: 'text',
      body: reply,
      status: sent.dryRun ? 'dry_run' : sent.ok ? 'sent' : 'failed',
      error: sent.error,
      personIds: ctx.members.map((m) => m.id),
      inReplyTo: inId,
    });
    // "Answered" only when the answer actually left. A dry run or a refused send
    // leaves the member's message as received, so the office can see it is
    // still unanswered.
    if (!followsOffice && intent !== 'office' && sent.ok && !sent.dryRun) {
      await db.update(whatsappMessages).set({ status: 'replied', updatedAt: new Date() }).where(eq(whatsappMessages.id, inId));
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
