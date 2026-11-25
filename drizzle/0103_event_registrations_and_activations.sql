-- Open registration for every kind of event, and offers the office switches on
-- for everyone, one region or one account (owner, 25 November 2026).
--
-- "We will also accept applications from under-12 categories ... technicals,
-- coaches, judges and referees, delegation, qualification ... many are also
-- non-members ... seminar, camp, training session, Dan training ... it should
-- not charge any fee for being a member of any federation."
--
-- event_registrations: one person's registration for one event, in one role
-- (participant, coach, referee, judge, technical official, team manager,
-- medical). Members are linked to their record; non-members register with
-- their own details and are never made to buy a membership to take part.
-- event_registration_settings: the office's settings for an event's
-- registration (who may register, places, fee, ages). activations: an offer or
-- feature switched on for everyone, a state, or one account
-- (src/db/activations.ts).
--
-- Additive only. ALTER TYPE ... ADD VALUE is allowed inside a transaction on
-- PostgreSQL 12 and later (see 0006); nothing here uses the new values.
ALTER TYPE "event_kind" ADD VALUE IF NOT EXISTS 'training_session';
--> statement-breakpoint
ALTER TYPE "event_kind" ADD VALUE IF NOT EXISTS 'dan_training';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS event_registration_settings (
  event_id integer PRIMARY KEY REFERENCES competition_events(id) ON DELETE CASCADE,
  open boolean NOT NULL DEFAULT true,
  roles jsonb NOT NULL DEFAULT '[]'::jsonb,
  capacity integer,
  fee_code text,
  min_age integer,
  max_age integer,
  members_only boolean NOT NULL DEFAULT false,
  note text,
  updated_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS event_registrations (
  id serial PRIMARY KEY,
  ref text NOT NULL UNIQUE,
  event_id integer NOT NULL REFERENCES competition_events(id),
  role text NOT NULL,
  status text NOT NULL DEFAULT 'submitted',
  person_id integer REFERENCES persons(id) ON DELETE SET NULL,
  member_ref text,
  full_name text NOT NULL,
  dob date,
  gender text,
  phone text,
  email text,
  academy text,
  city text,
  state text,
  country text,
  grade text,
  qualification text,
  guardian_name text,
  guardian_phone text,
  guardian_consent boolean NOT NULL DEFAULT false,
  notes text,
  ip_hash text,
  submitted_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  decided_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS event_registrations_event_idx ON event_registrations (event_id, status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS activations (
  id serial PRIMARY KEY,
  feature text NOT NULL,
  scope text NOT NULL,
  state_unit_id integer REFERENCES state_units(id),
  user_id integer REFERENCES users(id),
  active boolean NOT NULL DEFAULT true,
  note text,
  created_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_by_user_id integer REFERENCES users(id) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS activations_feature_idx ON activations (feature, active);
