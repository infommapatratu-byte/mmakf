// The communication policy: WhatsApp first, email reserved (owner's brief,
// 14 November 2026).
//
//   ROUTINE  — class and training reminders, timetable changes, attendance,
//              fees falling due, course and live-class reminders, competition
//              and camp reminders, coach notices, routine announcements.
//              WhatsApp and in-app. NEVER email by default: the daily email
//              quota is kept for what must arrive in writing. A member may ask
//              for routine email too, in their own settings.
//   FORMAL   — admission and enrolment confirmations, verified payment
//              confirmations, official receipts, certificates, grading
//              results, appointment and affiliation letters, important
//              federation communications. WhatsApp AND email, carrying the
//              same receipt or document number and the same secure link.
//   ACCOUNT  — sign-in codes, password resets and other critical account
//              messages. Email (and in-app); WhatsApp only through an
//              AUTHENTICATION template, which MMAKF has not set up.
//
// ONE PLACE. Every module that tells somebody something already goes through
// src/lib/notifications.ts (in-app rows, email rows) and the WhatsApp outbox
// (src/db/whatsapp-outbox.ts, fed by src/db/whatsapp-automations.ts from those
// same in-app rows). This file is what both consult to decide the channels, so
// no module sends WhatsApp or email on its own terms.
//
// Meta's template categories (UTILITY, AUTHENTICATION, MARKETING) are named per
// rule, so a business-initiated message is always sent with the right kind of
// approved template; marketing is for announcements and campaigns only.

export type CommsClass = 'routine' | 'formal' | 'account';
export type WaCategory = 'UTILITY' | 'AUTHENTICATION' | 'MARKETING';

export interface CommsRule {
  cls: CommsClass;
  whatsapp: boolean;
  email: boolean;
  /** The kind of approved WhatsApp template the message is sent with. */
  waCategory: WaCategory;
  /** Email priority when it is emailed: formal and account mail go first. */
  priority: 'high' | 'normal' | 'low';
  /** False for mail to someone with no MMAKF account (an applicant, a school's contact): there is no inbox in the app to put it in. */
  inApp?: boolean;
}

const ROUTINE: CommsRule = { cls: 'routine', whatsapp: true, email: false, waCategory: 'UTILITY', priority: 'low' };
const FORMAL: CommsRule = { cls: 'formal', whatsapp: true, email: true, waCategory: 'UTILITY', priority: 'high' };
const ACCOUNT: CommsRule = { cls: 'account', whatsapp: false, email: true, waCategory: 'AUTHENTICATION', priority: 'high' };
const ANNOUNCEMENT: CommsRule = { cls: 'routine', whatsapp: true, email: false, waCategory: 'MARKETING', priority: 'low' };
// To applicants, schools and companies, who have no MMAKF account and no
// WhatsApp opt-in, email is the only channel. Formal letters go first; a
// routine notice to them is emailed last and never from the reserve.
const LETTER: CommsRule = { cls: 'formal', whatsapp: false, email: true, inApp: false, waCategory: 'UTILITY', priority: 'high' };
const CONTACT_NOTICE: CommsRule = { cls: 'routine', whatsapp: false, email: true, inApp: false, waCategory: 'UTILITY', priority: 'low' };

/**
 * Every message the platform sends, by the key it is known by: the domain
 * event types of src/lib/notifications.ts (NOTIFIABLE), the automations of
 * src/db/whatsapp-automations.ts, and the templated emails.
 */
