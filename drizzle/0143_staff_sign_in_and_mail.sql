-- Staff sign-in names and staff mailboxes (owner, 6 December 2026): "all users
-- are getting the mmakf user name, there is no difference between a normal user
-- who can be a learner and an applicant". @mmakf.in names are now for staff,
-- officials, instructors and coaches only, on their department's domain
-- (ravi.kumar@coach.mmakf.in); each is a real mailbox, and the super
-- administrator sees all of the mail activity.
-- src/db/sign-in-ids.ts, src/db/staff-mail.ts. Adds tables and indexes only.

-- A sign-in name an account no longer carries. It still signs that account in,
-- so nobody is locked out, and the unique index keeps it from ever being given
-- to anybody else.
CREATE TABLE IF NOT EXISTS sign_in_aliases (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  address text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sign_in_aliases_address_uk ON sign_in_aliases (lower(address));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sign_in_aliases_user_idx ON sign_in_aliases (user_id);
--> statement-breakpoint
-- Signing in with a phone number. persons.phone is kept as it was typed
-- (+91 98765 43210, 09876543210, 9876543210), so its last ten digits are indexed.
CREATE INDEX IF NOT EXISTS persons_phone_last10_idx ON persons (right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS staff_mailboxes (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  address text NOT NULL,
  provider text NOT NULL,
  secret_sealed text,
  status text NOT NULL DEFAULT 'connected',
  last_error text,
  connected_by_user_id integer REFERENCES users(id),
  connected_at timestamptz,
  checked_at timestamptz,
  last_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS staff_mailboxes_user_uk ON staff_mailboxes (user_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS staff_mailboxes_address_uk ON staff_mailboxes (lower(address));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS staff_mail_messages (
  id serial PRIMARY KEY,
  sender_user_id integer NOT NULL REFERENCES users(id),
  from_address text NOT NULL,
  to_addresses jsonb NOT NULL,
  cc_addresses jsonb NOT NULL DEFAULT '[]'::jsonb,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL,
  error text,
  provider_message_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS staff_mail_messages_sender_idx ON staff_mail_messages (sender_user_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS staff_mail_messages_created_idx ON staff_mail_messages (created_at);
