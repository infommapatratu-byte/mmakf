-- What the federation office keeps about a member from the paper or Google
-- membership form, beside the register's own columns: the school or college,
-- the parents' names, the emergency number, the address as written, the
-- purpose of joining, and the office's notes (src/db/member-records.ts).
-- A table of its own, not columns on persons, so nothing that reads a person
-- row for another purpose ever carries it; 0100 locks it down like every table.
CREATE TABLE IF NOT EXISTS person_office_details (
  person_id integer PRIMARY KEY REFERENCES persons(id),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by_user_id integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);