export const COMMS_POLICY: Record<string, CommsRule> = {
  // ── Routine: WhatsApp, not email ──
  CLASS_SESSION_CANCELLED: ROUTINE,
  CLASS_SESSION_RESCHEDULED: ROUTINE,
  SCHEDULE_PUBLISHED: ROUTINE,
  LIVE_STARTED: ROUTINE,
  DRAW_PUBLISHED: ROUTINE,
  RESULT_FINALIZED: ROUTINE,
  RANKING_UPDATED: ROUTINE,
  MEMBERSHIP_EXPIRING: ROUTINE,
  ENTITLEMENT_EXPIRING: ROUTINE,
  AFFILIATION_EXPIRING: ROUTINE,
  APPROVAL_REQUESTED: ROUTINE,
  // Office alerts go by push and one digest email (src/db/office-alerts.ts), never WhatsApp.
  OFFICE_ACTIVITY: { cls: 'routine', whatsapp: false, email: false, waCategory: 'UTILITY', priority: 'low' },
  MARKETPLACE_ORDER_PLACED: ROUTINE,
  MARKETPLACE_ORDER_SHIPPED: ROUTINE,
  MARKETPLACE_ORDER_DELIVERED: ROUTINE,
  MARKETPLACE_SELLER_ORDER_PLACED: ROUTINE,
  MARKETPLACE_SELLER_ORDER_PAID: ROUTINE,
  MARKETPLACE_SELLER_RETURN_REQUESTED: ROUTINE,
  MARKETPLACE_SELLER_REVIEW_PUBLISHED: ROUTINE,
  MARKETPLACE_SELLER_LOW_STOCK: ROUTINE,
  fee_reminder: ROUTINE,
  fee_due_soon: ROUTINE,
  announcement: ANNOUNCEMENT,
  // The reminders of src/db/engagement-reminders.ts.
  LIVE_CLASS_SOON: ROUTINE,
  CLASS_SESSION_REMINDER: ROUTINE,
  EVENT_ENTRY_SOON: ROUTINE,
  COURSE_NUDGE: ROUTINE,

  // ── Formal: WhatsApp and email, same number, same link ──
  payment_receipt: FORMAL,
  GRADING_APPROVED: FORMAL,
  CERTIFICATE_ISSUED: FORMAL,
  CERTIFICATE_REVOKED: FORMAL,
  ENTRY_CONFIRMED: FORMAL,
  TRAINING_ENTITLEMENT_GRANTED: FORMAL,
  TRAINING_RENEWED: FORMAL,
  TRAINING_ACCESS_ENDED: FORMAL,
  TRAINING_ENROLMENT_TRANSFERRED: FORMAL,
  PROGRAM_ACCESS_REVOKED: FORMAL,
  CASE_ACKNOWLEDGED: FORMAL,
  MARKETPLACE_ORDER_PAID: FORMAL,
  MARKETPLACE_RETURN_DECIDED: FORMAL,
  MARKETPLACE_REFUND_ISSUED: FORMAL,
  MARKETPLACE_SELLER_REFUND_POSTED: FORMAL,
  MARKETPLACE_SELLER_VERIFICATION_DECIDED: FORMAL,
  MARKETPLACE_PAYOUT_PAID: FORMAL,

  // ── Account: email ──
  password_reset: ACCOUNT,
  // A reset code the person asked for: by email, or on WhatsApp through an
  // approved AUTHENTICATION template to a number that agreed to messages.
  login_code: { cls: 'account', whatsapp: true, email: true, waCategory: 'AUTHENTICATION', priority: 'high' },
  account_invite: ACCOUNT,
  mfa_code: ACCOUNT,
  member_record_linked: ACCOUNT,

  // ── The templated emails of src/lib/email-templates.ts, sent by the
  //    automations engine to applicants and institutions' contacts ──
  application_received: LETTER,
  application_information_requested: LETTER,
  application_approved: LETTER,
  application_declined: LETTER,
  application_quotation_ready: LETTER,
  application_quotation_pending: LETTER,
  training_enquiry_received: LETTER,
  quote_ready: LETTER,
  proposal_ready: LETTER,
  booking_confirmed: LETTER,
  program_started: LETTER,
  report_ready: LETTER,
  certificate_issued: LETTER,
  grading_scheduled: LETTER,
  event_registered: LETTER,
  coach_application_received: LETTER,
  coach_interview_invitation: LETTER,
  coach_assignment_offer: LETTER,
  schedule_changed: CONTACT_NOTICE,
  session_cancelled: CONTACT_NOTICE,
  booking_reminder: CONTACT_NOTICE,
  coach_session_reminder: CONTACT_NOTICE,
  renewal_due: CONTACT_NOTICE,

  // ── Members' own records and messages outside the domain events ──
  record_decided: FORMAL,          // a belt or certificate record the office approved or declined
  teaching_invitation: ROUTINE,    // a coach asked to teach a class (answered on WhatsApp or the web)
  // Asked for by the buyer or asker, by email, so emailed — but routine: never from the reserve.
  shop_order_unpaid: { ...ROUTINE, email: true, whatsapp: false, inApp: false },        // the ONE reminder ticked at checkout
  shop_question_answer: { ...ROUTINE, email: true, whatsapp: false, inApp: false, priority: 'normal' },
};

/** The rule for a message; anything unclassified is treated as routine, so it can never spend email by default. */
export function commsRule(key: string): CommsRule {
  return COMMS_POLICY[key] ?? ROUTINE;
}

/** Whether a message may be emailed: formal and account always; routine only to someone who asked for it. */
export function emailAllowed(key: string, prefs: { routineEmail?: boolean } = {}): boolean {
  const r = commsRule(key);
  return r.email || (r.cls === 'routine' && prefs.routineEmail === true);
}

/** The preference topic a member uses to ask for routine reminders by email as well. */
export const ROUTINE_EMAIL_TOPIC = 'routine-email';

/** Keys whose messages go to WhatsApp under the policy, for switching the automations on in one step. */
export const WHATSAPP_KEYS = Object.entries(COMMS_POLICY).filter(([, r]) => r.whatsapp && r.waCategory !== 'MARKETING').map(([k]) => k);
