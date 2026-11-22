-- The awards and prize money of a competition edition: medals, trophies,
-- prize money, certificates. One jsonb list on the event, each item carrying
-- its own status (proposed → approved → published); the public pages show a
-- published item only (src/db/nkl.ts). A column, not a table, so no Data API
-- lockdown migration follows.
ALTER TABLE competition_events ADD COLUMN IF NOT EXISTS awards jsonb;
