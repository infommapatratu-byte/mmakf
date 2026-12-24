-- KIN Global Security: its own directory of staff, their roles, and a
-- tamper-evident audit (owner's directive, 24 December 2026, Section 22:
-- "Ordinary KIN and MMAKF administrators must not automatically receive
-- security administration permissions"). src/db/gsec.ts, src/lib/gsec/*.
-- Adds tables, indexes and one trigger only.
--
-- Authority here is separate from role_bindings: no federation or KIN role,
-- SUPER_ADMIN included, implies any of it. The first director is enrolled by
-- the owner-run scripts/gsec-bootstrap.ts; after that the directory grants its
-- own roles, each grant audited.
CREATE TABLE IF NOT EXISTS gsec_staff (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  display_name text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_by_user_id integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  offboarded_at timestamptz,
  CONSTRAINT gsec_staff_status_ck CHECK (status IN ('active', 'suspended', 'offboarded'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS gsec_staff_user_uk ON gsec_staff (user_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS gsec_bindings (
  id serial PRIMARY KEY,
  staff_id integer NOT NULL REFERENCES gsec_staff(id),
  role text NOT NULL,
  scope_type text NOT NULL DEFAULT 'global',
  scope_ref text,
  reason text NOT NULL,
  granted_by_user_id integer REFERENCES users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by_user_id integer REFERENCES users(id),
  revoke_reason text,
  CONSTRAINT gsec_bindings_scope_ck CHECK (scope_type IN ('global', 'division', 'case'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsec_bindings_staff_idx ON gsec_bindings (staff_id);
--> statement-breakpoint
-- Append-only. Each row carries the hash of the row before it, so an edit or a
-- removal in the middle breaks the chain where it happened (verifyGsecAudit).
-- detail never holds confidential text: references and field names only.
CREATE TABLE IF NOT EXISTS gsec_audit (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_user_id integer,
  actor_label text NOT NULL,
  action text NOT NULL,
  entity text NOT NULL,
  entity_ref text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash text NOT NULL,
  hash text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS gsec_audit_hash_uk ON gsec_audit (hash);
--> statement-breakpoint
-- One successor per row: two writers racing for the same predecessor cannot fork the chain.
CREATE UNIQUE INDEX IF NOT EXISTS gsec_audit_prev_uk ON gsec_audit (prev_hash);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION gsec_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'gsec_audit is append-only';
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS gsec_audit_no_change ON gsec_audit;
--> statement-breakpoint
CREATE TRIGGER gsec_audit_no_change BEFORE UPDATE OR DELETE ON gsec_audit
  FOR EACH ROW EXECUTE FUNCTION gsec_audit_append_only();
--> statement-breakpoint
-- Emptying the table at once is refused too: an empty chain would verify.
DROP TRIGGER IF EXISTS gsec_audit_no_empty ON gsec_audit;
--> statement-breakpoint
CREATE TRIGGER gsec_audit_no_empty BEFORE TRUNCATE ON gsec_audit
  FOR EACH STATEMENT EXECUTE FUNCTION gsec_audit_append_only();
