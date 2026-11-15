// /api/admin/academy — the office's authoring door to the academy engine.
//
//   POST { action: 'create-course', title, slug?, summary?, description?, category?, level?,
//          feeCode?, estimatedHours?, certificateOnCompletion?, passMarkPercent? }
//   POST { action: 'add-module', courseId, title, summary? }
//   POST { action: 'add-lesson', moduleId, title, kind: 'video'|'reading',
//          videoUrl?, classification?, body?, durationMinutes?, isPreview? }
//   POST { action: 'set-delivery', courseId, mode: 'online'|'in_person'|'hybrid',
//          venue?, schedule?, startsOn?, seatLimit?, inPersonFeeCode? }
//   POST { action: 'publish', courseId }
//   POST { action: 'withdraw', courseId, reason }
//
// Permission (content:write), draft-only editing and publish-time checks are
// enforced inside src/db/academy.ts; this route never bypasses them. Every
// write is audited against the signed-in person.

import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { ForbiddenError } from '@/lib/rbac';
import type { AuditContext } from '@/db/federation';
import {
  createCourse, addModule, addLesson, publishCourse, withdrawCourse, AcademyError,
  addQuiz, addQuizQuestion, activateEnrolment, completeEnrolment, completionCheck,
  scheduleLiveClass, moderationQuestions, answerQuestion, hideQuestion, restoreQuestion,
  attachResource, liveClassResources, liveClassAttendanceReport,
} from '@/db/academy';
import { askerNames } from '@/db/academy-office';
import { canAnywhere } from '@/lib/rbac';
import * as s from '@/db/schema';
import { eq } from 'drizzle-orm';
import { registerYouTubeVideo, isCourseAuthoringError, slugify, type TeachingClass } from '@/db/course-authoring';
import { setDelivery, isCourseDeliveryError } from '@/db/course-delivery';
import { createCourseFromFee } from '@/db/course-catalogue';
import { parseRoom, LiveRoomError } from '@/lib/live-rooms';

