-- National Karate League, phase A (owner's brief, 22 November 2026;
-- docs/NKL-IMPLEMENTATION-PLAN.md). The NKL is a SERIES of competition events
-- on the existing competition tables, not a second system. This adds:
--   · series, edition, deadlines and fact status on competition_events
--   · versioned participation policies and their recorded acceptance
--   · the withdrawal and athlete substitution workflow
--   · the weigh-in log, scales and weigh-in exceptions
--   · delegations and their members
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS series_code text;
--> statement-breakpoint
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS edition_label text;
--> statement-breakpoint
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS withdrawal_deadline_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS substitution_deadline_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS substitution_after_draw text NOT NULL DEFAULT 'directorate';
--> statement-breakpoint
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS policy_code text;
--> statement-breakpoint
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS fact_status jsonb;
--> statement-breakpoint
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS weight_tolerance_grams integer;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS competition_events_series_idx ON competition_events (series_code, starts_on);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS competition_policies (
  id serial PRIMARY KEY,
  code text NOT NULL,
  version text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  approved_by_user_id integer,
  approved_at timestamp with time zone,
  approval_note text,
  created_by_user_id integer,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS competition_policies_uk ON competition_policies (code, version);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS delegations (
  id serial PRIMARY KEY,
  code text NOT NULL,
  event_id integer NOT NULL REFERENCES competition_events(id),
  name text NOT NULL,
  organisation_kind text NOT NULL,
  dojo_id integer REFERENCES dojos(id),
  state_unit_id integer REFERENCES state_units(id),
  district_unit_id integer REFERENCES district_units(id),
  manager_user_id integer,
  manager_person_id integer REFERENCES persons(id),
  status text NOT NULL DEFAULT 'draft',
  contact_phone text,
  contact_email text,
  travel jsonb,
  notes text,
  decided_by_user_id integer,
  decided_at timestamp with time zone,
  decision_note text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS delegations_code_uk ON delegations (code);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS delegations_event_idx ON delegations (event_id, status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS delegation_members (
  id serial PRIMARY KEY,
  delegation_id integer NOT NULL REFERENCES delegations(id),
  person_id integer NOT NULL REFERENCES persons(id),
  role text NOT NULL,
  added_by_user_id integer,
  added_at timestamp with time zone NOT NULL DEFAULT now(),
  removed_at timestamp with time zone,
  removed_reason text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS delegation_members_uk ON delegation_members (delegation_id, person_id, role) WHERE removed_at IS NULL;
--> statement-breakpoint
ALTER TABLE event_entries ADD COLUMN IF NOT EXISTS delegation_id integer REFERENCES delegations(id);
--> statement-breakpoint
ALTER TABLE event_entries ADD COLUMN IF NOT EXISTS replaces_entry_id integer;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS policy_acceptances (
  id serial PRIMARY KEY,
  policy_id integer NOT NULL REFERENCES competition_policies(id),
  event_id integer REFERENCES competition_events(id),
  user_id integer,
  person_id integer REFERENCES persons(id),
  delegation_id integer REFERENCES delegations(id),
  accepted_name text NOT NULL,
  acting_as text NOT NULL DEFAULT 'self',
  ip_hash text,
  accepted_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS policy_acceptances_event_idx ON policy_acceptances (event_id, person_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS entry_withdrawals (
  id serial PRIMARY KEY,
  ref text NOT NULL,
  event_id integer NOT NULL REFERENCES competition_events(id),
  entry_id integer NOT NULL REFERENCES event_entries(id),
  member_person_id integer REFERENCES persons(id),
  status text NOT NULL,
  reason text NOT NULL,
  evidence jsonb,
  requested_by_user_id integer,
  requested_at timestamp with time zone NOT NULL DEFAULT now(),
  withdrawal_deadline_met boolean,
  phase text NOT NULL,
  replacement_person_id integer REFERENCES persons(id),
  replacement_eligibility jsonb,
  replacement_entry_id integer REFERENCES event_entries(id),
  fee_difference_paise integer NOT NULL DEFAULT 0,
  refund_basis text,
  refund_amount_paise integer,
  decided_by_user_id integer,
  decided_at timestamp with time zone,
  decision_note text,
  closed_at timestamp with time zone,
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS entry_withdrawals_ref_uk ON entry_withdrawals (ref);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS entry_withdrawals_event_idx ON entry_withdrawals (event_id, status);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS entry_withdrawals_open_uk ON entry_withdrawals (entry_id, coalesce(member_person_id, 0))
  WHERE status IN ('withdrawal_requested', 'under_review', 'replacement_requested', 'replacement_pending_verification');
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS weigh_in_scales (
  id serial PRIMARY KEY,
  event_id integer NOT NULL REFERENCES competition_events(id),
  code text NOT NULL,
  label text NOT NULL,
  calibrated_on date,
  certificate_ref text,
  check_weight_grams integer,
  check_reading_grams integer,
  checked_by_person_id integer REFERENCES persons(id),
  created_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS weigh_in_scales_uk ON weigh_in_scales (event_id, code);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS weigh_in_records (
  id serial PRIMARY KEY,
  event_id integer NOT NULL REFERENCES competition_events(id),
  entry_id integer NOT NULL REFERENCES event_entries(id),
  kind text NOT NULL,
  grams integer NOT NULL,
  scale_code text,
  tolerance_grams integer NOT NULL DEFAULT 0,
  outcome text NOT NULL,
  attempt integer NOT NULL DEFAULT 1,
  operator_person_id integer REFERENCES persons(id),
  operator_user_id integer,
  corrects_record_id integer REFERENCES weigh_in_records(id),
  correction_reason text,
  recorded_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS weigh_in_records_entry_idx ON weigh_in_records (entry_id, recorded_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS weigh_in_exceptions (
  id serial PRIMARY KEY,
  event_id integer NOT NULL REFERENCES competition_events(id),
  entry_id integer NOT NULL REFERENCES event_entries(id),
  reason text NOT NULL,
  requested_by_user_id integer,
  requested_at timestamp with time zone NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending',
  decided_by_user_id integer,
  decided_at timestamp with time zone,
  decision_note text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS weigh_in_exceptions_entry_idx ON weigh_in_exceptions (entry_id, status);
