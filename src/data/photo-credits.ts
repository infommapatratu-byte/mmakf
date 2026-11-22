// Openly licensed photographs used on the site, and the credit each one needs.
//
// WHY THESE AND NOT WKF OR OLYMPIC PHOTOGRAPHS. The owner asked for "world
// grade" imagery like WKF's and the Olympics' (22 November 2026). Those
// photographs are not free to use: wkf.net states "Copyright © WKF. All rights
// reserved", Olympic photography belongs to the IOC and its agencies, and
// MMAKF is not a WKF member, so their images on this site would also suggest a
// link the federation does not have. These come from Wikimedia Commons under
// licences that allow use on a commercial site; each was checked on its File
// page. They show other people at other events, so every caption says
// "Illustrative" — no visitor should read a stranger as an MMAKF athlete.
//
// The federation's own photographs (/media/archive) need no entry here.

export interface PhotoCredit {
  src: string;
  /** What the picture shows, for the caption and the alt text. */
  caption: string;
  author: string;
  licence: string;
  licenceUrl: string | null;
  sourceUrl: string;
}

export const PHOTO_CREDITS: Record<string, PhotoCredit> = {
  'jka-world-cup-2024': {
    src: '/media/commons/jka-world-cup-2024-kumite-final.jpg',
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
    caption: 'Kumite final, 2012 JKA All-Japan Tournament, Nippon Budokan',
    author: 'Douglas P. Perkins',
    licence: 'CC BY-SA 3.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:2012_JKA_Adult_All-Japan_Tournament_Kumite_Finals.jpg',
  },
};

/** "Illustrative: … Photo: author, licence." */
export const creditLine = (c: PhotoCredit) => `Illustrative: ${c.caption}. Photo: ${c.author}, ${c.licence}, via Wikimedia Commons.`;
