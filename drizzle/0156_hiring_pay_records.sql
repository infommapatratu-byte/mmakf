-- Hiring R2: one person's pay under the terms their post disclosed
-- (src/db/pay-records.ts, src/lib/hiring/terms.ts).
--
-- Owner's specification of 25 December 2026 (Hiring.md, Compensation):
-- "Define task weights, evidence, deadlines, reviewer, partial credit,
-- quality and payout rules in advance. Zero qualifying delivery may mean zero
-- variable incentive. Protect earned wages and statutory rights. For genuine
-- independent contracts disclose milestone fees, acceptance, revisions and
-- settlement. Never erase earned pay. Record blockers, approved time,
-- controllable work, review, appeal and corrections."
--
--   · job_offers.pay_terms: the pay an offer was made on (the figure, its
--     parts, the incentive rules and the milestones), kept with the offer when
--     it is issued and never changed. A person's plans and milestones are
--     copied from it, never from the post as it reads later.
--   · incentive_plans: one person's copy of those incentive rules for one
--     period, fixed before the period starts. Once fixed, its terms never
--     change; once reviewed, what the review found and the pay it settled
--     never change. A person's fixed plans never overlap.
--   · incentive_tasks: a plan's tasks with their weights, evidence and
--     deadlines, then what was delivered, the blockers, whether a shortfall
--     was within the person's control, and the credit and pay it earned.
--   · milestone_records: an independent contractor's milestones, copied from
--     the post's disclosed terms when the contract starts. An accepted
--     milestone stays accepted and earned.
--   · pay_appeals: an appeal against a review or a milestone decision, decided
--     by someone other than the person who made it. One appeal per decision:
--     a plan's review once; a milestone's decision on each delivery once.
--   · pay_corrections: added, never edited or removed, and never negative. A
--     correction can add pay; nothing takes earned pay away. The one thing
--     recorded on one later is its payment, once.
--   · pay_record_events: what happened to each record, in order, for the
--     person and the office alike. Append-only.
--
-- The rules sit in the database as well as in the code, so that no path round
-- the application can rewrite a settled figure. None of these tables can be
-- emptied at a stroke either: a statement that would clear one is refused.

ALTER TABLE "job_offers" ADD COLUMN IF NOT EXISTS "pay_terms" jsonb;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "job_offers_pay_terms_kept"() RETURNS trigger AS $$
BEGIN
  -- Written once, as the offer is made: an offer made with none never gains any later.
  IF NEW."pay_terms" IS DISTINCT FROM OLD."pay_terms" THEN
    RAISE EXCEPTION 'offer_terms: offer % keeps the pay terms it was made on', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "job_offers_pay_terms_kept" ON "job_offers";
