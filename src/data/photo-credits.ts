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
  // Openly licensed training photographs chosen for Karate India Network's
  // homepage (3 December 2026). Resized (the class photo also cropped to the
  // people); shared under the same licence.
  'kihon-kiai-dojo': {
    src: '/media/commons/kihon-kiai-musha-dojo.jpg',
    srcset: '/media/commons/kihon-kiai-musha-dojo-640.jpg 640w, /media/commons/kihon-kiai-musha-dojo-960.jpg 960w, /media/commons/kihon-kiai-musha-dojo-1200.jpg 1200w, /media/commons/kihon-kiai-musha-dojo.jpg 1600w',
    caption: 'Kihon with kiai: a dojo class of black and coloured belts, Musha Dojo, La Paz',
    author: 'Norkiña',
    licence: 'CC BY-SA 4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Karate,_pr%C3%A1ctica_de_Kihon_(t%C3%A9cnicas_b%C3%A1sicas)_y_Kiai_en_Musha_Dojo.jpg",
  },
  'instructor-blocks-dojo': {
    src: '/media/commons/instructor-blocks-musha-dojo.jpg',
    srcset: '/media/commons/instructor-blocks-musha-dojo-640.jpg 640w, /media/commons/instructor-blocks-musha-dojo-960.jpg 960w, /media/commons/instructor-blocks-musha-dojo-1200.jpg 1200w, /media/commons/instructor-blocks-musha-dojo.jpg 1600w',
    caption: 'A black-belt instructor leading a class in blocking technique, Musha Dojo, La Paz',
    author: 'Norkiña',
    licence: 'CC BY-SA 4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Karate,_entrenamiento_t%C3%A9cnico_de_Uke_(bloqueos)_y_Kihon_en_Musha_Dojo,.jpg",
  },
  'summer-camp-2017': {
    src: '/media/commons/okinawa-karate-summer-camp-2017.jpg',
    srcset: '/media/commons/okinawa-karate-summer-camp-2017-640.jpg 640w, /media/commons/okinawa-karate-summer-camp-2017-960.jpg 960w, /media/commons/okinawa-karate-summer-camp-2017-1200.jpg 1200w, /media/commons/okinawa-karate-summer-camp-2017.jpg 1600w',
    caption: 'Summer training camp of Okinawa karate and kobudo, 2017',
    author: 'Cfokk',
    licence: 'CC BY-SA 4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Letn%C3%AD_sout%C5%99ed%C4%9Bn%C3%AD_Okinawa_Karate_a_Kobudo_%C4%8CFOKK_2017_02.jpg",
  },
};

/**
 * Pictures made with AI, not photographs (6 December 2026: the kata, punch,
 * open-hand and horse-stance pictures). Every page that prints one says so:
 * the owner's rule is that AI-made content is disclosed. They head general
 * pages only (the kata, the technique index, the homepage Kata tile), never a
 * page about one technique: none shows a named technique reliably, and the
 * open-hand picture is not used at all.
 */
export const AI_IMAGES = new Set([
  '/media/home/shotokan-kata-card-320.webp',
  '/media/home/shotokan-kata-card-640.webp',
  '/media/shotokan/kata-practice.webp',
  '/media/shotokan/tekki-kata.webp',
  '/media/shotokan/karate-punch.webp',
  '/media/shotokan/uchi-open-hand.webp',
]);
export const AI_IMAGE_NOTE = 'Image created with AI';
export const isAiImage = (src: string | null | undefined): boolean => !!src && AI_IMAGES.has(src);

/** Does the licence ask for the author to be credited? CC0 does not. */
export const needsCredit = (c: PhotoCredit) => !/^CC0\b|public domain/i.test(c.licence);

/** "Photo: author, licence" where the licence requires it; null for CC0. */
export const creditLine = (c: PhotoCredit): string | null => (needsCredit(c) ? `Photo: ${c.author}, ${c.licence}` : null);
