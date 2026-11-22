// The National Karate League 2027 facts as the federation stated them in its
// brief of 22 November 2026: "Proposed location: Guwahati, Assam, India.
// Proposed competition dates: 9–11 April 2027. The event is not yet fully
// confirmed … Do not publish unconfirmed claims as confirmed."
//
// They are the DEFAULTS of the "Set up an edition" form at /admin/nkl and
// nothing more. The person who sets the edition up sees them, can change them,
// and records each one as proposed or confirmed; the public pages print a
// proposed fact with the word "Proposed" beside it and keep it out of the
// structured data (src/db/nkl.ts publicEdition()).

export const NKL_2027_BRIEF = {
  title: 'National Karate League 2027',
  editionLabel: '2027',
  startsOn: '2027-04-09',
  endsOn: '2027-04-11',
  city: 'Guwahati, Assam',
  datesStatus: 'proposed',
  cityStatus: 'proposed',
} as const;