--> statement-breakpoint
CREATE TRIGGER "job_offers_pay_terms_kept"
  BEFORE UPDATE OF "pay_terms" ON "job_offers"
  FOR EACH ROW EXECUTE FUNCTION "job_offers_pay_terms_kept"();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "incentive_plans" (
  "id" serial PRIMARY KEY,
  "reference" text NOT NULL,
  "employment_id" integer NOT NULL REFERENCES "employments"("id"),
  "vacancy_id" integer REFERENCES "vacancies"("id"),
  "title" text NOT NULL,
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "currency" text NOT NULL,
  "variable_max_minor" bigint NOT NULL,
  "reviewer_label" text NOT NULL,
  "partly_percent" integer NOT NULL,
  "late_percent" integer NOT NULL,
  "payout_rule" text NOT NULL,
  "pay_within_days" integer NOT NULL,
  "appeal_days" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'draft',
  "fixed_at" timestamp with time zone,
  "fixed_by_user_id" integer,
  "fixed_by_label" text,
  "reviewed_at" timestamp with time zone,
  "reviewed_by_user_id" integer,
  "reviewed_by_label" text,
  "review_note" text,
  "earned_minor" bigint,
  "approved_minutes" integer,
  "warnings" jsonb,
  "appeal_by" date,
  "pay_by" date,
  "paid_on" date,
  "paid_reference" text,
  "paid_by_user_id" integer,
  "withdrawn_reason" text,
  "created_by_user_id" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "incentive_plans_status_ck" CHECK ("status" IN ('draft', 'fixed', 'reviewed', 'paid', 'withdrawn')),
  CONSTRAINT "incentive_plans_period_ck" CHECK ("period_end" >= "period_start"),
  CONSTRAINT "incentive_plans_currency_ck" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "incentive_plans_max_ck" CHECK ("variable_max_minor" > 0),
  CONSTRAINT "incentive_plans_percent_ck" CHECK ("partly_percent" BETWEEN 0 AND 100 AND "late_percent" BETWEEN 0 AND 100),
  CONSTRAINT "incentive_plans_days_ck" CHECK ("pay_within_days" BETWEEN 1 AND 90 AND "appeal_days" BETWEEN 7 AND 60),
  CONSTRAINT "incentive_plans_fixed_ck" CHECK ("status" IN ('draft', 'withdrawn') OR "fixed_at" IS NOT NULL),
  CONSTRAINT "incentive_plans_reviewed_ck" CHECK ("status" NOT IN ('reviewed', 'paid') OR ("reviewed_at" IS NOT NULL AND "earned_minor" IS NOT NULL AND "appeal_by" IS NOT NULL AND "pay_by" IS NOT NULL)),
  CONSTRAINT "incentive_plans_earned_ck" CHECK ("earned_minor" IS NULL OR ("earned_minor" >= 0 AND "earned_minor" <= "variable_max_minor")),
  CONSTRAINT "incentive_plans_paid_ck" CHECK ("status" <> 'paid' OR ("paid_on" IS NOT NULL AND "paid_reference" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "incentive_plans_reference_uk" ON "incentive_plans" ("reference");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incentive_plans_employment_idx" ON "incentive_plans" ("employment_id", "period_start");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incentive_plans_status_idx" ON "incentive_plans" ("status", "period_end");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "incentive_tasks" (
  "id" serial PRIMARY KEY,
  "plan_id" integer NOT NULL REFERENCES "incentive_plans"("id"),
  "position" integer NOT NULL DEFAULT 0,
  "title" text NOT NULL,
  "weight" integer NOT NULL,
  "evidence" text NOT NULL,
  "credit_rule" text NOT NULL,
  "deadline" date NOT NULL,
  "deadline_words" text,
  "task_id" integer REFERENCES "tasks"("id"),
  "delivered_percent" integer,
  "delivered_on" date,
  "quality" text,
  "blocked_days" integer NOT NULL DEFAULT 0,
  "blocker_note" text,
  "controllable" boolean,
  "evidence_note" text,
  "result_note" text,
  "recorded_by_user_id" integer,
  "recorded_by_label" text,
  "recorded_at" timestamp with time zone,
  "credit_bp" integer,
  "earned_minor" bigint,
  "credit_reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "incentive_tasks_weight_ck" CHECK ("weight" BETWEEN 1 AND 100),
  CONSTRAINT "incentive_tasks_credit_rule_ck" CHECK ("credit_rule" IN ('none', 'proportional')),
  CONSTRAINT "incentive_tasks_delivered_ck" CHECK ("delivered_percent" IS NULL OR "delivered_percent" BETWEEN 0 AND 100),
  CONSTRAINT "incentive_tasks_quality_ck" CHECK ("quality" IS NULL OR "quality" IN ('meets', 'partly', 'fails')),
  CONSTRAINT "incentive_tasks_blocked_ck" CHECK ("blocked_days" BETWEEN 0 AND 366 AND ("blocked_days" = 0 OR "blocker_note" IS NOT NULL)),
  CONSTRAINT "incentive_tasks_credit_ck" CHECK ("credit_bp" IS NULL OR "credit_bp" BETWEEN 0 AND 10000),
  CONSTRAINT "incentive_tasks_earned_ck" CHECK ("earned_minor" IS NULL OR "earned_minor" >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incentive_tasks_plan_idx" ON "incentive_tasks" ("plan_id", "position");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "milestone_records" (
  "id" serial PRIMARY KEY,
  "employment_id" integer NOT NULL REFERENCES "employments"("id"),
  "vacancy_id" integer REFERENCES "vacancies"("id"),
  "position" integer NOT NULL DEFAULT 0,
  "title" text NOT NULL,
  "fee_minor" bigint NOT NULL,
  "currency" text NOT NULL,
  "acceptance" text NOT NULL,
  "revisions_included" integer NOT NULL,
  "review_days" integer NOT NULL,
  "pay_within_days" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'open',
  "submissions" integer NOT NULL DEFAULT 0,
  "revisions_used" integer NOT NULL DEFAULT 0,
  "submitted_on" date,
  "review_by" date,
  "decided_at" timestamp with time zone,
  "decided_by_user_id" integer,
  "decided_by_label" text,
  "decision_note" text,
  "accepted_on" date,
  "pay_by" date,
  "settled_on" date,
  "settled_reference" text,
  "settled_by_user_id" integer,
  "cancelled_reason" text,
  "created_by_user_id" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "milestone_records_status_ck" CHECK ("status" IN ('open', 'submitted', 'revision', 'declined', 'accepted', 'settled', 'cancelled')),
  CONSTRAINT "milestone_records_fee_ck" CHECK ("fee_minor" > 0),
  CONSTRAINT "milestone_records_currency_ck" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "milestone_records_terms_ck" CHECK ("revisions_included" BETWEEN 0 AND 10 AND "review_days" BETWEEN 1 AND 60 AND "pay_within_days" BETWEEN 1 AND 90),
  CONSTRAINT "milestone_records_revisions_ck" CHECK ("revisions_used" BETWEEN 0 AND "revisions_included"),
  CONSTRAINT "milestone_records_accepted_ck" CHECK ("status" NOT IN ('accepted', 'settled') OR ("accepted_on" IS NOT NULL AND "pay_by" IS NOT NULL)),
  CONSTRAINT "milestone_records_settled_ck" CHECK ("status" <> 'settled' OR ("settled_on" IS NOT NULL AND "settled_reference" IS NOT NULL)),
  CONSTRAINT "milestone_records_cancelled_ck" CHECK ("status" <> 'cancelled' OR "cancelled_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "milestone_records_employment_position_uk" ON "milestone_records" ("employment_id", "position");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "milestone_records_status_idx" ON "milestone_records" ("status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pay_appeals" (
  "id" serial PRIMARY KEY,
  "subject" text NOT NULL,
  "subject_id" integer NOT NULL,
  "employment_id" integer NOT NULL REFERENCES "employments"("id"),
  "grounds" text NOT NULL,
  "raised_on" date NOT NULL,
  "raised_by_user_id" integer,
  "raised_by_label" text NOT NULL,
  "decision_round" integer NOT NULL DEFAULT 1,
  "against_user_id" integer,
  "against_label" text,
  "status" text NOT NULL DEFAULT 'open',
  "decided_at" timestamp with time zone,
  "decided_by_user_id" integer,
  "decided_by_label" text,
  "decision_note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "pay_appeals_subject_ck" CHECK ("subject" IN ('incentive_plan', 'milestone')),
  CONSTRAINT "pay_appeals_status_ck" CHECK ("status" IN ('open', 'upheld', 'dismissed')),
  CONSTRAINT "pay_appeals_decided_ck" CHECK (("status" = 'open') = ("decided_at" IS NULL) AND ("status" = 'open' OR "decision_note" IS NOT NULL)),
  CONSTRAINT "pay_appeals_round_ck" CHECK ("decision_round" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pay_appeals_open_uk" ON "pay_appeals" ("subject", "subject_id") WHERE "status" = 'open';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pay_appeals_decision_uk" ON "pay_appeals" ("subject", "subject_id", "decision_round");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pay_appeals_employment_idx" ON "pay_appeals" ("employment_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pay_corrections" (
  "id" serial PRIMARY KEY,
  "subject" text NOT NULL,
  "subject_id" integer NOT NULL,
  "employment_id" integer NOT NULL REFERENCES "employments"("id"),
  "amount_minor" bigint NOT NULL,
  "currency" text NOT NULL,
  "reason" text NOT NULL,
  "appeal_id" integer REFERENCES "pay_appeals"("id"),
  "made_by_user_id" integer,
  "made_by_label" text NOT NULL,
  "made_on" date NOT NULL DEFAULT (((now() AT TIME ZONE 'UTC') + interval '5 hours 30 minutes')::date),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "paid_on" date,
  "paid_reference" text,
  "paid_by_user_id" integer,
  CONSTRAINT "pay_corrections_subject_ck" CHECK ("subject" IN ('incentive_plan', 'milestone')),
  CONSTRAINT "pay_corrections_amount_ck" CHECK ("amount_minor" >= 0),
  CONSTRAINT "pay_corrections_currency_ck" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "pay_corrections_paid_ck" CHECK (("paid_on" IS NULL) = ("paid_reference" IS NULL) AND ("paid_on" IS NULL OR "amount_minor" > 0))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pay_corrections_subject_idx" ON "pay_corrections" ("subject", "subject_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pay_corrections_appeal_uk" ON "pay_corrections" ("appeal_id") WHERE "appeal_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pay_record_events" (
  "id" serial PRIMARY KEY,
  "employment_id" integer NOT NULL REFERENCES "employments"("id"),
  "subject" text NOT NULL,
  "subject_id" integer NOT NULL,
  "kind" text NOT NULL,
  "note" text,
  "amount_minor" bigint,
  "actor_user_id" integer,
  "actor_label" text NOT NULL,
  "at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pay_record_events_subject_idx" ON "pay_record_events" ("subject", "subject_id", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pay_record_events_employment_idx" ON "pay_record_events" ("employment_id", "id");
--> statement-breakpoint
-- A PLAN'S LIFE. Draft, then fixed before its period starts, then reviewed
-- once, then paid. A fixed plan's terms never change; a review's findings and
-- the pay it settled never change; a plan that left draft is never deleted.
-- A plan written in already fixed (a restore loads plans that way) is held to
-- the same rule as one fixed here: no two of a person's plans share a day.
CREATE OR REPLACE FUNCTION "incentive_plans_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'draft' THEN
      RAISE EXCEPTION 'plan_kept: plan % is %, and is kept', OLD."id", OLD."status" USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" IN ('fixed', 'reviewed', 'paid') THEN
      PERFORM 1 FROM "employments" e WHERE e."id" = NEW."employment_id" FOR NO KEY UPDATE;
      IF EXISTS (
        SELECT 1 FROM "incentive_plans" p
        WHERE p."employment_id" = NEW."employment_id" AND p."id" <> NEW."id"
          AND p."status" IN ('fixed', 'reviewed', 'paid')
          AND p."period_start" <= NEW."period_end" AND NEW."period_start" <= p."period_end"
      ) THEN
        RAISE EXCEPTION 'plan_overlap: employment % already has a plan covering part of % to %', NEW."employment_id", NEW."period_start", NEW."period_end"
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" THEN
    RAISE EXCEPTION 'plan_kept: plan % keeps its number', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'withdrawn' THEN
    RAISE EXCEPTION 'plan_kept: plan % is withdrawn, and is kept as it was', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'draft' AND NEW."status" IN ('fixed', 'withdrawn'))
    OR (OLD."status" = 'fixed' AND NEW."status" IN ('reviewed', 'withdrawn'))
    OR (OLD."status" = 'reviewed' AND NEW."status" = 'paid')
  ) THEN
    RAISE EXCEPTION 'plan_status: plan % cannot go from % to %', OLD."id", OLD."status", NEW."status" USING ERRCODE = 'P0001';
  END IF;
  -- A plan with results recorded is under way: what was delivered under it is
  -- reviewed and paid, never withdrawn (results are recorded once its period starts).
  IF OLD."status" = 'fixed' AND NEW."status" = 'withdrawn' AND EXISTS (
    SELECT 1 FROM "incentive_tasks" t WHERE t."plan_id" = OLD."id" AND t."recorded_at" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'plan_under_way: plan % has results recorded, so it runs to its review', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'draft' AND (
       NEW."employment_id" IS DISTINCT FROM OLD."employment_id" OR NEW."vacancy_id" IS DISTINCT FROM OLD."vacancy_id"
    OR NEW."reference" IS DISTINCT FROM OLD."reference" OR NEW."title" IS DISTINCT FROM OLD."title"
    OR NEW."period_start" IS DISTINCT FROM OLD."period_start" OR NEW."period_end" IS DISTINCT FROM OLD."period_end"
    OR NEW."currency" IS DISTINCT FROM OLD."currency" OR NEW."variable_max_minor" IS DISTINCT FROM OLD."variable_max_minor"
    OR NEW."reviewer_label" IS DISTINCT FROM OLD."reviewer_label" OR NEW."partly_percent" IS DISTINCT FROM OLD."partly_percent"
    OR NEW."late_percent" IS DISTINCT FROM OLD."late_percent" OR NEW."payout_rule" IS DISTINCT FROM OLD."payout_rule"
    OR NEW."pay_within_days" IS DISTINCT FROM OLD."pay_within_days" OR NEW."appeal_days" IS DISTINCT FROM OLD."appeal_days"
    OR NEW."fixed_at" IS DISTINCT FROM OLD."fixed_at" OR NEW."fixed_by_user_id" IS DISTINCT FROM OLD."fixed_by_user_id"
    OR NEW."fixed_by_label" IS DISTINCT FROM OLD."fixed_by_label"
    OR NEW."created_at" IS DISTINCT FROM OLD."created_at" OR NEW."created_by_user_id" IS DISTINCT FROM OLD."created_by_user_id"
  ) THEN
    RAISE EXCEPTION 'plan_fixed: plan % is fixed, and its terms do not change', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" IN ('reviewed', 'paid') AND (
       NEW."earned_minor" IS DISTINCT FROM OLD."earned_minor" OR NEW."reviewed_at" IS DISTINCT FROM OLD."reviewed_at"
    OR NEW."reviewed_by_user_id" IS DISTINCT FROM OLD."reviewed_by_user_id" OR NEW."reviewed_by_label" IS DISTINCT FROM OLD."reviewed_by_label"
    OR NEW."review_note" IS DISTINCT FROM OLD."review_note" OR NEW."approved_minutes" IS DISTINCT FROM OLD."approved_minutes"
    OR NEW."warnings" IS DISTINCT FROM OLD."warnings" OR NEW."appeal_by" IS DISTINCT FROM OLD."appeal_by"
    OR NEW."pay_by" IS DISTINCT FROM OLD."pay_by"
  ) THEN
    RAISE EXCEPTION 'plan_settled: plan % is settled; a correction is added beside it instead', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'paid' AND (
       NEW."paid_on" IS DISTINCT FROM OLD."paid_on" OR NEW."paid_reference" IS DISTINCT FROM OLD."paid_reference"
    OR NEW."paid_by_user_id" IS DISTINCT FROM OLD."paid_by_user_id"
  ) THEN
    RAISE EXCEPTION 'plan_paid: plan % is recorded as paid', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'draft' AND NEW."status" = 'fixed' THEN
    -- One plan at a time: the employment's row is locked, so two plans fixed
    -- at once for the same person cannot both pass this check. NO KEY UPDATE
    -- still lets other rows that refer to the employment be written meanwhile.
    PERFORM 1 FROM "employments" e WHERE e."id" = NEW."employment_id" FOR NO KEY UPDATE;
    IF EXISTS (
      SELECT 1 FROM "incentive_plans" p
      WHERE p."employment_id" = NEW."employment_id" AND p."id" <> NEW."id"
        AND p."status" IN ('fixed', 'reviewed', 'paid')
        AND p."period_start" <= NEW."period_end" AND NEW."period_start" <= p."period_end"
    ) THEN
      RAISE EXCEPTION 'plan_overlap: employment % already has a plan covering part of % to %', NEW."employment_id", NEW."period_start", NEW."period_end"
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "incentive_plans_guard" ON "incentive_plans";
--> statement-breakpoint
CREATE TRIGGER "incentive_plans_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "incentive_plans"
  FOR EACH ROW EXECUTE FUNCTION "incentive_plans_guard"();
--> statement-breakpoint
-- A PLAN'S TASKS follow it: added, changed and removed while it is a draft;
-- once fixed, only what happened is recorded (and the link to the task in the
-- work queue that the reviewer reads warnings from); once settled, nothing. A
-- task never moves to another plan. A restore (scripts/backup.mjs) loads each
-- plan before its tasks, so it says so for its own transaction alone, with
-- mmakf.restoring, and may then add the tasks of a plan already fixed.
CREATE OR REPLACE FUNCTION "incentive_tasks_guard"() RETURNS trigger AS $$
DECLARE
  st text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."id" IS DISTINCT FROM OLD."id" OR NEW."plan_id" IS DISTINCT FROM OLD."plan_id") THEN
    RAISE EXCEPTION 'plan_fixed: task % stays on the plan it was made for', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  SELECT p."status" INTO st FROM "incentive_plans" p
  WHERE p."id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."plan_id" ELSE NEW."plan_id" END);
  IF TG_OP IN ('INSERT', 'DELETE') THEN
    IF st IS DISTINCT FROM 'draft' AND NOT (TG_OP = 'INSERT' AND coalesce(current_setting('mmakf.restoring', true), '') = 'on') THEN
      RAISE EXCEPTION 'plan_fixed: tasks are added and removed only while their plan is a draft' USING ERRCODE = 'P0001';
    END IF;
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF st IN ('reviewed', 'paid', 'withdrawn') THEN
    RAISE EXCEPTION 'plan_settled: task % belongs to a % plan', OLD."id", st USING ERRCODE = 'P0001';
  END IF;
  IF st <> 'draft' AND (
       NEW."position" IS DISTINCT FROM OLD."position"
    OR NEW."title" IS DISTINCT FROM OLD."title" OR NEW."weight" IS DISTINCT FROM OLD."weight"
    OR NEW."evidence" IS DISTINCT FROM OLD."evidence" OR NEW."credit_rule" IS DISTINCT FROM OLD."credit_rule"
    OR NEW."deadline" IS DISTINCT FROM OLD."deadline" OR NEW."deadline_words" IS DISTINCT FROM OLD."deadline_words"
  ) THEN
    RAISE EXCEPTION 'plan_fixed: task % belongs to a fixed plan, and its terms do not change', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "incentive_tasks_guard" ON "incentive_tasks";
--> statement-breakpoint
CREATE TRIGGER "incentive_tasks_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "incentive_tasks"
  FOR EACH ROW EXECUTE FUNCTION "incentive_tasks_guard"();
--> statement-breakpoint
-- A MILESTONE'S LIFE. Its terms are the post's as disclosed, copied when the
-- contract starts, and never change. Delivered, then accepted, sent back for
-- a revision (never more than the revisions included) or declined; a
-- declined milestone can still be accepted on appeal. Accepted stays
-- accepted: the fee is earned, and only its payment is recorded after.
CREATE OR REPLACE FUNCTION "milestone_records_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'milestone_kept: milestone % is part of a contract, and is kept', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."employment_id" IS DISTINCT FROM OLD."employment_id" OR NEW."vacancy_id" IS DISTINCT FROM OLD."vacancy_id"
    OR NEW."position" IS DISTINCT FROM OLD."position" OR NEW."title" IS DISTINCT FROM OLD."title"
    OR NEW."fee_minor" IS DISTINCT FROM OLD."fee_minor" OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."acceptance" IS DISTINCT FROM OLD."acceptance" OR NEW."revisions_included" IS DISTINCT FROM OLD."revisions_included"
    OR NEW."review_days" IS DISTINCT FROM OLD."review_days" OR NEW."pay_within_days" IS DISTINCT FROM OLD."pay_within_days"
    OR NEW."created_at" IS DISTINCT FROM OLD."created_at" OR NEW."created_by_user_id" IS DISTINCT FROM OLD."created_by_user_id"
  THEN
    RAISE EXCEPTION 'milestone_terms: milestone % keeps the terms it was agreed on', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'cancelled' THEN
    RAISE EXCEPTION 'milestone_kept: milestone % is cancelled, and is kept as it was', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'open' AND NEW."status" IN ('submitted', 'cancelled'))
    OR (OLD."status" = 'submitted' AND NEW."status" IN ('accepted', 'revision', 'declined'))
    OR (OLD."status" = 'revision' AND NEW."status" IN ('submitted', 'accepted'))
    OR (OLD."status" = 'declined' AND NEW."status" = 'accepted')
    OR (OLD."status" = 'accepted' AND NEW."status" = 'settled')
  ) THEN
    RAISE EXCEPTION 'milestone_status: milestone % cannot go from % to %', OLD."id", OLD."status", NEW."status" USING ERRCODE = 'P0001';
  END IF;
  -- Each delivery is counted as it is made, and each revision as it is asked
  -- for: by one, then, and at no other time. An appeal is about one decision,
  -- found by that count.
  IF NEW."submissions" IS DISTINCT FROM OLD."submissions" + (CASE WHEN NEW."status" = 'submitted' AND OLD."status" <> 'submitted' THEN 1 ELSE 0 END)
    OR NEW."revisions_used" IS DISTINCT FROM OLD."revisions_used" + (CASE WHEN NEW."status" = 'revision' AND OLD."status" <> 'revision' THEN 1 ELSE 0 END)
  THEN
    RAISE EXCEPTION 'milestone_history: milestone % counts each delivery and each revision once, as it happens', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" IN ('accepted', 'settled') AND (
       NEW."accepted_on" IS DISTINCT FROM OLD."accepted_on" OR NEW."pay_by" IS DISTINCT FROM OLD."pay_by"
    OR NEW."decided_at" IS DISTINCT FROM OLD."decided_at" OR NEW."decided_by_user_id" IS DISTINCT FROM OLD."decided_by_user_id"
    OR NEW."decided_by_label" IS DISTINCT FROM OLD."decided_by_label" OR NEW."decision_note" IS DISTINCT FROM OLD."decision_note"
    OR NEW."submitted_on" IS DISTINCT FROM OLD."submitted_on" OR NEW."review_by" IS DISTINCT FROM OLD."review_by"
    OR NEW."submissions" IS DISTINCT FROM OLD."submissions" OR NEW."revisions_used" IS DISTINCT FROM OLD."revisions_used"
  ) THEN
    RAISE EXCEPTION 'milestone_earned: milestone % is accepted, and its fee is earned', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'settled' AND (
       NEW."settled_on" IS DISTINCT FROM OLD."settled_on" OR NEW."settled_reference" IS DISTINCT FROM OLD."settled_reference"
    OR NEW."settled_by_user_id" IS DISTINCT FROM OLD."settled_by_user_id"
  ) THEN
    RAISE EXCEPTION 'milestone_settled: milestone % is recorded as paid', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "milestone_records_guard" ON "milestone_records";
--> statement-breakpoint
CREATE TRIGGER "milestone_records_guard"
  BEFORE UPDATE OR DELETE ON "milestone_records"
  FOR EACH ROW EXECUTE FUNCTION "milestone_records_guard"();
--> statement-breakpoint
-- AN APPEAL is kept as raised; once decided, the decision is kept as made.
CREATE OR REPLACE FUNCTION "pay_appeals_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'appeal_kept: appeal % is kept', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."subject" IS DISTINCT FROM OLD."subject" OR NEW."subject_id" IS DISTINCT FROM OLD."subject_id"
    OR NEW."decision_round" IS DISTINCT FROM OLD."decision_round" OR NEW."against_user_id" IS DISTINCT FROM OLD."against_user_id"
    OR NEW."against_label" IS DISTINCT FROM OLD."against_label"
    OR NEW."employment_id" IS DISTINCT FROM OLD."employment_id" OR NEW."grounds" IS DISTINCT FROM OLD."grounds"
    OR NEW."raised_on" IS DISTINCT FROM OLD."raised_on" OR NEW."raised_by_user_id" IS DISTINCT FROM OLD."raised_by_user_id"
    OR NEW."raised_by_label" IS DISTINCT FROM OLD."raised_by_label" OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
  THEN
    RAISE EXCEPTION 'appeal_kept: appeal % is kept as it was raised', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'open' THEN
    RAISE EXCEPTION 'appeal_decided: appeal % is decided', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "pay_appeals_guard" ON "pay_appeals";
--> statement-breakpoint
CREATE TRIGGER "pay_appeals_guard"
  BEFORE UPDATE OR DELETE ON "pay_appeals"
  FOR EACH ROW EXECUTE FUNCTION "pay_appeals_guard"();
--> statement-breakpoint
-- EVENTS are added, never edited and never removed. So are CORRECTIONS, except
-- that a correction's payment is recorded on it once, as payroll reports it.
CREATE OR REPLACE FUNCTION "pay_records_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append_only: % rows are added, never changed or removed', TG_TABLE_NAME USING ERRCODE = 'P0001';
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "pay_corrections_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'append_only: pay_corrections rows are added, never changed or removed' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."id", NEW."subject", NEW."subject_id", NEW."employment_id", NEW."amount_minor", NEW."currency", NEW."reason", NEW."appeal_id", NEW."made_by_user_id", NEW."made_by_label", NEW."made_on", NEW."created_at")
     IS DISTINCT FROM (OLD."id", OLD."subject", OLD."subject_id", OLD."employment_id", OLD."amount_minor", OLD."currency", OLD."reason", OLD."appeal_id", OLD."made_by_user_id", OLD."made_by_label", OLD."made_on", OLD."created_at") THEN
    RAISE EXCEPTION 'append_only: a correction is never changed; add another' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."paid_on" IS NOT NULL AND (NEW."paid_on", NEW."paid_reference", NEW."paid_by_user_id") IS DISTINCT FROM (OLD."paid_on", OLD."paid_reference", OLD."paid_by_user_id") THEN
    RAISE EXCEPTION 'correction_paid: a correction''s payment is recorded once' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "pay_corrections_append_only" ON "pay_corrections";
--> statement-breakpoint
DROP TRIGGER IF EXISTS "pay_corrections_guard" ON "pay_corrections";
--> statement-breakpoint
CREATE TRIGGER "pay_corrections_guard"
  BEFORE UPDATE OR DELETE ON "pay_corrections"
  FOR EACH ROW EXECUTE FUNCTION "pay_corrections_guard"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "pay_record_events_append_only" ON "pay_record_events";
--> statement-breakpoint
CREATE TRIGGER "pay_record_events_append_only"
  BEFORE UPDATE OR DELETE ON "pay_record_events"
  FOR EACH ROW EXECUTE FUNCTION "pay_records_append_only"();
--> statement-breakpoint
-- A row-by-row guard does not see a statement that empties a whole table, so
-- each table also refuses that, as gsec_audit does (0147). It covers a
-- cascade from a parent table too.
DROP TRIGGER IF EXISTS "incentive_plans_no_empty" ON "incentive_plans";
--> statement-breakpoint
CREATE TRIGGER "incentive_plans_no_empty" BEFORE TRUNCATE ON "incentive_plans" FOR EACH STATEMENT EXECUTE FUNCTION "pay_records_append_only"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "incentive_tasks_no_empty" ON "incentive_tasks";
--> statement-breakpoint
CREATE TRIGGER "incentive_tasks_no_empty" BEFORE TRUNCATE ON "incentive_tasks" FOR EACH STATEMENT EXECUTE FUNCTION "pay_records_append_only"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "milestone_records_no_empty" ON "milestone_records";
--> statement-breakpoint
CREATE TRIGGER "milestone_records_no_empty" BEFORE TRUNCATE ON "milestone_records" FOR EACH STATEMENT EXECUTE FUNCTION "pay_records_append_only"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "pay_appeals_no_empty" ON "pay_appeals";
--> statement-breakpoint
CREATE TRIGGER "pay_appeals_no_empty" BEFORE TRUNCATE ON "pay_appeals" FOR EACH STATEMENT EXECUTE FUNCTION "pay_records_append_only"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "pay_corrections_no_empty" ON "pay_corrections";
--> statement-breakpoint
CREATE TRIGGER "pay_corrections_no_empty" BEFORE TRUNCATE ON "pay_corrections" FOR EACH STATEMENT EXECUTE FUNCTION "pay_records_append_only"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "pay_record_events_no_empty" ON "pay_record_events";
--> statement-breakpoint
CREATE TRIGGER "pay_record_events_no_empty" BEFORE TRUNCATE ON "pay_record_events" FOR EACH STATEMENT EXECUTE FUNCTION "pay_records_append_only"();
