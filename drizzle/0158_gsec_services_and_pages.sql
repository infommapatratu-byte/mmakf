-- KIN Global Security, public release part 1 (src/db/gsec-public.ts; records
-- kept privately, docs/security D-015). Two tables, their indexes and their
-- guard triggers.
--
--   gsec_service_availability  where each catalogued service stands in each
--                              place, as a history: rows are only added, and
--                              the row with the highest id for a service and
--                              place is its status. No row may say Available
--                              until the compliance records it depends on
--                              exist: the guard below refuses it, and the
--                              compliance release replaces that guard.
--   gsec_content_approvals     a director's approval of the exact text of one
--                              public page (the SHA-256 of its words). At most
--                              one approval per page is in force; changed text
--                              is not public until it is approved again. An
--                              approval is never removed: it is withdrawn,
--                              once, saying who withdrew it and why.
CREATE TABLE IF NOT EXISTS gsec_service_availability (
  id serial PRIMARY KEY,
  service_code text NOT NULL,
  country text NOT NULL DEFAULT 'IN',
  region text,
  status text NOT NULL,
  reason text NOT NULL,
  authority text,
  application_ref text,
  set_by_user_id integer REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gsec_service_availability_status_ck CHECK (status IN ('research', 'planned', 'under_development', 'partner_onboarding', 'awaiting_authorisation', 'available', 'temporarily_unavailable', 'expired', 'suspended', 'discontinued')),
  CONSTRAINT gsec_service_availability_code_ck CHECK (service_code ~ '^[A-Z]{3}-[A-Z0-9-]{2,40}$'),
  CONSTRAINT gsec_service_availability_country_ck CHECK (country ~ '^[A-Z]{2}$'),
  CONSTRAINT gsec_service_availability_region_ck CHECK (region IS NULL OR region ~ '^[A-Z0-9]{1,3}$'),
  CONSTRAINT gsec_service_availability_reason_ck CHECK (length(btrim(reason)) >= 5),
  CONSTRAINT gsec_service_availability_authority_ck CHECK (status <> 'awaiting_authorisation' OR (length(btrim(coalesce(authority, ''))) >= 3 AND length(btrim(coalesce(application_ref, ''))) >= 3))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsec_service_availability_svc_idx ON gsec_service_availability (service_code, country, region, id);
--> statement-breakpoint
-- A status history is only ever added to, and Available is not yet a status
-- anyone can record.
CREATE OR REPLACE FUNCTION gsec_availability_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'available' THEN
      RAISE EXCEPTION 'availability_gate: a service is Available only once its licences, insurance, people and partners are recorded, and the compliance records do not exist yet';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'append_only: gsec_service_availability is a history; a status is changed by adding a row';
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS gsec_availability_kept ON gsec_service_availability;
--> statement-breakpoint
CREATE TRIGGER gsec_availability_kept BEFORE INSERT OR UPDATE OR DELETE ON gsec_service_availability
  FOR EACH ROW EXECUTE FUNCTION gsec_availability_guard();
--> statement-breakpoint
DROP TRIGGER IF EXISTS gsec_availability_no_empty ON gsec_service_availability;
--> statement-breakpoint
CREATE TRIGGER gsec_availability_no_empty BEFORE TRUNCATE ON gsec_service_availability
  FOR EACH STATEMENT EXECUTE FUNCTION gsec_availability_guard();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS gsec_content_approvals (
  id serial PRIMARY KEY,
  unit text NOT NULL,
  content_hash text NOT NULL,
  reviewer_staff_id integer NOT NULL REFERENCES gsec_staff(id),
  reviewer_user_id integer NOT NULL REFERENCES users(id),
  reviewer_name text NOT NULL,
  reviewer_qualification text NOT NULL,
  legal_review text,
  approved_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  withdrawn_by_user_id integer REFERENCES users(id),
  withdraw_reason text,
  CONSTRAINT gsec_content_approvals_unit_ck CHECK (unit ~ '^[a-z]+(:[a-z0-9-]+)?$'),
  CONSTRAINT gsec_content_approvals_hash_ck CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT gsec_content_approvals_qualification_ck CHECK (length(btrim(reviewer_qualification)) >= 3),
  CONSTRAINT gsec_content_approvals_withdrawal_ck CHECK (
    (withdrawn_at IS NULL AND withdrawn_by_user_id IS NULL AND withdraw_reason IS NULL)
    OR (withdrawn_at IS NOT NULL AND withdrawn_by_user_id IS NOT NULL AND length(btrim(coalesce(withdraw_reason, ''))) >= 5)
  )
);
--> statement-breakpoint
-- One approval in force per page: withdrawing it takes the page down, whatever older approvals say.
CREATE UNIQUE INDEX IF NOT EXISTS gsec_content_approvals_live_uk ON gsec_content_approvals (unit) WHERE withdrawn_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsec_content_approvals_unit_idx ON gsec_content_approvals (unit, id);
--> statement-breakpoint
-- An approval keeps what was approved, by whom and when. It starts in force;
-- the only change ever made to it is its withdrawal, once. A restore
-- (scripts/backup.mjs, which sets mmakf.restoring for its own transaction) may
-- load approvals already withdrawn, as they were kept: the check above still
-- holds their shape, and a withdrawn approval never makes a page public.
CREATE OR REPLACE FUNCTION gsec_approvals_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (NEW.withdrawn_at IS NOT NULL OR NEW.withdrawn_by_user_id IS NOT NULL OR NEW.withdraw_reason IS NOT NULL)
       AND coalesce(current_setting('mmakf.restoring', true), '') <> 'on' THEN
      RAISE EXCEPTION 'approvals_kept: an approval starts in force';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'approvals_kept: an approval is withdrawn, never removed';
  END IF;
  IF OLD.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'approvals_kept: this approval is already withdrawn';
  END IF;
  IF (to_jsonb(NEW) - 'withdrawn_at' - 'withdrawn_by_user_id' - 'withdraw_reason')
     IS DISTINCT FROM (to_jsonb(OLD) - 'withdrawn_at' - 'withdrawn_by_user_id' - 'withdraw_reason') THEN
    RAISE EXCEPTION 'approvals_kept: what was approved, by whom and when, does not change';
  END IF;
  IF NEW.withdrawn_at IS NULL THEN
    RAISE EXCEPTION 'approvals_kept: the only change to an approval is its withdrawal';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS gsec_approvals_kept ON gsec_content_approvals;
--> statement-breakpoint
CREATE TRIGGER gsec_approvals_kept BEFORE INSERT OR UPDATE OR DELETE ON gsec_content_approvals
  FOR EACH ROW EXECUTE FUNCTION gsec_approvals_guard();
--> statement-breakpoint
DROP TRIGGER IF EXISTS gsec_approvals_no_empty ON gsec_content_approvals;
--> statement-breakpoint
CREATE TRIGGER gsec_approvals_no_empty BEFORE TRUNCATE ON gsec_content_approvals
  FOR EACH STATEMENT EXECUTE FUNCTION gsec_approvals_guard();
