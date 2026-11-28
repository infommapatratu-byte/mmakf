-- A published fee is frozen by the DATABASE, not only by the module (money-safety FINDING 1).
--
-- Owner, 28 November 2026, approving the QA report's open items ("I approve
-- all above"). Until now only src/db/fees.ts kept a published framework's rules
-- unchanged. A migration, a psql session or a future module could rewrite a
-- published price, and every quotation issued under it would silently change
-- meaning.
--
-- From here the database refuses to INSERT, UPDATE or DELETE a fee rule unless
-- its framework is still a draft. This is exactly what addRule(), updateRule()
-- and removeRule() already require, so no working path changes. A new price is
-- a new framework version, as before.

CREATE OR REPLACE FUNCTION "fee_rules_frozen"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  old_state text;
  new_state text;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT f."status"::text INTO old_state FROM "fee_frameworks" f WHERE f."id" = OLD."framework_id";
    IF old_state IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'fee rule % belongs to a % framework; a published fee is frozen — publish a new framework version instead', OLD."id", coalesce(old_state, 'missing')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT f."status"::text INTO new_state FROM "fee_frameworks" f WHERE f."id" = NEW."framework_id";
    IF new_state IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'a fee rule can be added only to a draft framework; this one is %', coalesce(new_state, 'missing')
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "fee_rules_frozen" ON "fee_rules";
--> statement-breakpoint
CREATE TRIGGER "fee_rules_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "fee_rules"
  FOR EACH ROW EXECUTE FUNCTION "fee_rules_frozen"();
