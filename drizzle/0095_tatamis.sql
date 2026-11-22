-- Tatamis (competition areas) of an event: the registry the schedule engine,
-- the Tatami OS screen and the control room work from (docs/MASTER-TRACKER.md
-- SCH-01, TAT-01, TAT-02). A bout's `matches.mat` holds the tatami's code.
CREATE TABLE IF NOT EXISTS tatamis (
  id serial PRIMARY KEY,
  event_id integer NOT NULL REFERENCES competition_events(id),
  code text NOT NULL,
  name text NOT NULL,
  location text,
  status text NOT NULL DEFAULT 'active',
  status_reason text,
  operator_user_id integer,
  equipment text,
  medical_contact text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS tatamis_event_code_uk ON tatamis (event_id, code);
