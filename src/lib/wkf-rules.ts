// What the WKF's own rules say about the competition Karate-Gi, quoted rather
// than paraphrased, with the documents and the day they were checked.
//
// The owner's brief (12 November 2026) requires the competition uniform to
// follow "the current official WKF Kata and Kumite Competition Rules" and the
// compliance information to be "verified and dated". The quotations below were
// copied from the two rule books on wkf.net on the date in `checkedOn`; when
// the WKF publishes new rules, read them again and change this file, the date
// included. Nothing here says MMAKF's uniform is WKF-approved: that is a
// statement about a manufacturer and model, made in the product's own record.

export const WKF_UNIFORM_RULES = {
  checkedOn: '2026-11-14',
  index: 'https://www.wkf.net/documents',
  sources: [
    {
      title: 'WKF Kata Competition Rules, version 2026.0, valid from 1 January 2026, Article 2.2.1',
      url: 'https://www.wkf.net/files/pdf/documents/WKF%20Kata%20Competition%20Rules%202026%20MASTER%20COPY_V2.pdf',
    },
    {
      title: 'WKF Kumite Competition Rules, version 2026.01, valid from 1 January 2026, Article 2.2.1',
      url: 'https://www.wkf.net/files/pdf/documents/WKF_2026_Kumite_Competition_Rules_MASTER_COPY_V13FINAL.pdf',
    },
  ],
  quotes: {
    karategi: 'Athletes must wear a white, WKF approved, Karategi without stripes, piping, or personal embroidery other than specifically allowed by the WKF EC and specified in the bulletin for the competition.',
    labels: 'Only the original manufacturer’s labels can be displayed on the Karategi.',
    flag: 'The national emblem or flag of the country will be worn on the left breast of the jacket and may not exceed an overall size of 12cm by 8cm.',
    back: 'In addition, identification issued by the Organising Committee will be worn on the back.',
    shoulders: 'For all official WKF events (World Championships and Karate 1 - Premier League, Series A and Youth League), the Karategi must have embroidered brands on the shoulders in red or blue, respectively, according to the draw.',
  },
  /** The largest flag or emblem the rules allow, in centimetres. */
  flagMaxCm: { w: 12, h: 8 },
} as const;

/** "14 November 2026", for a page. */
export function wkfCheckedOnText(): string {
  const [y, m, d] = WKF_UNIFORM_RULES.checkedOn.split('-').map(Number);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${d} ${months[m - 1]} ${y}`;
}
