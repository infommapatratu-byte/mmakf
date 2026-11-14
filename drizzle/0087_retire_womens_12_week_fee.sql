-- Women's Self-Defence: the owner's fees of 14 November 2026 replace the
-- 12-week programme fee (₹20,000, held from sale since 8 November because the
-- office had not said whether it was per person or per group).
--
-- The new fees are monthly and per session, in a batch or one-to-one on-site
-- (src/data/fee-additions-2026-11-08.ts, loaded and put on sale by the
-- five-minute cron as new codes). This closes the old fee with yesterday's
-- date, so it is archived: never charged, never listed, and its page redirects
-- to the course that replaced it. Its row and history are kept.
UPDATE "fee_schedule"
SET "effective_to" = GREATEST("effective_from", DATE '2026-11-13'),
    "notes" = COALESCE("notes", '') || ' Replaced on 14 November 2026 by the monthly and per-session Women''s Self-Defence fees (owner).'
WHERE "code" = 'programme.womens-self-defence.12-week' AND "effective_to" IS NULL;
