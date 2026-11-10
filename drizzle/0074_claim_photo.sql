-- A photo of the certificate, sent with a belt or certificate record so the
-- office can check it.
--
-- The owner, 10 November 2026: "where we just need to authenticate the doc, we
-- can take its image and authenticate it, and no need to save". So the photo is
-- held only while the record waits for a decision: approving or rejecting it
-- deletes the image (evidence_image_purged_at), and only its SHA-256 stays, as
-- the record of exactly which picture was checked.
ALTER TABLE "certificate_claims" ADD COLUMN IF NOT EXISTS "evidence_image" text;
--> statement-breakpoint
ALTER TABLE "certificate_claims" ADD COLUMN IF NOT EXISTS "evidence_image_type" text;
--> statement-breakpoint
ALTER TABLE "certificate_claims" ADD COLUMN IF NOT EXISTS "evidence_image_sha256" text;
--> statement-breakpoint
ALTER TABLE "certificate_claims" ADD COLUMN IF NOT EXISTS "evidence_image_purged_at" timestamp with time zone;
