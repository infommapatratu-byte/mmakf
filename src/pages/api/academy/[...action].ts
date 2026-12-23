// The academy API — what a learner does, expressed as endpoints.
//
// Everything here is the CALLER acting on their OWN learning record. The person
// is resolved from the session and is NEVER read from the request body: an
// endpoint that accepts a personId is an endpoint that will one day be sent
// somebody else's. src/db/academy.ts still makes its own self-or-authority
// check on every call — this is belt and braces, not a substitute for it.
//
// Nothing in this file decides authorisation, marks a quiz, applies a pass
// mark, an attempt limit, a watch-time minimum or an attendance threshold. All
// of those live in the module and every one of them is federation policy the
// module refuses to invent. The endpoint's whole job is: identify, rate limit,
// parse, delegate, and return the module's own message with its own status.

import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import * as s from '@/db/schema';
import { ForbiddenError, type Principal } from '@/lib/rbac';
import type { AuditContext } from '@/db/federation';
import { startCoursePayment, isCoursePaymentError } from '@/db/course-payments';
import { getDelivery, offers, defaultAttend, recordAttendMode, inPersonSeatsTaken, type AttendMode } from '@/db/course-delivery';

const attendOf = (v: unknown): AttendMode | null => (v === 'in_person' ? 'in_person' : v === 'online' ? 'online' : null);
import { beginPayment, OrderError } from '@/db/orders';
import { assertNoPaymentInFlight, isPaymentInFlightError } from '@/db/payment-guard';
import { activeProvider, PaymentProviderError } from '@/lib/payments';
import {
  AcademyError,
  enrol,
  markLessonComplete,
  startAttempt,
  submitAttempt,
  joinLiveClass,
  leaveLiveClass,
  askQuestion,
  upvoteQuestion,
  liveClassQuestions,
} from '@/db/academy';

export const prerender = false;

/** 16 KB. A quiz submission is the largest thing sent here by a long way. */
const MAX_BODY = 16_384;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/**
 * The module's own error code decides the status.
 *
 * Listed explicitly rather than pattern-matched, so a new code added to
 * academy.ts falls through to 400 instead of being silently mapped to whatever
 * a regular expression happened to catch.
 */
function statusForAcademyError(code: string): number {
  switch (code) {
    case 'unknown_person':
    case 'unknown_course':
    case 'unknown_enrolment':
    case 'unknown_lesson':
    case 'unknown_quiz':
    case 'unknown_attempt':
    case 'unknown_live_class':
    case 'unknown_question':
    case 'unknown_order':
      return 404;

    case 'not_enrolled':
    case 'class_not_published':
    case 'question_hidden':
      return 403;

    case 'already_enrolled':
    case 'already_submitted':
    case 'attempt_in_flight':
    case 'attempts_exhausted':
    case 'enrolment_not_active':
    case 'enrolment_expired':
    case 'enrolment_not_pending':
    case 'course_not_published':
    case 'course_not_editable':
    case 'lesson_unavailable':
    case 'class_not_available':
    case 'watch_time_below_minimum':
      return 409;

    default:
      return 400;
  }
}

/** Anyone at all, for the one read a public class is genuinely open to. */
const ANONYMOUS: Principal = { userId: null, label: 'anonymous', bindings: [] };

interface Caller {
  ctx: AuditContext;
  personId: number;
}

/**
 * The signed-in caller AND their person record, or the reason there is none.
 *
 * A shared office credential resolves to no person by construction, so it can
 * never act as a learner here — which is correct: a shared credential cannot
 * say whose lesson was completed.
 */
async function caller(request: Request): Promise<Caller | Response> {
  if (!isConfigured()) {
    return json(
      {
        error:
          'The federation database is not configured on this deployment, so learning records cannot be read or written.',
      },
      503
    );
  }

  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in to use the academy' }, 401);

  if (identity.userId == null) {
    return json(
      {
        error:
          'You are signed in with a shared credential, which is not attributable to a person. Sign in with your own account to use the academy.',
      },
      403
    );
  }

  const user = (
    await db().select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, identity.userId)).limit(1)
  )[0];
  if (!user?.personId) {
    return json(
      {
        error:
          'Your account is not linked to a member record, so there is nobody to record this against. The federation office links accounts to member records.',
      },
      403
    );
  }

  return {
    ctx: {
      principal: identity.principal,
      ip: clientIp(request),
      authority: identity.shared ? `shared:${identity.via}` : 'user',
    },
    personId: user.personId,
  };
}

