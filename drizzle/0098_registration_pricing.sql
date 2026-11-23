-- Deadline-based registration pricing, the awards' payouts and the personnel
-- plan of a competition edition, and late applications. Columns only, so no
-- Data API lockdown migration follows.
--
--   competition_events.registration_pricing  price periods, fee catalogue (US$),
--                                            conversion rate, exceptions
--                                            (src/db/registration-pricing.ts)
--   competition_events.award_payouts         award winners and prize payouts
--                                            (src/db/edition-awards.ts)
--   competition_events.personnel_plan        roles, qualifications, compensation
--                                            bands, budget (src/db/personnel-plan.ts)
--   event_entries.late_review                a late application's decision
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS registration_pricing jsonb;
--> statement-breakpoint
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS award_payouts jsonb;
--> statement-breakpoint
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS personnel_plan jsonb;
--> statement-breakpoint
ALTER TABLE event_entries ADD COLUMN IF NOT EXISTS late_review jsonb;
