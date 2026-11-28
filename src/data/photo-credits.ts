// Openly licensed photographs used on the site, and the credit each one needs.
//
// WKF and Olympic photographs are not used: they are copyright ("Copyright ©
// WKF. All rights reserved"; Olympic photography belongs to the IOC and its
// agencies). These come from Wikimedia Commons under licences that allow use
// on a commercial site; each was checked on its File page.
//
// The owner, 22 November 2026: "our coaches are WKF accredited … we can use
// the images available on the web copyright free, and no need to mention
// illustrative". So no "Illustrative" label. A credit is printed only where
// the licence requires one (CC BY, CC BY-SA): author and licence, small, next
// to the picture. CC0 pictures carry none.
//
// The federation's own photographs (/media/archive) need no entry here.

export interface PhotoCredit {
  src: string;
  /** Smaller copies of the same file, for phones (QA, 28 November 2026: the 1600-pixel hero took 9 s to paint on a slow phone connection). */
  srcset?: string;
  /** What the picture shows (for the record; not printed). */
  caption: string;
  author: string;
  licence: string;
  licenceUrl: string | null;
  sourceUrl: string;
}

export const PHOTO_CREDITS: Record<string, PhotoCredit> = {
  'jka-world-cup-2024': {
    src: '/media/commons/jka-world-cup-2024-kumite-final.jpg',
    srcset: '/media/commons/jka-world-cup-2024-kumite-final-640.jpg 640w, /media/commons/jka-world-cup-2024-kumite-final-960.jpg 960w, /media/commons/jka-world-cup-2024-kumite-final-1200.jpg 1200w, /media/commons/jka-world-cup-2024-kumite-final.jpg 1600w',
    caption: "Men's kumite final, 2024 JKA World Cup",
    author: 'AndreDad Images',
    licence: 'CC0 1.0',
    licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Close_Up_of_2024_JKA_World_Cup_Men's_Kumite_Finals.jpg",
  },
  'international-kumite': {
    src: '/media/commons/international-tournament-kumite.jpg',
    caption: 'Kumite at an international karate tournament, 2019',
    author: 'Miguel Angel Omaña Rojas',
    licence: 'CC0 1.0',
    licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Karate_International_tournament.jpg',
  },
  'jka-budokan-2012': {
    src: '/media/commons/jka-all-japan-2012-budokan.jpg',
    // Smaller copies of the same photograph for phones (QA, 28 November 2026);
    // the homepage drew the 1600 px, 306 KB original behind a 375 px section.
    srcset: '/media/commons/jka-all-japan-2012-budokan-640.jpg 640w, /media/commons/jka-all-japan-2012-budokan-960.jpg 960w, /media/commons/jka-all-japan-2012-budokan-1200.jpg 1200w, /media/commons/jka-all-japan-2012-budokan.jpg 1600w',
    caption: 'Kumite final, 2012 JKA All-Japan Tournament, Nippon Budokan',
    author: 'Douglas P. Perkins',
    licence: 'CC BY-SA 3.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:2012_JKA_Adult_All-Japan_Tournament_Kumite_Finals.jpg',
  },
  // Cropped to the athlete for the tile; the cropped file is shared under the
  // same licence.
  'kata-em-2011': {
    src: '/media/commons/kata-competition-2011.jpg',
    caption: 'Kata competition, European Championships 2011',
    author: 'Claus Michelfelder',
    licence: 'CC BY-SA 3.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-sa/3.0/de/',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Karate_2011_EM_und_Karate_Team_027.JPG',
  },
};

/** Does the licence ask for the author to be credited? CC0 does not. */
export const needsCredit = (c: PhotoCredit) => !/^CC0\b|public domain/i.test(c.licence);

/** "Photo: author, licence" where the licence requires it; null for CC0. */
export const creditLine = (c: PhotoCredit): string | null => (needsCredit(c) ? `Photo: ${c.author}, ${c.licence}` : null);
