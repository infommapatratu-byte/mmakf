-- Women's premium batches: an instructor from the federation's published people list.
--
-- Owner, 28 November 2026, pointing at the people page: Sensei Sumitra Devi,
-- the federation's Lady Instructor and head of the Women's Wing, is the female
-- instructor these batches are formed with. She appears on /people, which is
-- the federation's published list, but she may have no member record with an
-- instructor qualification. A batch can now name an instructor from that
-- published list. The name is checked against the list whenever it is set and
-- again at approval; it is never free text.

ALTER TABLE "premium_batches" ADD COLUMN IF NOT EXISTS "instructor_name" text;