const deliveryInput = (courseId: number, body: any) => ({
  courseId,
  mode: String(body.mode ?? 'online'),
  venue: typeof body.venue === 'string' ? body.venue : null,
  schedule: typeof body.schedule === 'string' ? body.schedule : null,
  startsOn: typeof body.startsOn === 'string' ? body.startsOn : null,
  seatLimit: body.seatLimit === '' || body.seatLimit == null ? null : Number(body.seatLimit),
  inPersonFeeCode: typeof body.inPersonFeeCode === 'string' ? body.inPersonFeeCode : null,
});

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const int = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'admin-academy', 120, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);

  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in to author courses.' }, 401);
  if (identity.shared) return json({ error: 'Courses are authored by a named person. Sign in with your own account.' }, 403);
  if (!isConfigured()) return json({ error: 'The academy is not available on this deployment.' }, 503);

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 65536) return json({ error: 'Request too large' }, 413);
    body = JSON.parse(raw || '{}');
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid request' }, 400);

  const ctx: AuditContext = {
    principal: identity.principal,
    ip: clientIp(request),
    reason: text(body.reason, 1000),
    authority: 'user',
  };

  try {
    switch (String(body.action ?? '')) {
      case 'create-course': {
        const title = text(body.title, 200);
        if (!title) return json({ error: 'A course needs a title.' }, 400);
        // Nothing is free: every course is enrolled and paid for, so a course
        // is created with its fee from the register.
        if (!text(body.feeCode, 120)) return json({ error: 'Choose the course fee: every course is paid for.' }, 400);
        const course = await createCourse(db(), ctx, {
          title,
          slug: text(body.slug, 80) ?? slugify(title),
          summary: text(body.summary, 600),
          description: text(body.description, 8000),
          category: text(body.category, 80),
          level: text(body.level, 80),
          feeCode: text(body.feeCode, 120),
          estimatedHours: int(body.estimatedHours),
          certificateOnCompletion: body.certificateOnCompletion === true,
          passMarkPercent: body.passMarkPercent == null || body.passMarkPercent === '' ? null : Number(body.passMarkPercent),
        });
        // Delivery is saved straight after; if it is refused (say, in person
        // with no venue) the course still exists as a draft and the message
        // says what to fix on its page.
        let deliveryError: string | null = null;
        if (body.mode && body.mode !== 'online') {
          try { await setDelivery(db(), ctx, deliveryInput(course.id, body)); }
          catch (err: any) { deliveryError = isCourseDeliveryError(err) ? err.message : 'How the course is delivered could not be saved.'; }
        }
        return json({ ok: true, course, deliveryError }, 200);
      }
      case 'create-from-fee': {
        // A DRAFT course from a course fee in the register, title, level,
        // category and fee prefilled. Nothing is published here.
        const feeCode = text(body.feeCode, 120);
        if (!feeCode) return json({ error: 'Which fee?' }, 400);
        try {
          const course = await createCourseFromFee(db(), ctx, feeCode);
          return json({ ok: true, course }, 200);
        } catch (err: any) {
          if (err?.code === 'not_a_starter') return json({ error: err.message, code: err.code }, 409);
          throw err;
        }
      }
      case 'set-delivery': {
        const courseId = int(body.courseId);
        if (!courseId) return json({ error: 'Which course?' }, 400);
        return json({ ok: true, delivery: await setDelivery(db(), ctx, deliveryInput(courseId, body)) }, 200);
      }
      case 'add-module': {
        const courseId = int(body.courseId);
        const title = text(body.title, 200);
        if (!courseId || !title) return json({ error: 'A module needs a course and a title.' }, 400);
        const mod = await addModule(db(), ctx, { courseId, title, summary: text(body.summary, 600) });
        return json({ ok: true, module: mod }, 200);
      }
      case 'add-lesson': {
        const moduleId = int(body.moduleId);
        const title = text(body.title, 200);
        const kind = String(body.kind ?? '');
        if (!moduleId || !title) return json({ error: 'A lesson needs a module and a title.' }, 400);
        if (kind !== 'video' && kind !== 'reading') {
          return json({ error: 'A lesson added here is a video or a reading.' }, 400);
        }
        let mediaAssetId: number | null = null;
        let registered: any = null;
        if (kind === 'video') {
          const url = text(body.videoUrl, 500);
          if (!url) return json({ error: 'A video lesson needs a YouTube link.' }, 400);
          registered = await registerYouTubeVideo(db(), ctx, { url, classification: body.classification as TeachingClass });
          mediaAssetId = registered.asset.id;
        }
        const lesson = await addLesson(db(), ctx, {
          moduleId,
          title,
          kind,
          body: kind === 'reading' ? text(body.body, 20000) : null,
          mediaAssetId,
          durationMinutes: int(body.durationMinutes),
          isPreview: body.isPreview === true,
        });
        return json({ ok: true, lesson, video: registered ? { id: registered.asset.id, title: registered.asset.title, created: registered.created } : null }, 200);
      }
      case 'publish': {
        const courseId = int(body.courseId);
        if (!courseId) return json({ error: 'Which course?' }, 400);
        return json({ ok: true, result: await publishCourse(db(), ctx, courseId) }, 200);
      }
      case 'withdraw': {
        const courseId = int(body.courseId);
        const reason = text(body.reason, 1000);
        if (!courseId) return json({ error: 'Which course?' }, 400);
        if (!reason) return json({ error: 'Withdrawing a course requires a reason.' }, 400);
        return json({ ok: true, course: await withdrawCourse(db(), ctx, courseId, reason) }, 200);
      }
      // ── Assessments ───────────────────────────────────────────────────────
      case 'add-quiz': {
        const courseId = int(body.courseId);
        const title = text(body.title, 200);
        if (!courseId || !title) return json({ error: 'A quiz needs a course and a title.' }, 400);
        const pct = body.passMarkPercent === '' || body.passMarkPercent == null ? null : Number(body.passMarkPercent);
        const attempts = body.attemptsAllowed === '' || body.attemptsAllowed == null ? null : Number(body.attemptsAllowed);
        const quiz = await addQuiz(db(), ctx, {
          courseId, title, lessonId: int(body.lessonId),
          passMarkPercent: pct, attemptsAllowed: attempts, timeLimitMinutes: int(body.timeLimitMinutes),
        });
        return json({ ok: true, quiz: { id: quiz.id, title: quiz.title } }, 200);
      }
      case 'add-question': {
        const quizId = int(body.quizId);
        const prompt = text(body.prompt, 2000);
        const kind = ['single', 'multiple', 'true_false', 'text'].includes(String(body.kind)) ? String(body.kind) as 'single' | 'multiple' | 'true_false' | 'text' : null;
        if (!quizId || !prompt || !kind) return json({ error: 'A question needs its quiz, the question and its type.' }, 400);
        const options = kind === 'single' || kind === 'multiple'
          ? String(body.options ?? '').split(/\r?\n/).map((t) => t.trim()).filter(Boolean).slice(0, 12)
          : [];
        if ((kind === 'single' || kind === 'multiple') && options.length < 2) return json({ error: 'Write at least two options, one per line.' }, 400);
        let correct: unknown = null;
        const raw = String(body.correct ?? '').trim();
        if (kind === 'single') {
          const n = Number(raw);
          if (!Number.isInteger(n) || n < 1 || n > options.length) return json({ error: `Give the number of the correct option, 1 to ${options.length}.` }, 400);
          correct = String(n);
        } else if (kind === 'multiple') {
          const ns = raw.split(/[\s,]+/).filter(Boolean).map(Number);
          if (!ns.length || ns.some((n) => !Number.isInteger(n) || n < 1 || n > options.length)) return json({ error: `Give the numbers of every correct option, e.g. 1, 3 (1 to ${options.length}).` }, 400);
          correct = [...new Set(ns)].sort((a, b) => a - b).map(String);
        } else if (kind === 'true_false') {
          if (raw !== 'true' && raw !== 'false') return json({ error: 'Choose whether the statement is true or false.' }, 400);
          correct = raw;
        } else {
          correct = text(raw, 2000);
          if (!correct) return json({ error: 'Write a model answer for whoever marks it.' }, 400);
        }
        const q = await addQuizQuestion(db(), ctx, {
          quizId, prompt, kind, options, correctAnswer: correct,
          explanation: text(body.explanation, 2000), marks: int(body.marks) ?? 1,
        });
        // The answer key is never sent back to the browser.
        return json({ ok: true, question: { id: q.id } }, 200);
      }

      // ── Enrolments ────────────────────────────────────────────────────────
      case 'activate-enrolment': {
        const enrolmentId = int(body.enrolmentId);
        if (!enrolmentId) return json({ error: 'Which enrolment?' }, 400);
        const e = await activateEnrolment(db(), ctx, enrolmentId);
        return json({ ok: true, enrolment: { id: e.id, status: e.status } }, 200);
      }
      case 'completion-check': {
        const enrolmentId = int(body.enrolmentId);
        if (!enrolmentId) return json({ error: 'Which enrolment?' }, 400);
        if (!canAnywhere(identity.principal, 'content:write') && !canAnywhere(identity.principal, 'certificate:issue')) {
          return json({ error: 'Your account does not have permission to see course progress.', code: 'forbidden' }, 403);
        }
        return json({ ok: true, completion: await completionCheck(db(), enrolmentId) }, 200);
      }
      case 'complete-enrolment': {
        const enrolmentId = int(body.enrolmentId);
        if (!enrolmentId) return json({ error: 'Which enrolment?' }, 400);
        const r = await completeEnrolment(db(), ctx, enrolmentId);
        return json({
          ok: true, issued: r.issued, alreadyIssued: r.alreadyIssued, note: r.note,
          certificateNo: (r.certificate as any)?.certificateNo ?? null,
        }, 200);
      }

      // ── Live classes ──────────────────────────────────────────────────────
      case 'schedule-live': {
        const title = text(body.title, 200);
        if (!title) return json({ error: 'A live class needs a title.' }, 400);
        const when = String(body.startsAt ?? '').trim();
        let scheduledStartAt: Date | null = null;
        if (when) {
          if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when)) return json({ error: 'Give the start as a date and time.' }, 400);
          scheduledStartAt = new Date(`${when}:00+05:30`);
          if (Number.isNaN(scheduledStartAt.getTime())) return json({ error: 'That start time is not a real date.' }, 400);
        }
        const visibility = ['public', 'members', 'course', 'private'].includes(String(body.visibility)) ? String(body.visibility) as 'public' | 'members' | 'course' | 'private' : 'members';
        // Where it happens: YouTube (the federation's broadcast or the
        // instructor's own channel), Zoom, Google Meet or another link.
        let room;
        try { room = parseRoom({ platform: body.platform, joinUrl: body.joinUrl, youtubeChannel: body.youtubeChannel, durationMinutes: body.durationMinutes }); }
        catch (err: any) { if (err instanceof LiveRoomError) return json({ error: err.message }, 400); throw err; }
        const cls = await scheduleLiveClass(db(), ctx, {
          title, summary: text(body.summary, 1000), topic: text(body.topic, 200),
          courseId: int(body.courseId), scheduledStartAt, visibility, published: body.published === true,
          ...room,
        });
        return json({ ok: true, liveClass: { id: cls.id, code: cls.code } }, 200);
      }
      case 'live-questions': {
        const liveClassId = int(body.liveClassId);
        if (!liveClassId) return json({ error: 'Which live class?' }, 400);
        const rows = await moderationQuestions(db(), ctx, liveClassId);
        const names = await askerNames(db(), rows.map((r: any) => r.personId));
        return json({
          ok: true,
          questions: rows.map((r: any) => ({
            id: r.id, question: r.question, status: r.status, upvotes: r.upvotes ?? 0,
            askedAt: r.askedAt, answer: r.answer ?? null, answeredAt: r.answeredAt ?? null,
            asker: names.get(r.personId) ?? 'A member',
          })),
        }, 200);
      }
      case 'answer-question': {
        const questionId = int(body.questionId);
        const answer = text(body.answer, 4000);
        if (!questionId || !answer) return json({ error: 'Write the answer first.' }, 400);
        const [u] = identity.userId ? await db().select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, identity.userId)).limit(1) : [];
        if (!u?.personId) return json({ error: 'Your account is not linked to a member record, so an answer cannot carry your name. Ask the office to link it.' }, 409);
        await answerQuestion(db(), ctx, { questionId, answeredByPersonId: Number(u.personId), answer });
        return json({ ok: true }, 200);
      }
      case 'hide-question':
      case 'restore-question': {
        const questionId = int(body.questionId);
        const reason = text(body.reason, 500);
        if (!questionId || !reason) return json({ error: 'Give a reason.' }, 400);
        if (body.action === 'hide-question') await hideQuestion(db(), ctx, { questionId, reason });
        else await restoreQuestion(db(), ctx, { questionId, reason });
        return json({ ok: true }, 200);
      }
      case 'attach-resource': {
        const liveClassId = int(body.liveClassId);
        const title = text(body.title, 200);
        const kind = ['link', 'pdf', 'note'].includes(String(body.kind)) ? String(body.kind) as 'link' | 'pdf' | 'note' : null;
        if (!liveClassId || !title || !kind) return json({ error: 'A resource needs its class, a title and a type.' }, 400);
        const url = text(body.url, 1000);
        if (kind !== 'note' && !(url && /^https:\/\//i.test(url))) return json({ error: 'Give the link, starting https://' }, 400);
        const r = await attachResource(db(), ctx, { liveClassId, title, kind, url: kind === 'note' ? (url ?? null) : url });
        return json({ ok: true, resource: { id: r.id } }, 200);
      }
      case 'live-resources': {
        const liveClassId = int(body.liveClassId);
        if (!liveClassId) return json({ error: 'Which live class?' }, 400);
        const rows = await liveClassResources(db(), ctx, liveClassId);
        return json({ ok: true, resources: rows.map((r: any) => ({ id: r.id, title: r.title, kind: r.kind, url: r.url ?? null })) }, 200);
      }
      case 'attendance-report': {
        const liveClassId = int(body.liveClassId);
        if (!liveClassId) return json({ error: 'Which live class?' }, 400);
        return json({ ok: true, report: await liveClassAttendanceReport(db(), ctx, liveClassId) }, 200);
      }
      default:
        return json({
          error: 'Unknown action',
          actions: [
            'create-course', 'create-from-fee', 'set-delivery', 'add-module', 'add-lesson', 'publish', 'withdraw',
            'add-quiz', 'add-question', 'activate-enrolment', 'completion-check', 'complete-enrolment',
            'schedule-live', 'live-questions', 'answer-question', 'hide-question', 'restore-question',
            'attach-resource', 'live-resources', 'attendance-report',
          ],
        }, 404);
    }
  } catch (err: any) {
    if (err instanceof ForbiddenError) return json({ error: 'Your account does not have permission to author courses.', code: 'forbidden' }, 403);
    if (isCourseAuthoringError(err) || isCourseDeliveryError(err)) return json({ error: err.message, code: err.code }, 409);
    if (err instanceof AcademyError) {
      // The authoring surface is where publishCourse()'s detail (the list of
      // lessons that block publication) belongs, so it is forwarded here.
      return json({ error: err.message, code: err.code, detail: (err as any).detail ?? null }, 409);
    }
    console.error('[api/admin/academy] unhandled', err);
    return json({ error: 'The academy did not answer.', code: 'internal' }, 500);
  }
};