/** A live class is addressed by its published code, not by a guessable row id. */
async function liveClassIdForCode(code: string): Promise<number | null> {
  const row = (
    await db().select({ id: s.liveClasses.id }).from(s.liveClasses).where(eq(s.liveClasses.code, code)).limit(1)
  )[0];
  return row?.id ?? null;
}

/**
 * A question as the CLASSROOM BOARD needs it, and not one field more.
 *
 * liveClassQuestions() keeps `personId` on a members-only class deliberately —
 * a moderation surface has to attribute a question, and stripping the name from
 * someone entitled to see it helps nobody. This endpoint is not that surface.
 * It feeds /live, which renders the text, the answer and the vote count, so
 * shipping the asker's person id to every member's browser would put "who asked
 * what" on the wire for no purpose the page has. Whitelisted rather than
 * deleted-by-key so a column added to the table later cannot arrive here on its
 * own. Moderators read the attributed view through moderationQuestions().
 */
function boardQuestion(q: any) {
  return {
    id: q.id,
    question: q.question,
    answer: q.answer ?? null,
    answeredAt: q.answeredAt ?? null,
    status: q.status,
    upvotes: q.upvotes,
  };
}

function intOf(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

function secondsOf(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : undefined;
}

// ─── GET: the one read that belongs on this API ─────────────────────────────
//
// The Q&A of a live class, polled by /live so the board stays current without a
// page reload. Authorisation is liveClassQuestions()'s own — including its
// withholding of the asker's identity on a public class.

export const GET: APIRoute = async ({ params, request, url }) => {
  const action = String(params.action ?? '');
  if (action !== 'questions') return json({ error: 'Unknown action' }, 404);

  const rl = await rateLimit(request, 'academy-questions', 120, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);

  if (!isConfigured()) {
    return json({ error: 'The federation database is not configured on this deployment.' }, 503);
  }

  const code = (url.searchParams.get('code') || '').trim();
  if (!code || code.length > 64) return json({ error: 'Provide a class code' }, 400);

  const identity = await identify(request.headers.get('cookie'));
  const principal = identity?.principal ?? ANONYMOUS;

  try {
    const id = await liveClassIdForCode(code);
    if (id == null) return json({ error: 'Unknown class' }, 404);
    const questions = await liveClassQuestions(db(), { principal }, id);
    return json({ questions: questions.map(boardQuestion) }, 200);
  } catch (err: any) {
    if (err instanceof ForbiddenError) {
      return json({ error: 'This class is not open to you.' }, 403);
    }
    if (err instanceof AcademyError) {
      return json({ error: err.message, code: err.code }, statusForAcademyError(err.code));
    }
    console.error('[academy] questions', err);
    return json({ error: 'Could not read the questions for this class' }, 500);
  }
};

// ─── POST: everything a learner does ────────────────────────────────────────

export const POST: APIRoute = async ({ params, request }) => {
  const action = String(params.action ?? '');

  const rl = await rateLimit(request, `academy-${action}`, 60, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: 'Request too large' }, 413);
    body = JSON.parse(raw || '{}');
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Invalid request' }, 400);
  }

  const who = await caller(request);
  if (who instanceof Response) return who;
  const { ctx, personId } = who;

  try {
    switch (action) {
      // ── Enrolment ────────────────────────────────────────────────────────
      case 'enrol': {
        const courseId = intOf(body.courseId);
        if (courseId == null) return json({ error: 'Provide a course' }, 400);
        // The person is the caller's own. enrol() derives the status from the
        // course's fee, so a learner cannot ask to be made active.
        // A course taught in person (or both ways) records which way the
        // learner attends, and an in-person class with a seat limit fills up.
        const delivery = await getDelivery(db(), courseId);
        const attend = attendOf(body.attend) ?? defaultAttend(delivery);
        if (!offers(delivery, attend)) {
          return json({ error: attend === 'in_person' ? 'This course is not taught in person.' : 'This course is taught in person only.' }, 409);
        }
        if (attend === 'in_person' && delivery.seatLimit != null && (await inPersonSeatsTaken(db(), courseId)) >= delivery.seatLimit) {
          return json({ error: 'The in-person class is full.', code: 'class_full' }, 409);
        }
        const enrolment = await enrol(db(), ctx, { courseId, personId });
        await recordAttendMode(db(), enrolment.id, attend);
        return json({ ok: true, enrolment }, 200);
      }

      // ── Pay for a course ────────────────────────────────────────────
      //
      // The learner's own enrolment and order, priced from the fee register,
      // then a Razorpay payment against that order. Only PUBLIC checkout
      // parameters leave the server. Nothing is marked paid here: the signed
      // webhook confirms the capture and activates the enrolment. Calling this
      // again resumes the same open order, so a closed window is never a dead end.
      case 'pay': {
        const courseId = intOf(body.courseId);
        if (courseId == null) return json({ error: 'Provide a course' }, 400);
        const provider = activeProvider();
        if (!provider) {
          return json({ error: 'Online payment is not available yet. Nothing has been charged.', code: 'no_provider' }, 503);
        }
        const person = (await db().select().from(s.persons).where(eq(s.persons.id, personId)).limit(1))[0];
        const account = ctx.principal?.userId != null
          ? (await db().select({ email: s.users.email }).from(s.users).where(eq(s.users.id, ctx.principal.userId)).limit(1))[0]
          : null;
        const started = await startCoursePayment(db(), ctx, {
          courseId,
          personId,
          attend: attendOf(body.attend),
          buyerName: person?.fullName ?? null,
          email: account?.email ?? person?.email ?? null,
          phone: person?.phone ?? null,
        });
        // A resumed order is never given a second gateway order while the
        // first may have taken money (brief, section 08).
        await assertNoPaymentInFlight(db(), { orderIds: [started.orderId] });
        const idempotencyKey = crypto.randomUUID();
        const providerOrder = await provider.createOrder({
          amountPaise: started.totalPaise,
          currency: started.currency,
          reference: started.orderNo,
          customer: {
            name: started.buyerName ?? undefined,
            email: started.email ?? undefined,
            phone: started.phone ?? undefined,
          },
          notes: { orderNo: started.orderNo, course: String(courseId) },
          idempotencyKey,
        });
        await beginPayment(db(), started.orderId, {
          provider: provider.id,
          providerOrderId: providerOrder.providerOrderId,
          amountPaise: started.totalPaise,
          idempotencyKey,
        });
        return json({
          ok: true,
          orderNo: started.orderNo,
          amountPaise: started.totalPaise,
          resumed: started.reused,
          checkout: providerOrder.checkout,
        }, 200);
      }

      // ── Progress ─────────────────────────────────────────────────────────
      case 'lesson-complete': {
        const enrolmentId = intOf(body.enrolmentId);
        const lessonId = intOf(body.lessonId);
        if (enrolmentId == null || lessonId == null) {
          return json({ error: 'Provide an enrolment and a lesson' }, 400);
        }
        // No policy argument: MMAKF has published no minimum watch time, and
        // supplying one here would impose a rule the federation never set. The
        // module reports in `watchTime.minimum` that none was applied.
        const result = await markLessonComplete(db(), ctx, {
          enrolmentId,
          lessonId,
          watchedSeconds: secondsOf(body.watchedSeconds),
        });
        return json({ ok: true, ...result }, 200);
      }

      // ── Quizzes ──────────────────────────────────────────────────────────
      case 'quiz-start': {
        const quizId = intOf(body.quizId);
        const enrolmentId = intOf(body.enrolmentId);
        if (quizId == null || enrolmentId == null) {
          return json({ error: 'Provide a quiz and an enrolment' }, 400);
        }
        // startAttempt() returns the STUDENT view, built by quizForStudent().
        // The correct answers and the explanations are not in the shape it
        // returns — so nothing is filtered here, and nothing can be forgotten
        // here either.
        const result = await startAttempt(db(), ctx, { quizId, enrolmentId });
        return json({ ok: true, ...result }, 200);
      }

      case 'quiz-submit': {
        const attemptId = intOf(body.attemptId);
        if (attemptId == null) return json({ error: 'Provide an attempt' }, 400);
        const responses = body.responses;
        if (!responses || typeof responses !== 'object' || Array.isArray(responses)) {
          return json({ error: 'Provide your answers' }, 400);
        }
        const result = await submitAttempt(db(), ctx, { attemptId, responses });
        return json({ ok: true, ...result }, 200);
      }

      // ── The live classroom ───────────────────────────────────────────────
      case 'live-join':
      case 'live-leave': {
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        if (!code || code.length > 64) return json({ error: 'Provide a class code' }, 400);
        const liveClassId = await liveClassIdForCode(code);
        if (liveClassId == null) return json({ error: 'Unknown class' }, 404);

        if (action === 'live-leave') {
          const attendance = await leaveLiveClass(db(), ctx, {
            liveClassId,
            personId,
            watchedSeconds: secondsOf(body.watchedSeconds),
          });
          return json({ ok: true, attendance }, 200);
        }

        // No policy argument again: there is no attendance threshold to apply,
        // and joinLiveClass() says so in `threshold` rather than defaulting one.
        const result = await joinLiveClass(db(), ctx, {
          liveClassId,
          personId,
          watchedSeconds: secondsOf(body.watchedSeconds),
        });
        return json({ ok: true, ...result }, 200);
      }

      case 'question-ask': {
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        const question = typeof body.question === 'string' ? body.question : '';
        if (!code || code.length > 64) return json({ error: 'Provide a class code' }, 400);
        if (question.length > 2000) return json({ error: 'That question is too long' }, 400);
        const liveClassId = await liveClassIdForCode(code);
        if (liveClassId == null) return json({ error: 'Unknown class' }, 404);
        const row = await askQuestion(db(), ctx, { liveClassId, personId, question });
        return json({ ok: true, question: boardQuestion(row) }, 200);
      }

      case 'question-upvote': {
        const questionId = intOf(body.questionId);
        if (questionId == null) return json({ error: 'Provide a question' }, 400);
        // The module reports uniquenessEnforced:false — the schema holds a bare
        // counter with no per-person vote row. It is passed straight through so
        // the page can label the number a count of votes, not of people.
        const result = await upvoteQuestion(db(), ctx, { questionId, personId });
        return json({ ok: true, ...result }, 200);
      }

      default:
        return json({ error: 'Unknown action' }, 404);
    }
  } catch (err: any) {
    if (err instanceof ForbiddenError) {
      return json({ error: 'You are not permitted to do that.' }, 403);
    }
    if (isPaymentInFlightError(err)) {
      return json({ error: err.message, code: err.code, orderNo: err.orderNo }, 409);
    }
    if (isCoursePaymentError(err)) {
      return json({ error: err.message, code: err.code }, err.code === 'course_not_available' ? 404 : 409);
    }
    if (err instanceof OrderError) {
      // fee_not_published: the course's fee is proposed, archived or not entered.
      return json({
        error: err.code === 'fee_not_published'
          ? 'The fee for this course has not been approved yet, so it cannot be paid online. Nothing has been charged.'
          : err.message,
        code: err.code,
      }, 409);
    }
    if (err instanceof PaymentProviderError) {
      console.error('[academy] pay: provider failure', err.message);
      return json({ error: 'The payment provider could not be reached. Nothing has been charged — please try again.', code: 'provider_error' }, 502);
    }
    if (err instanceof AcademyError) {
      // The module's message was written to be read by the person who hit it.
      // `detail` is NOT forwarded: on every code a learner can reach it is
      // empty, and the one place academy.ts populates it (publishCourse) is a
      // list of unpublishable lesson titles that belongs to the authoring
      // surface. Forwarding a field that is empty today is how it ends up on
      // the wire the day something starts filling it.
      return json({ error: err.message, code: err.code }, statusForAcademyError(err.code));
    }
    console.error(`[academy] ${action}`, err);
    return json({ error: 'Could not complete that action' }, 500);
  }
};
