-- Live classes on any platform (owner, 15 November 2026): an instructor's own
-- YouTube channel going live plays on /live by itself, and a class held on
-- Zoom or Google Meet opens for its learners at its start time.
--
-- platform            youtube | zoom | meet | other
-- join_url            the Zoom or Meet (or other) meeting link; shown only to
--                     those the class is open to (assertLiveClassReadable)
-- youtube_channel_id  the instructor's channel (UC…): while the class is live
--                     /live embeds whatever that channel is streaming
-- duration_minutes    how long the room stays open after the start (90 if unset)
--
-- No new table, so no Data API lockdown migration follows.
ALTER TABLE "live_classes" ADD COLUMN IF NOT EXISTS "platform" text NOT NULL DEFAULT 'youtube';
--> statement-breakpoint
ALTER TABLE "live_classes" ADD COLUMN IF NOT EXISTS "join_url" text;
--> statement-breakpoint
ALTER TABLE "live_classes" ADD COLUMN IF NOT EXISTS "youtube_channel_id" text;
--> statement-breakpoint
ALTER TABLE "live_classes" ADD COLUMN IF NOT EXISTS "duration_minutes" integer;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "live_classes" ADD CONSTRAINT "live_classes_platform_ck" CHECK ("platform" IN ('youtube', 'zoom', 'meet', 'other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "live_classes" ADD CONSTRAINT "live_classes_duration_ck" CHECK ("duration_minutes" IS NULL OR ("duration_minutes" > 0 AND "duration_minutes" <= 600));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
