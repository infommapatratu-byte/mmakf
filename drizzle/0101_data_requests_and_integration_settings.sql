-- Two tables for the Meta app readiness work (owner's brief, 24 November 2026).
--
-- integration_settings: the API credentials the office enters at
-- /admin/integrations, the WhatsApp Cloud API first ("create [a] section of
-- api and all to put from the portal"). Every value is stored ENCRYPTED
-- (AES-256-GCM, src/db/integration-settings.ts) under a key that lives only in
-- the deployment's environment, never in the database, so a copy of the
-- database alone does not give anyone the federation's tokens. Secret values
-- are never read back to a page.
--
-- data_requests: requests to delete an account or personal data, to correct
-- it or to restrict its use, made at www.mmakf.in/data-deletion, and the
-- office's handling of each: the identity check, the decision, the records
-- kept back and why, and completion (src/db/data-requests.ts). Nothing here
-- deletes anything by itself; the office carries each step out with the tools
-- that already exist and records it.
--
-- Additive only: two new tables and an index. 0102 locks both down like every
-- table.
CREATE TABLE IF NOT EXISTS integration_settings (
  key text PRIMARY KEY,
  value_encrypted text NOT NULL,
  updated_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  updated_by_label text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS data_requests (
  id serial PRIMARY KEY,
  ref text NOT NULL UNIQUE,
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'received',
  requester_name text NOT NULL,
  requester_email text NOT NULL,
  requester_phone text,
  member_ref text,
  acting_for text NOT NULL DEFAULT 'self',
  subject_name text,
  details text,
  access_code_hash text NOT NULL,
  ip_hash text,
  submitted_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  user_id integer REFERENCES users(id) ON DELETE SET NULL,
  person_id integer REFERENCES persons(id) ON DELETE SET NULL,
  email_confirmed_at timestamptz,
  verification_method text,
  verification_note text,
  verified_at timestamptz,
  verified_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  decision text,
  decision_reason text,
  decided_at timestamptz,
  decided_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  retention jsonb NOT NULL DEFAULT '[]'::jsonb,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  completion_note text,
  completed_at timestamptz,
  completed_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS data_requests_status_idx ON data_requests (status, created_at);
