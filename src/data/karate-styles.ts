// Karate styles: an educational directory of the major styles and traditions.
//
// WHY THIS EXISTS. The site described karate almost entirely through Shotokan,
// which is what MMAKF teaches. Karate is practised in many styles, and a reader
// searching for Gōjū-ryū or Kyokushin deserves an accurate account of that
// style, not a Shotokan page. This file is that account, one profile per style.
//
// EDUCATION, NOT CLAIMS. Nothing here says MMAKF teaches, governs, recognises or
// is affiliated with any style or organisation other than its own Shotokan
// teaching. The `mmakf` field is the only place MMAKF's own relationship to a
// style is stated (tests/karate-styles.test.ts enforces that). Organisations
// are named only as the bodies that continue a style today, never as partners.
//
// NOTHING HERE IS PUBLIC UNTIL A PERSON APPROVES IT. These profiles were
// drafted with AI assistance from the sources each one cites. A profile is
// shown on /styles only after someone with content:publish authority has read
// it and recorded their name and qualification (src/db/styles.ts). Changing a
// profile's text changes its content hash, which withdraws it until it is
// approved again: an approval covers the words that were read, not later ones.
//
// ACCURACY RULES used in drafting: dates and names only where the cited
// literature agrees; "c." or "about" where it does not; no lineage claimed for
// any living teacher; kata lists marked as the forms most widely taught, since
// lists differ between organisations of the same style.

export type Tradition = 'okinawan' | 'japanese' | 'full-contact' | 'historical';

export interface StyleReference {
  title: string;
  author?: string;
  publisher?: string;
  year?: string;
  url?: string;
  kind: 'book' | 'primary' | 'organisation' | 'encyclopaedia';
}

export interface KarateStyle {
  slug: string;
  name: string;
  nameJa?: string;
  /** What the name means, where that is documented. */
  meaning?: string;
  /** Other spellings people search for. */
  alsoKnownAs: string[];
  tradition: Tradition;
  /** The older Okinawan currents it descends from. */
  roots: string[];
  /** The family this style belongs to, when it is a branch of another profiled style. */
  parent?: string;
  founders: Array<{ name: string; nameJa?: string; years?: string }>;
  founded?: string;
  origin: string;
  summary: string;
  history: string[];
  principles: string[];
  characteristics: string[];
  stances: string[];
  kata: string[];
  kataNote?: string;
  training: string;
  grading?: string;
  competition?: string;
  organisations: string[];
  related: string[];
  references: StyleReference[];
  /** 'brief' marks a profile that needs a specialist in that style to extend it. */
  depth: 'full' | 'brief';
  /** MMAKF's own relationship to the style. The only place it is stated. */
  mmakf: 'taught' | 'not-taught';
}

export const TRADITIONS: Record<Tradition, { label: string; blurb: string }> = {
  okinawan: { label: 'Okinawan styles', blurb: 'Styles founded and still centred on Okinawa, where karate began.' },
  japanese: { label: 'Japanese mainland styles', blurb: 'Styles formed in mainland Japan from the 1920s, as Okinawan teachers moved there.' },
  'full-contact': { label: 'Full-contact (knockdown) karate', blurb: 'Styles built around continuous full-contact sparring.' },
  historical: { label: 'Historical classifications', blurb: 'Names used for broad families of technique rather than one founded school.' },
};

const WIKI = (page: string): StyleReference => ({ title: `${decodeURIComponent(page).replace(/_/g, ' ')} (encyclopaedia overview)`, publisher: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${page}`, kind: 'encyclopaedia' });
const BISHOP: StyleReference = { title: 'Okinawan Karate: Teachers, Styles and Secret Techniques', author: 'Mark Bishop', publisher: 'A & C Black', year: '1989', kind: 'book' };
const MCCARTHY: StyleReference = { title: 'Bubishi: The Classic Manual of Combat', author: 'Patrick McCarthy', publisher: 'Tuttle', year: '2008', kind: 'book' };
const NAGAMINE_TALES: StyleReference = { title: "Tales of Okinawa's Great Masters", author: 'Shōshin Nagamine', publisher: 'Tuttle', year: '2000', kind: 'book' };

export const KARATE_STYLES: KarateStyle[] = [
  {
    slug: 'shotokan',
    name: 'Shotokan',
    nameJa: '松濤館流',
    meaning: '"Shōtō\'s hall": Shōtō, "pine waves", was the pen name of the founder, Gichin Funakoshi.',
    alsoKnownAs: ['Shōtōkan', 'Shotokan-ryu', 'Shotokan karate-do'],
    tradition: 'japanese',
    roots: ['Shuri-te'],
    founders: [
      { name: 'Gichin Funakoshi', nameJa: '船越義珍', years: '1868–1957' },
      { name: 'Yoshitaka (Gigō) Funakoshi', nameJa: '船越義豪', years: '1906–1945' },
    ],
    founded: '1920s–1930s, Tokyo',
    origin: 'Developed in Tokyo by Gichin Funakoshi, a schoolteacher from Shuri, Okinawa, and his son Yoshitaka.',
    summary: 'The style Gichin Funakoshi brought from Okinawa to mainland Japan, now one of the most widely practised forms of karate in the world. Shotokan is known for long, deep stances, strong linear technique and a training method built on kihon (basics), kata (forms) and kumite (sparring).',
    history: [
      'Gichin Funakoshi trained in Shuri under Ankō Asato and Ankō Itosu. In 1922 he demonstrated karate in Tokyo and stayed to teach it, first at universities and then at his own dojo. His students named that dojo Shōtōkan after his pen name, and the style took the dojo\'s name.',
      'Funakoshi gave the Okinawan kata Japanese names (the Pinan became the Heian, Naihanchi became Tekki, Kūsankū became Kankū) and wrote the twenty precepts (Niju kun), beginning "Karate begins and ends with courtesy" and including "There is no first attack in karate". His son Yoshitaka developed the low stances and kicking techniques now associated with the style.',
      'After 1945 Funakoshi\'s senior students organised the teaching. The Japan Karate Association (JKA), formed in 1949, standardised the syllabus and its instructor training, and its instructors carried Shotokan around the world from the 1950s and 1960s.',
    ],
    principles: [
      'Kime: focusing the whole body\'s force at the moment of impact.',
      'Hip rotation as the source of power for punches, blocks and strikes.',
      'Each technique practised to finish one encounter (ikken hissatsu).',
      'Karate as character training as much as fighting skill, following the twenty precepts.',
    ],
    characteristics: [
      'Long, low stances that build leg strength and a stable base.',
      'Linear, direct techniques delivered from a distance.',
      'A structured progression from basics to kata to free sparring.',
      'Strong kicking repertoire, including side and roundhouse kicks.',
    ],
    stances: ['Zenkutsu-dachi (front stance)', 'Kōkutsu-dachi (back stance)', 'Kiba-dachi (straddle stance)', 'Fudō-dachi (rooted stance)', 'Neko-ashi-dachi (cat stance)'],
    kata: ['Heian Shodan–Godan', 'Tekki Shodan–Sandan', 'Bassai Dai', 'Bassai Shō', 'Kankū Dai', 'Kankū Shō', 'Empi', 'Gankaku', 'Jion', 'Jitte', 'Jiin', 'Hangetsu', 'Meikyō', 'Chinte', 'Nijūshiho', 'Gojūshiho Dai', 'Gojūshiho Shō', 'Sōchin', 'Unsu', 'Wankan'],
    kataNote: 'The twenty-six kata of the JKA syllabus. Other Shotokan organisations teach the same core with small differences in performance.',
    training: 'Kumite is taught in stages: five-step and three-step sparring (gohon and sanbon kumite), basic one-step (kihon ippon kumite), semi-free one-step (jiyū ippon kumite) and finally free sparring (jiyū kumite). Kihon is drilled in lines, up and down the dojo, before it is applied.',
    grading: 'A kyu (coloured-belt) and dan (black-belt) system; Funakoshi was among the first to award dan grades in karate. Colours and requirements differ between organisations.',
    competition: 'Shotokan practitioners compete in both the World Karate Federation rules (kata and point kumite) and in organisation-specific traditional tournaments.',
    organisations: ['Japan Karate Association (JKA)', 'Nihon Karate-dō Shōtōkai', 'Shotokan Karate-do International Federation (SKIF)'],
    related: ['wado-ryu', 'shito-ryu', 'kyokushin'],
    references: [
      { title: 'Karate-Dō Kyōhan: The Master Text', author: 'Gichin Funakoshi (trans. Tsutomu Ohshima)', publisher: 'Kodansha International', year: '1973', kind: 'primary' },
      { title: 'Karate-Dō: My Way of Life', author: 'Gichin Funakoshi', publisher: 'Kodansha International', year: '1975', kind: 'primary' },
      { title: 'Dynamic Karate', author: 'Masatoshi Nakayama', publisher: 'Kodansha International', year: '1966', kind: 'book' },
      WIKI('Shotokan'),
    ],
    depth: 'full',
    mmakf: 'taught',
  },
  {
    slug: 'goju-ryu',
    name: 'Gōjū-ryū',
    nameJa: '剛柔流',
    meaning: '"Hard-soft style", from a line in the Bubishi: "the way of inhaling and exhaling is hardness and softness".',
    alsoKnownAs: ['Goju-ryu', 'Goju ryu', 'Gojuryu', 'Goju karate'],
    tradition: 'okinawan',
    roots: ['Naha-te'],
    founders: [{ name: 'Chōjun Miyagi', nameJa: '宮城長順', years: '1888–1953' }],
    founded: 'Named about 1930, Naha, Okinawa',
    origin: 'Naha, Okinawa, from the teaching of Kanryō Higaonna (1853–1915), who had trained in Fuzhou in southern China.',
    summary: 'One of the four major styles of karate, combining hard, direct technique with soft, circular movement. Gōjū-ryū is known for close-range fighting, breathing and tension training in the kata Sanchin, and traditional conditioning exercises.',
    history: [
      'Chōjun Miyagi trained for many years under Kanryō Higaonna, the leading teacher of Naha-te, and travelled to Fuzhou himself to study the Chinese arts behind it. He organised what he had learned into a teaching system, creating the kata Tenshō and, around 1940, the beginner kata Gekisai.',
      'When his senior student Jin\'an Shinzato was asked at a demonstration in Japan which school he belonged to, he had no answer. Miyagi then chose the name Gōjū-ryū, taken from the Bubishi, the old Chinese martial text studied by Okinawan teachers, and the name was registered with the Dai Nippon Butokukai in 1933.',
      'After Miyagi\'s death the style continued through several Okinawan lines and spread abroad. In mainland Japan, Gōgen Yamaguchi organised it as the Gōjū-kai.',
    ],
    principles: [
      'Hard and soft together: meeting force directly at some moments and redirecting it at others.',
      'Breathing coordinated with technique and muscular tension, practised in Sanchin.',
      'Close range: grabbing, joint manipulation and short strikes as much as long punches.',
    ],
    characteristics: [
      'Circular blocks (mawashi-uke) and open-hand techniques.',
      'Short, rooted stances suited to close fighting.',
      'Body conditioning through partner work and the testing of Sanchin posture.',
      'Kakie, a pushing-hands drill for sensitivity and balance.',
    ],
    stances: ['Sanchin-dachi (hourglass stance)', 'Shiko-dachi (square straddle stance)', 'Neko-ashi-dachi (cat stance)', 'Zenkutsu-dachi (front stance)'],
    kata: ['Sanchin', 'Tenshō', 'Gekisai Dai Ichi', 'Gekisai Dai Ni', 'Saifa', 'Seiyunchin', 'Shisochin', 'Sanseiru', 'Sēpai', 'Kururunfa', 'Seisan', 'Sūpārinpei'],
    kataNote: 'The twelve kata most widely taught in Okinawan Gōjū-ryū.',
    training: 'Hojo undō, supplementary training with traditional tools such as the chi ishi (weighted lever), nigiri game (gripping jars) and makiwara (striking post), builds the grip and body strength the style relies on. Partner drills include kakie and prearranged applications of the kata (bunkai).',
    grading: 'Kyu and dan grades; requirements differ between Okinawan and Japanese organisations.',
    competition: 'Gōjū-ryū kata, including Sūpārinpei, Kururunfa and Seisan, appear on the World Karate Federation\'s official kata list.',
    organisations: ['Okinawa Gōjū-ryū Jundōkan', 'International Okinawan Gōjū-ryū Karate-dō Federation (IOGKF)', 'Gōjū-kai'],
    related: ['goju-kai', 'uechi-ryu', 'shito-ryu', 'ryuei-ryu'],
    references: [
      { title: 'Karate-dō Gaisetsu (An Outline of Karate-do)', author: 'Chōjun Miyagi', year: '1934', kind: 'primary' },
      MCCARTHY,
      { title: 'Traditional Karate-do: Okinawa Goju Ryu, Vol. 1 — Fundamental Techniques', author: 'Morio Higaonna', publisher: 'Japan Publications', year: '1985', kind: 'book' },
      BISHOP,
      WIKI('Gōjū-ryū'),
    ],
    depth: 'full',
    mmakf: 'not-taught',
  },
  {
    slug: 'shito-ryu',
    name: 'Shitō-ryū',
    nameJa: '糸東流',
    meaning: 'From the first characters of the founder\'s two teachers\' names: Itosu (糸洲) and Higaonna (東恩納).',
    alsoKnownAs: ['Shito-ryu', 'Shito ryu', 'Shitoryu', 'Shito-kai'],
    tradition: 'japanese',
    roots: ['Shuri-te', 'Naha-te'],
    founders: [{ name: 'Kenwa Mabuni', nameJa: '摩文仁賢和', years: '1889–1952' }],
    founded: '1930s, Osaka',
    origin: 'Founded in Osaka by Kenwa Mabuni, an Okinawan who had trained under the leading teachers of both Shuri-te and Naha-te.',
    summary: 'One of the four major styles of karate, joining the speed of Shuri-te with the power and close work of Naha-te. Shitō-ryū preserves one of the largest kata repertoires of any style.',
    history: [
      'Kenwa Mabuni learned Shuri-te from Ankō Itosu and Naha-te from Kanryō Higaonna, and studied with many other Okinawan teachers. He moved to Osaka in 1929 to teach.',
      'He first called his teaching Hankō-ryū ("half-hard style") and then Shitō-ryū, honouring his two principal teachers. He collected and taught a very large number of kata, so that the style became a record of much of Okinawan karate.',
      'His sons Kenei and Kenzō Mabuni continued the style, and several branches grew from it, among them Shūkōkai.',
    ],
    principles: [
      'Five principles of defence: rakka (falling petals: a block strong enough to end the attack), ryūsui (flowing water: redirecting), kusshin (rising and sinking), ten\'i (moving off the line) and hangeki (counter-attack).',
      'Kata as the store of the style\'s techniques, studied together with their applications.',
    ],
    characteristics: [
      'Both linear Shuri-te and circular Naha-te techniques.',
      'Relatively natural stances, adjusted to the kata being performed.',
      'Many kata studied with their applications (bunkai).',
    ],
    stances: ['Moto-dachi', 'Zenkutsu-dachi (front stance)', 'Neko-ashi-dachi (cat stance)', 'Shiko-dachi', 'Sanchin-dachi'],
    kata: ['Pinan Shodan–Godan', 'Naihanchi Shodan–Sandan', 'Bassai Dai', 'Kōsōkun Dai', 'Seienchin', 'Seipai', 'Nipaipo', 'Matsukaze', 'Aoyagi', 'Jion', 'Jitte', 'Chintō', 'Gojūshiho', 'Sanchin', 'Tenshō', 'Saifa', 'Sanseiru', 'Kururunfa', 'Sūpārinpei', 'Unshu', 'Chatanyara Kūshankū'],
    kataNote: 'A selection only: the full repertoire is often counted at fifty or more kata.',
    training: 'Kihon, kata and kumite in roughly equal measure, with emphasis on the five defensive principles in partner work.',
    grading: 'Kyu and dan grades under each Shitō-ryū organisation\'s syllabus.',
    competition: 'Shitō-ryū competitors have been prominent in World Karate Federation kata events, and many kata on the WKF list come from its repertoire.',
    organisations: ['Japan Karatedo Federation Shitō-kai', 'Seitō Shitō-ryū'],
    related: ['shukokai', 'shotokan', 'goju-ryu'],
    references: [
      { title: 'Karate-dō Nyūmon (Introduction to Karate-do)', author: 'Kenwa Mabuni and Genwa Nakasone', year: '1938', kind: 'primary' },
      WIKI('Shitō-ryū'),
    ],
    depth: 'full',
    mmakf: 'not-taught',
  },
  {
    slug: 'wado-ryu',
    name: 'Wadō-ryū',
    nameJa: '和道流',
    meaning: '"The way of harmony" or "the way of peace".',
    alsoKnownAs: ['Wado-ryu', 'Wado ryu', 'Wadoryu', 'Wado-kai'],
    tradition: 'japanese',
    roots: ['Shuri-te'],
    founders: [{ name: 'Hironori Ōtsuka', nameJa: '大塚博紀', years: '1892–1982' }],
    founded: '1930s, Tokyo',
    origin: 'Founded in Japan by Hironori Ōtsuka, a licensed teacher of the jūjutsu school Shindō Yōshin-ryū who also studied karate under Gichin Funakoshi.',
    summary: 'One of the four major styles of karate, and the only one founded by a Japanese master of jūjutsu. Wadō-ryū emphasises evasion and body movement (tai sabaki) over meeting force with force.',
    history: [
      'Hironori Ōtsuka had already been licensed in Shindō Yōshin-ryū jūjutsu when he began training with Gichin Funakoshi in 1922. He also studied with Kenwa Mabuni and Chōki Motobu.',
      'He combined karate technique with the jūjutsu principle of yielding and redirecting, and taught it as Wadō-ryū; the name was registered with the Dai Nippon Butokukai in the late 1930s.',
      'Wadō-ryū spread internationally from the 1960s. After Ōtsuka\'s death, his son Jirō Ōtsuka continued his line, and other organisations continued the style separately.',
    ],
    principles: [
      'Nagasu, inasu and noru: flowing, evading and "riding" the opponent\'s attack.',
      'Moving the body off the line of attack while countering at the same moment.',
      'Economy: no more force or movement than the situation needs.',
    ],
    characteristics: [
      'Higher, shorter stances than Shotokan, for mobility.',
      'Joint locks and throws taken from jūjutsu.',
      'Simultaneous defence and attack.',
    ],
    stances: ['Junzuki-dachi', 'Gyakuzuki-dachi', 'Shiko-dachi', 'Neko-ashi-dachi (cat stance)'],
    kata: ['Pinan Nidan', 'Pinan Shodan', 'Pinan Sandan', 'Pinan Yondan', 'Pinan Godan', 'Kūshankū', 'Naihanchi', 'Seishan', 'Chintō'],
    kataNote: 'The nine core kata; several organisations teach further kata such as Bassai, Jion, Jitte, Niseishi, Rōhai and Wanshū.',
    training: 'Partner forms carry much of the syllabus: kihon kumite (prearranged sparring), ōyō kumite (applied sparring), tantō dori (defence against a knife) and idori (seated defence).',
    grading: 'Kyu and dan grades under each Wadō-ryū organisation.',
    competition: 'Wadō-ryū practitioners compete under World Karate Federation rules; Wadō kata such as Seishan and Chintō are performed in competition.',
    organisations: ['Japan Karatedo Federation Wadō-kai', 'Wadō-ryū Karate-dō Renmei', 'Wado International Karate-do Federation'],
    related: ['shotokan', 'shito-ryu'],
    references: [
      { title: 'Wado-Ryu Karate', author: 'Hironori Ōtsuka', publisher: 'Masters Publication', year: '1997', kind: 'primary' },
      WIKI('Wadō-ryū'),
    ],
    depth: 'full',
    mmakf: 'not-taught',
  },
  {
    slug: 'kyokushin',
    name: 'Kyokushin',
    nameJa: '極真',
    meaning: '"The ultimate truth".',
    alsoKnownAs: ['Kyokushinkai', 'Kyokushin kaikan', 'Kyokushin karate', 'Kyokushinkaikan'],
    tradition: 'full-contact',
    roots: ['Shuri-te', 'Naha-te'],
    founders: [{ name: 'Masutatsu (Mas) Ōyama', nameJa: '大山倍達', years: '1923–1994' }],
    founded: '1964, Tokyo',
    origin: 'Founded in Tokyo by Masutatsu Ōyama, who had trained in Shotokan and Gōjū-ryū.',
    summary: 'The best-known full-contact karate. Kyokushin fighters spar and compete with full-power strikes and kicks, without protective gloves, which made the style famous for toughness and conditioning.',
    history: [
      'Masutatsu Ōyama, born in Korea, trained in Shotokan and in Gōjū-ryū, and became known for long solitary training in the mountains and for public demonstrations of breaking and strength.',
      'He opened his own dojo and in 1964 founded the International Karate Organization Kyokushinkaikan, with its headquarters in Tokyo. The style spread rapidly worldwide.',
      'After Ōyama\'s death in 1994 the organisation divided into several groups that continue the style. Other full-contact styles, among them Ashihara, Enshin and Seidōkaikan, grew from Kyokushin.',
    ],
    principles: [
      'Training to withstand and deliver real contact.',
      'Severe physical and mental discipline (osu no seishin: perseverance under pressure).',
    ],
    characteristics: [
      'Knockdown rules: full-power strikes to the body and legs, kicks and knees to the head, but no hand strikes to the head.',
      'Heavy conditioning, body hardening and endurance work.',
      'Tameshiwari (breaking) as a test of power.',
      'The hyakunin kumite, a test of one hundred consecutive fights, for the most senior students.',
    ],
    stances: ['Zenkutsu-dachi (front stance)', 'Kiba-dachi (straddle stance)', 'Sanchin-dachi', 'Kumite-dachi (fighting stance)'],
    kata: ['Taikyoku Sono Ichi–San', 'Pinan Sono Ichi–Go', 'Sanchin', 'Gekisai Dai', 'Gekisai Shō', 'Tsuki no Kata', 'Yantsu', 'Saiha', 'Tenshō', 'Kankū', 'Seienchin', 'Sushiho', 'Garyū', 'Seipai'],
    kataNote: 'Kata lists differ between the Kyokushin organisations.',
    training: 'Kihon and kata are practised as in other styles, but sparring dominates: continuous full-contact rounds, pad work and conditioning drills, aimed at the knockdown tournament.',
    grading: 'Kyu and dan grades; promotion usually requires rounds of consecutive full-contact fights as well as kata and basics.',
    competition: 'Knockdown tournaments, separate from the World Karate Federation\'s point-sparring rules.',
    organisations: ['International Karate Organization Kyokushinkaikan', 'Shinkyokushinkai'],
    related: ['shotokan', 'goju-ryu'],
    references: [
      { title: 'This Is Karate', author: 'Masutatsu Oyama', publisher: 'Japan Publications', year: '1965', kind: 'primary' },
      WIKI('Kyokushin'),
    ],
    depth: 'full',
    mmakf: 'not-taught',
  },
  {
    slug: 'shorin-ryu',
    name: 'Shōrin-ryū',
    nameJa: '少林流 / 小林流 / 松林流',
    meaning: '"Shōrin" is the Japanese reading of Shaolin; different branches write it with different characters.',
    alsoKnownAs: ['Shorin-ryu', 'Shorin ryu', 'Shorinryu', 'Okinawan Shorin-ryu'],
    tradition: 'okinawan',
    roots: ['Shuri-te', 'Tomari-te'],
    founders: [{ name: 'A family of styles; the name was first used for a school by Chōshin Chibana', nameJa: '知花朝信', years: '1885–1969' }],
    founded: 'Name adopted 1933, Okinawa',
    origin: 'Okinawa, from the Shuri and Tomari teachers of the nineteenth century, among them Sōkon Matsumura, Ankō Itosu, Kōsaku Matsumora and Chōtoku Kyan.',
    summary: 'The large family of Okinawan styles that descend from Shuri-te and Tomari-te. Shōrin-ryū is fast and mobile, with natural stances, and its kata are the ancestors of much of Japanese karate, including Shotokan.',
    history: [
      'In the nineteenth century the karate of Shuri and Tomari was taught by teachers such as Sōkon Matsumura, Ankō Itosu and Kōsaku Matsumora. Around the turn of the twentieth century Itosu introduced karate into Okinawa\'s schools and created the Pinan kata for school students.',
      'In 1933 Itosu\'s student Chōshin Chibana named his school Shōrin-ryū. Other teachers used the same name for their own lines, so Shōrin-ryū today is a family of related styles, including Kobayashi-ryū, Matsubayashi-ryū and Shōbayashi-ryū, each written with different characters.',
    ],
    principles: [
      'Speed and natural movement rather than strength alone.',
      'The Naihanchi kata as the foundation of body mechanics.',
    ],
    characteristics: [
      'Higher, natural stances for mobility.',
      'Fast, direct strikes; some branches punch with a vertical fist.',
      'Close attention to the hips and to relaxed speed.',
    ],
    stances: ['Shizen-dachi (natural stance)', 'Naihanchi-dachi', 'Zenkutsu-dachi (front stance)', 'Neko-ashi-dachi (cat stance)'],
    kata: ['Naihanchi Shodan–Sandan', 'Pinan Shodan–Godan', 'Passai', 'Kūsankū', 'Chintō', 'Gojūshiho', 'Wanshū', 'Rōhai', 'Ānankū', 'Seisan'],
    kataNote: 'Each branch keeps its own selection and versions.',
    training: 'Kata are central, practised with their applications; branches differ in how much prearranged and free sparring they include.',
    grading: 'Kyu and dan grades under each branch\'s association.',
    organisations: ['Okinawa Shōrin-ryū associations of the individual branches'],
    related: ['kobayashi-ryu', 'matsubayashi-ryu', 'shobayashi-ryu', 'seibukan', 'isshin-ryu', 'shotokan'],
    references: [
      BISHOP,
      { title: 'The Essence of Okinawan Karate-Do (Shorin-Ryu)', author: 'Shōshin Nagamine', publisher: 'Charles E. Tuttle', year: '1976', kind: 'book' },
      NAGAMINE_TALES,
      WIKI('Shōrin-ryū'),
    ],
    depth: 'full',
    mmakf: 'not-taught',
  },
  {
    slug: 'uechi-ryu',
    name: 'Uechi-ryū',
    nameJa: '上地流',
    meaning: '"Uechi\'s style", after its founder.',
    alsoKnownAs: ['Uechi-ryu', 'Uechi ryu', 'Uechiryu', 'Pangainoon'],
    tradition: 'okinawan',
    roots: ['Fujian (Pangainoon)'],
    founders: [
      { name: 'Kanbun Uechi', nameJa: '上地完文', years: '1877–1948' },
      { name: 'Kanei Uechi', nameJa: '上地完英', years: '1911–1991' },
    ],
    founded: 'Taught from 1924; named Uechi-ryū about 1940',
    origin: 'Brought to Okinawa and Japan by Kanbun Uechi, who studied for over a decade in Fuzhou, China.',
    summary: 'An Okinawan style descended directly from a southern Chinese art, Pangainoon ("half-hard, half-soft"). Uechi-ryū is built on the kata Sanchin and is known for its body conditioning and its toe kicks and one-knuckle strikes.',
    history: [
      'Kanbun Uechi travelled to Fuzhou in 1897 and trained there for many years under a teacher known in Okinawa as Shū Shiwa. He returned to Okinawa and, after moving to Wakayama in mainland Japan, began teaching there in the 1920s.',
      'The style was taught first as Pangainoon-ryū and later named Uechi-ryū after its founder. His son Kanei Uechi brought the style back to Okinawa, added kata to the syllabus and organised its teaching.',
      'Uechi-ryū reached the United States through George Mattson, who trained on Okinawa in the 1950s and whose books in the 1960s and 1970s were among the first in English on an Okinawan style.',
    ],
    principles: [
      'Sanchin as the basis of posture, breathing and strength.',
      'Simultaneous defence and attack at close range.',
    ],
    characteristics: [
      'Kote kitae: forearm and body conditioning against a partner.',
      'Sokusen-geri, the toe kick, and shōken, the one-knuckle strike.',
      'Circular blocks and open-hand strikes.',
    ],
    stances: ['Sanchin-dachi', 'Seisan-dachi'],
    kata: ['Sanchin', 'Kanshiwa', 'Kanshū', 'Seichin', 'Seisan', 'Seiryū', 'Kanchin', 'Sanseiryū'],
    kataNote: 'Sanchin, Seisan and Sanseiryū are the three kata Kanbun Uechi brought from China; the others were added later.',
    training: 'Prearranged partner drills (yakusoku kumite) and conditioning are central, alongside free sparring.',
    organisations: ['Uechi-ryū organisations in Okinawa and abroad'],
    related: ['goju-ryu', 'ryuei-ryu'],
    references: [
      { title: 'Uechi-Ryu Karate Do: Classical Chinese Okinawan Self Defense', author: 'George E. Mattson', publisher: 'Peabody Publishing', year: '1974', kind: 'book' },
      BISHOP,
      WIKI('Uechi-ryū'),
    ],
    depth: 'full',
    mmakf: 'not-taught',
  },
  {
    slug: 'isshin-ryu',
    name: 'Isshin-ryū',
    nameJa: '一心流',
    meaning: '"One-heart style" or "whole-mind style".',
    alsoKnownAs: ['Isshin-ryu', 'Isshinryu', 'Isshin ryu'],
    tradition: 'okinawan',
    roots: ['Shuri-te', 'Naha-te'],
    founders: [{ name: 'Tatsuo Shimabuku', nameJa: '島袋龍夫', years: '1908–1975' }],
    founded: '1956, Okinawa',
    origin: 'Founded on Okinawa by Tatsuo Shimabuku, who had trained in both Shōrin-ryū and Gōjū-ryū.',
    summary: 'A young Okinawan style that blends Shōrin-ryū and Gōjū-ryū. Isshin-ryū is recognisable by its vertical fist, with the thumb on top, and spread widely in the United States through American servicemen stationed on Okinawa.',
    history: [
      'Tatsuo Shimabuku studied with Chōtoku Kyan (Shōrin-ryū) and Chōjun Miyagi (Gōjū-ryū), among others, and also trained in kobudō, the Okinawan weapons arts.',
      'He combined what he considered the most effective elements of these systems and announced the new style in January 1956. United States Marines who trained with him on Okinawa took Isshin-ryū home, where it grew rapidly.',
    ],
    principles: [
      'Practical, direct technique drawn from both Shuri and Naha traditions.',
      'Snap kicks kept low, and blocks that are also strikes.',
    ],
    characteristics: [
      'The vertical fist punch, with the thumb resting on top of the fist.',
      'Blocking with the muscular side of the forearm rather than the bone.',
      'Short, natural stances.',
    ],
    stances: ['Seisan-dachi', 'Seiunchin-dachi', 'Naihanchi-dachi'],
    kata: ['Seisan', 'Seiunchin', 'Naihanchi', 'Wansū', 'Chintō', 'Kūsankū', 'Sunsu', 'Sanchin'],
    kataNote: 'The eight empty-hand kata; the syllabus also includes kobudō kata with the bō and sai.',
    training: 'Kata, basic drills (including the founder\'s set of upper- and lower-body techniques), weapons and sparring.',
    organisations: ['Several Isshin-ryū associations, most of them in the United States'],
    related: ['shorin-ryu', 'goju-ryu', 'shobayashi-ryu'],
    references: [WIKI('Isshin-ryū')],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'goju-kai',
    name: 'Gōjū-kai',
    nameJa: '剛柔会',
    meaning: '"The Gōjū association": Gōjū-ryū as organised in mainland Japan.',
    alsoKnownAs: ['Goju-kai', 'Goju kai', 'Japan Goju-kai', 'Japanese Goju-ryu'],
    tradition: 'japanese',
    roots: ['Naha-te'],
    parent: 'goju-ryu',
    founders: [{ name: 'Gōgen Yamaguchi', nameJa: '山口剛玄', years: '1909–1989' }],
    founded: 'After 1945, Tokyo',
    origin: 'Mainland Japan, through Gōgen Yamaguchi, a student of Chōjun Miyagi.',
    summary: 'The Japanese branch of Gōjū-ryū, organised by Gōgen Yamaguchi. It keeps the Gōjū-ryū kata while giving free sparring and a structured beginners\' syllabus a larger place than the Okinawan lines.',
    history: [
      'Gōgen Yamaguchi trained with Chōjun Miyagi and became the leading Gōjū-ryū teacher in mainland Japan, known by the nickname "the Cat".',
      'After the Second World War he organised Gōjū-ryū in Japan as the Gōjū-kai, which later became an international association led by his family.',
    ],
    principles: ['The hard-soft principle of Gōjū-ryū, with free sparring developed alongside kata.'],
    characteristics: [
      'The Taikyoku kata as an introduction for beginners.',
      'Free sparring introduced earlier than in many Okinawan lines.',
    ],
    stances: ['Sanchin-dachi', 'Shiko-dachi', 'Neko-ashi-dachi (cat stance)'],
    kata: ['Taikyoku series', 'Sanchin', 'Tenshō', 'Gekisai', 'Saifa', 'Seiyunchin', 'Shisochin', 'Sanseru', 'Sēpai', 'Kururunfa', 'Seisan', 'Sūpārinpei'],
    kataNote: 'Spellings and the order of teaching differ from Okinawan Gōjū-ryū.',
    training: 'Kata, kihon, prearranged and free sparring.',
    organisations: ['International Karate-do Gōjū-kai Association'],
    related: ['goju-ryu'],
    references: [WIKI('Gōgen_Yamaguchi'), WIKI('Gōjū-ryū')],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'shorinji-ryu',
    name: 'Shōrinji-ryū',
    nameJa: '少林寺流',
    meaning: '"Shaolin temple style".',
    alsoKnownAs: ['Shorinji-ryu', 'Shorinjiryu', 'Shorinjiryu Kenkokan', 'Kenkokan karate'],
    tradition: 'japanese',
    roots: ['Shuri-te'],
    founders: [{ name: 'Masayoshi Kori Hisataka', nameJa: '久高政祺', years: '1907–1988' }],
    founded: 'After 1945, Japan (Kenkōkan)',
    origin: 'Japan, through Masayoshi Kori Hisataka, an Okinawan-born teacher.',
    summary: 'A Japanese karate style, Shōrinjiryū Kenkōkan, founded by Masayoshi Kori Hisataka, notable for developing protective equipment so that full-power techniques could be used in competition.',
    history: [
      'Masayoshi Kori Hisataka, born into an Okinawan family with a karate tradition, taught his system in Japan after the Second World War as Shōrinjiryū Kenkōkan karate.',
      'His school developed protective armour and the "Koshiki" competition rules, in which full-power techniques are scored safely, continued by his son Masayuki Hisataka.',
    ],
    principles: ['Realistic, full-power technique made safe through protective equipment.'],
    characteristics: ['Protective armour in sparring and competition.', 'A combination of striking with throws and takedowns.'],
    stances: [],
    kata: [],
    kataNote: 'The kata list will be added after review by a teacher of the style.',
    training: 'Kata, basics and armoured full-contact sparring.',
    competition: 'Koshiki karate rules, using protective equipment.',
    organisations: ['World Koshiki Karatedo Federation'],
    related: ['kyokushin'],
    references: [WIKI('Shōrinjiryū_Kenkōkan_Karate')],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'chito-ryu',
    name: 'Chitō-ryū',
    nameJa: '千唐流',
    meaning: '"The thousand-year-old Chinese way": chi (a thousand years) and tō (the Tang dynasty, standing for China).',
    alsoKnownAs: ['Chito-ryu', 'Chito ryu', 'Chitoryu', 'Chito-kai'],
    tradition: 'japanese',
    roots: ['Shuri-te', 'Naha-te'],
    founders: [{ name: 'Tsuyoshi Chitose', nameJa: '千歳強直', years: '1898–1984' }],
    founded: '1946, Kumamoto',
    origin: 'Founded in Kumamoto, Japan, by Tsuyoshi Chitose, an Okinawan-born physician who had trained under several Okinawan teachers.',
    summary: 'A Japanese style founded by Tsuyoshi Chitose, a medical doctor, whose understanding of anatomy shaped its attention to body mechanics and safe training.',
    history: [
      'Tsuyoshi Chitose trained in Okinawa as a young man under several teachers of both Shuri and Naha traditions before studying medicine in Japan.',
      'He founded Chitō-ryū in Kumamoto in 1946. The style spread to North America in the following decades; the Yōshūkai style later grew out of it.',
    ],
    principles: ['Technique shaped by anatomy and the avoidance of injury.'],
    characteristics: ['Sanchin as a basic kata.', 'Attention to joint alignment and body mechanics.'],
    stances: [],
    kata: ['Niseishi', 'Bassai', 'Seisan', 'Sanchin', 'Rōhai', 'Chintō', 'Sōchin'],
    kataNote: 'A selection only; to be completed after review by a teacher of the style.',
    training: 'Kata, basics and sparring.',
    organisations: ['Chitō-kai associations'],
    related: ['shito-ryu', 'goju-ryu'],
    references: [WIKI('Chitō-ryū')],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'shukokai',
    name: 'Shūkōkai',
    nameJa: '修交会',
    meaning: '"The way for all" or "the society of fellowship", as variously translated.',
    alsoKnownAs: ['Shukokai', 'Tani-ha Shito-ryu', 'Shukokai karate'],
    tradition: 'japanese',
    roots: ['Shuri-te', 'Naha-te'],
    parent: 'shito-ryu',
    founders: [{ name: 'Chōjirō Tani', nameJa: '谷長治郎', years: '1921–1998' }],
    founded: 'After 1945, Kobe',
    origin: 'Founded in Kobe by Chōjirō Tani, a student of Kenwa Mabuni, as a branch of Shitō-ryū.',
    summary: 'A branch of Shitō-ryū developed by Chōjirō Tani, known for its study of body dynamics and for generating power with a fast, high stance.',
    history: [
      'Chōjirō Tani trained under Kenwa Mabuni, the founder of Shitō-ryū, and established his own school in Kobe.',
      'His students, among them Shigeru Kimura and Yoshinao Nanbu, took the style abroad, where it became known for hard-hitting technique tested on impact pads.',
    ],
    principles: ['Maximum impact through efficient body mechanics.'],
    characteristics: ['Relatively high stances for speed.', 'Training against pads to test impact.'],
    stances: [],
    kata: ['Pinan series', 'Naihanchi', 'Bassai', 'Seienchin', 'Seipai', 'Nipaipo'],
    kataNote: 'Drawn from the Shitō-ryū repertoire; a selection only.',
    training: 'Kihon, kata and pad and partner work.',
    organisations: ['Shūkōkai associations in Japan and abroad'],
    related: ['shito-ryu'],
    references: [WIKI('Shūkōkai')],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'shindo-jinen-ryu',
    name: 'Shindō Jinen-ryū',
    nameJa: '神道自然流',
    meaning: '"Divine way, natural style".',
    alsoKnownAs: ['Shindo Jinen-ryu', 'Shindo Jinen ryu', 'Ryobukai'],
    tradition: 'japanese',
    roots: ['Shuri-te', 'Naha-te'],
    founders: [{ name: 'Yasuhiro Konishi', nameJa: '小西康裕', years: '1893–1983' }],
    founded: '1930s, Tokyo',
    origin: 'Tokyo, through Yasuhiro Konishi, a jūjutsu and kendō practitioner who trained with several of the first Okinawan karate teachers in Japan.',
    summary: 'A Japanese style founded by Yasuhiro Konishi, an early organiser of karate in mainland Japan who studied with Gichin Funakoshi, Kenwa Mabuni, Chōki Motobu and Chōjun Miyagi.',
    history: [
      'Yasuhiro Konishi was trained in jūjutsu and kendō before he took up karate in the 1920s. His Tokyo dojo hosted several Okinawan teachers, and he trained with them.',
      'He named his own system Shindō Jinen-ryū in the 1930s and played a part in organising karate in Japan.',
    ],
    principles: ['Natural movement, informed by jūjutsu and kendō.'],
    characteristics: ['A combination of Okinawan karate with Japanese budō influences.'],
    stances: [],
    kata: [],
    kataNote: 'The kata list will be added after review by a teacher of the style.',
    training: 'Kata, basics and sparring.',
    organisations: ['Ryōbukai'],
    related: ['shotokan', 'shito-ryu'],
    references: [WIKI('Shindō_jinen-ryū')],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'motobu-ryu',
    name: 'Motobu-ryū',
    nameJa: '本部流',
    meaning: '"The Motobu style", after the Motobu family of Okinawan nobility.',
    alsoKnownAs: ['Motobu-ryu', 'Motobu ryu', 'Motobu Kenpo', 'Motobu Udundi'],
    tradition: 'okinawan',
    roots: ['Shuri-te'],
    founders: [
      { name: 'Chōki Motobu', nameJa: '本部朝基', years: '1870–1944' },
      { name: 'Chōyū Motobu', nameJa: '本部朝勇', years: '1857–1928' },
    ],
    founded: 'Nineteenth to twentieth century, Okinawa',
    origin: 'Okinawa, in the Motobu family, one of the branches of the Ryūkyū royal family.',
    summary: 'The name used for the karate of the Motobu family. Chōki Motobu was famous as a practical fighter who stressed the Naihanchi kata and realistic sparring; his elder brother Chōyū preserved the family\'s own palace art.',
    history: [
      'Chōki Motobu was renowned in Okinawa and Japan for his fighting ability. He taught in Osaka and Tokyo in the 1920s and 1930s and wrote two early books on karate, published in 1926 and 1932.',
      'Two traditions now carry the Motobu name: the karate of Chōki Motobu, continued by his son, and Motobu Udundi, the family art taught by Chōyū Motobu and continued by Seikichi Uehara.',
    ],
    principles: ['Practical fighting at close range.', 'Naihanchi as the foundation of the style.'],
    characteristics: ['Emphasis on prearranged and free fighting over a large kata repertoire.'],
    stances: ['Naihanchi-dachi'],
    kata: ['Naihanchi'],
    kataNote: 'Chōki Motobu was known for teaching very few kata; the full syllabus of each tradition will be added after specialist review.',
    training: 'Kumite drills taken from Chōki Motobu\'s own published sequences, and the Naihanchi kata.',
    organisations: ['Motobu-ryū associations of the family lines'],
    related: ['shorin-ryu', 'wado-ryu'],
    references: [
      { title: 'Okinawa Kenpō Karate-jutsu: Kumite-hen', author: 'Chōki Motobu', year: '1926', kind: 'primary' },
      { title: 'Watashi no Karate-jutsu (My Art of Karate)', author: 'Chōki Motobu', year: '1932', kind: 'primary' },
      WIKI('Motobu_Chōki'),
    ],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'ryuei-ryu',
    name: 'Ryūei-ryū',
    nameJa: '劉衛流',
    meaning: 'Named after Ryū Ryū Ko, the Chinese teacher of the family\'s founder.',
    alsoKnownAs: ['Ryuei-ryu', 'Ryuei ryu', 'Ryueiryu'],
    tradition: 'okinawan',
    roots: ['Naha-te', 'Fujian'],
    founders: [
      { name: 'Norisato Nakaima', nameJa: '仲井間憲里', years: 'nineteenth century' },
      { name: 'Kenkō Nakaima', nameJa: '仲井間憲孝', years: '1911–1990' },
    ],
    founded: 'Nineteenth century; taught publicly from the 1970s',
    origin: 'Naha, Okinawa, in the Nakaima family, from training in Fuzhou in the nineteenth century.',
    summary: 'An Okinawan family style, kept within the Nakaima family for generations and taught publicly only from the 1970s. Its kata, such as Ānan, Paiku, Heiku and Ohan, are now among the best known in competition.',
    history: [
      'Norisato Nakaima studied martial arts in Fuzhou in the nineteenth century and brought them back to Okinawa, where they were passed down privately within his family.',
      'Kenkō Nakaima began teaching the art outside the family in the twentieth century. Its kata became widely known when competitors such as Tsuguo Sakumoto performed them at world championships.',
    ],
    principles: ['Close-range technique from southern Chinese boxing.'],
    characteristics: ['Distinctive kata with Chinese-influenced movement.', 'A weapons tradition alongside the empty-hand kata.'],
    stances: [],
    kata: ['Sanchin', 'Seisan', 'Niseishi', 'Ohan', 'Paiku', 'Heiku', 'Pachū', 'Ānan'],
    kataNote: 'A selection; Ohan, Paiku, Heiku, Pachū and Ānan appear on the World Karate Federation\'s official kata list.',
    training: 'Kata, applications and weapons.',
    competition: 'Ryūei-ryū kata are widely performed in World Karate Federation kata events.',
    organisations: ['Ryūei-ryū associations in Okinawa'],
    related: ['goju-ryu', 'uechi-ryu'],
    references: [WIKI('Ryūei-ryū')],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'matsubayashi-ryu',
    name: 'Matsubayashi-ryū',
    nameJa: '松林流',
    meaning: '"Pine forest style", honouring Sōkon Matsumura and Kōsaku Matsumora.',
    alsoKnownAs: ['Matsubayashi-ryu', 'Matsubayashi Shorin-ryu', 'Matsubayashi ryu'],
    tradition: 'okinawan',
    roots: ['Shuri-te', 'Tomari-te'],
    parent: 'shorin-ryu',
    founders: [{ name: 'Shōshin Nagamine', nameJa: '長嶺将真', years: '1907–1997' }],
    founded: '1947, Naha',
    origin: 'Founded in Naha by Shōshin Nagamine, a police officer who trained under Chōtoku Kyan, Ankichi Arakaki and Chōki Motobu.',
    summary: 'A branch of Shōrin-ryū founded by Shōshin Nagamine, whose books in English made it one of the best-documented Okinawan styles. Matsubayashi-ryū teaches eighteen kata and emphasises speed and natural movement.',
    history: [
      'Shōshin Nagamine trained with several of the most respected Okinawan teachers of his time while serving as a police officer.',
      'He founded Matsubayashi-ryū in 1947, naming it after Sōkon Matsumura and Kōsaku Matsumora, two nineteenth-century masters of Shuri-te and Tomari-te. His books, The Essence of Okinawan Karate-Do (1976) and Tales of Okinawa\'s Great Masters, made the style and its history widely known.',
      'The style\'s first two kata come from the effort to teach karate in Okinawan schools around 1940: Fukyūgata Ichi was composed by Nagamine, and Fukyūgata Ni by Chōjun Miyagi, the founder of Gōjū-ryū, who taught it as Gekisai Dai Ichi.',
    ],
    principles: ['Natural movement, speed and light footwork.', 'Karate as moral education as well as physical training.'],
    characteristics: ['Natural, relatively high stances.', 'Yakusoku kumite: prearranged partner drills devised by Nagamine.'],
    stances: ['Shizen-dachi (natural stance)', 'Naihanchi-dachi', 'Zenkutsu-dachi (front stance)', 'Neko-ashi-dachi (cat stance)'],
    kata: ['Fukyūgata Ichi', 'Fukyūgata Ni', 'Pinan Shodan–Godan', 'Naihanchi Shodan–Sandan', 'Ānankū', 'Wankan', 'Rōhai', 'Wanshū', 'Passai', 'Gojūshiho', 'Chintō', 'Kūsankū'],
    kataNote: 'The eighteen kata of the style.',
    training: 'Kata, yakusoku kumite and free sparring.',
    organisations: ['World Matsubayashi-ryū Karate-dō Association'],
    related: ['shorin-ryu', 'kobayashi-ryu'],
    references: [
      { title: 'The Essence of Okinawan Karate-Do (Shorin-Ryu)', author: 'Shōshin Nagamine', publisher: 'Charles E. Tuttle', year: '1976', kind: 'primary' },
      NAGAMINE_TALES,
      WIKI('Matsubayashi-ryū'),
    ],
    depth: 'full',
    mmakf: 'not-taught',
  },
  {
    slug: 'kobayashi-ryu',
    name: 'Kobayashi-ryū',
    nameJa: '小林流',
    meaning: '"Small forest style", one way of writing Shōrin.',
    alsoKnownAs: ['Kobayashi-ryu', 'Kobayashi Shorin-ryu', 'Shorin-ryu Kobayashi'],
    tradition: 'okinawan',
    roots: ['Shuri-te'],
    parent: 'shorin-ryu',
    founders: [{ name: 'Chōshin Chibana', nameJa: '知花朝信', years: '1885–1969' }],
    founded: '1933, Okinawa',
    origin: 'Okinawa, through Chōshin Chibana, a long-time student of Ankō Itosu.',
    summary: 'The branch of Shōrin-ryū founded by Chōshin Chibana, which preserves the Shuri-te of Ankō Itosu. Several of the largest Okinawan Shōrin-ryū organisations descend from it.',
    history: [
      'Chōshin Chibana trained under Ankō Itosu for many years and opened his own dojo in Shuri. In 1933 he named his style Shōrin-ryū, writing it with the characters for "small forest".',
      'He became one of the most senior figures in post-war Okinawan karate, and his students founded several of the main Shōrin-ryū associations.',
    ],
    principles: ['The Shuri-te of Ankō Itosu, preserved through kata.'],
    characteristics: ['Natural stances and fast, direct technique.', 'Naihanchi and the Pinan kata as foundations.'],
    stances: ['Shizen-dachi (natural stance)', 'Naihanchi-dachi'],
    kata: ['Naihanchi Shodan–Sandan', 'Pinan Shodan–Godan', 'Passai', 'Kūsankū', 'Chintō', 'Gojūshiho'],
    kataNote: 'The Itosu-line kata most widely taught; each organisation adds others.',
    training: 'Kata, applications and sparring.',
    organisations: ['Okinawa Shōrin-ryū associations descending from Chibana'],
    related: ['shorin-ryu', 'matsubayashi-ryu'],
    references: [BISHOP, WIKI('Chōshin_Chibana')],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'seibukan',
    name: 'Seibukan',
    nameJa: '聖武館',
    meaning: '"Hall of the sacred martial way".',
    alsoKnownAs: ['Shorin-ryu Seibukan', 'Seibukan karate'],
    tradition: 'okinawan',
    roots: ['Shuri-te', 'Tomari-te'],
    parent: 'shorin-ryu',
    founders: [{ name: 'Zenryō Shimabukuro', nameJa: '島袋善良', years: '1908–1969' }],
    founded: 'Twentieth century, Okinawa',
    origin: 'Okinawa, through Zenryō Shimabukuro, a student of Chōtoku Kyan.',
    summary: 'A branch of Shōrin-ryū that preserves the teaching of Chōtoku Kyan through his student Zenryō Shimabukuro and his son Zenpō Shimabukuro.',
    history: [
      'Zenryō Shimabukuro trained under Chōtoku Kyan, one of the best-known Okinawan teachers of the early twentieth century, and opened the Seibukan dojo.',
      'His son Zenpō Shimabukuro continued the school and taught it internationally.',
    ],
    principles: ['The Kyan line of Shuri-te and Tomari-te.'],
    characteristics: ['Kyan\'s versions of the kata, with their evasive footwork.'],
    stances: [],
    kata: ['Seisan', 'Naihanchi', 'Ānankū', 'Wanshū', 'Passai', 'Gojūshiho', 'Chintō', 'Kūsankū'],
    kataNote: 'The Kyan-line kata most associated with the school; to be confirmed by a teacher of the style.',
    training: 'Kata, applications and sparring.',
    organisations: ['Seibukan associations'],
    related: ['shorin-ryu', 'shobayashi-ryu'],
    references: [WIKI('Seibukan')],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'shobayashi-ryu',
    name: 'Shōbayashi-ryū',
    nameJa: '少林流',
    meaning: '"Small forest style", another reading of Shōrin.',
    alsoKnownAs: ['Shobayashi-ryu', 'Shobayashi Shorin-ryu', 'Shobayashi ryu'],
    tradition: 'okinawan',
    roots: ['Shuri-te', 'Tomari-te'],
    parent: 'shorin-ryu',
    founders: [{ name: 'Eizō Shimabukuro', nameJa: '島袋永三', years: '1925–2017' }],
    founded: 'Twentieth century, Okinawa',
    origin: 'Okinawa, through Eizō Shimabukuro, the younger brother of Tatsuo Shimabuku, founder of Isshin-ryū.',
    summary: 'A branch of Shōrin-ryū in the line of Chōtoku Kyan, taught on Okinawa by Eizō Shimabukuro, the younger brother of the founder of Isshin-ryū.',
    history: [
      'Eizō Shimabukuro trained in the Shōrin-ryū of the Kyan line and with other Okinawan teachers, and taught his own branch on Okinawa and to many overseas students.',
    ],
    principles: ['The Kyan line of Shuri-te and Tomari-te.'],
    characteristics: [],
    stances: [],
    kata: [],
    kataNote: 'The kata list will be added after review by a teacher of the style.',
    training: 'Kata, applications and sparring.',
    organisations: [],
    related: ['shorin-ryu', 'isshin-ryu', 'seibukan'],
    references: [WIKI('Shōrin-ryū')],
    depth: 'brief',
    mmakf: 'not-taught',
  },
  {
    slug: 'shorei-ryu',
    name: 'Shōrei-ryū',
    nameJa: '昭霊流',
    meaning: 'A historical name for the heavier, power-oriented methods associated with Naha.',
    alsoKnownAs: ['Shorei-ryu', 'Shorei ryu', 'Shoreiryu'],
    tradition: 'historical',
    roots: ['Naha-te'],
    founders: [],
    origin: 'A classification used in early twentieth-century writing about Okinawan karate.',
    summary: 'A name used in early writing about karate, including Gichin Funakoshi\'s first book of 1922, for the slower, heavier, strength-building methods associated with Naha, contrasted with the quicker Shōrin-ryū. Several unrelated modern schools also use the name.',
    history: [
      'Early writers on karate described two broad currents: Shōrin-ryū, light and quick, and Shōrei-ryū, heavier and suited to building strength. The division corresponds loosely to Shuri-te and Naha-te.',
      'Today the name Shōrei-ryū is used by several schools with different lineages, so a school\'s own history should be checked rather than assumed.',
    ],
    principles: ['Strength and stability; the heavier of the two historical currents.'],
    characteristics: [],
    stances: [],
    kata: [],
    kataNote: 'As a historical classification it has no single kata list.',
    training: 'Not applicable to the historical classification; modern schools differ.',
    organisations: [],
    related: ['goju-ryu', 'shorin-ryu'],
    references: [
      { title: 'Ryūkyū Kenpō: Karate', author: 'Gichin Funakoshi', year: '1922', kind: 'primary' },
      BISHOP,
    ],
    depth: 'brief',
    mmakf: 'not-taught',
  },
];

/** The overview shown on /styles: what a style is and how the traditions relate. Reviewed like a profile. */
export const STYLES_OVERVIEW = {
  slug: 'overview',
  title: 'Karate styles: how the traditions relate',
  sections: [
    {
      heading: 'What a karate style is',
      paragraphs: [
        'A style (ryū, 流) is a school of karate with its own founder, kata, methods and teaching line. A branch of a style is often called a ha (派), and an association that organises a style is often called a kai (会). Styles share most basic techniques; they differ in their kata, their stances, how they spar and what they emphasise.',
      ],
    },
    {
      heading: 'Okinawan roots',
      paragraphs: [
        'Karate grew up on Okinawa, in the old Ryūkyū Kingdom, from local fighting arts and from Chinese martial arts learned through contact with southern China, especially Fujian. By the nineteenth century three local currents were recognised, named after their towns: Shuri-te, Naha-te and Tomari-te.',
        'The name was first written 唐手, "Chinese hand", and later 空手, "empty hand". Okinawan teachers agreed on the second form at a meeting in Naha on 25 October 1936, a date Okinawa now marks as Karate Day.',
      ],
    },
    {
      heading: 'The Japanese mainland styles',
      paragraphs: [
        'From 1922 Okinawan teachers took karate to mainland Japan: Gichin Funakoshi to Tokyo, and soon after Kenwa Mabuni, Chōjun Miyagi and Chōki Motobu. Shotokan, Shitō-ryū and Wadō-ryū were founded there, and Gōjū-ryū spread there. These four are often called the four major styles of Japanese karate, and the Japan Karatedo Federation, founded in 1964, brought them together.',
      ],
    },
    {
      heading: 'Full-contact karate',
      paragraphs: [
        'In 1964 Masutatsu Ōyama founded Kyokushin, in which fighters spar with full-power strikes and kicks. Kyokushin and the styles that grew from it are called knockdown or full-contact karate, and they compete under their own rules.',
      ],
    },
    {
      heading: 'Sport karate',
      paragraphs: [
        'Sport karate is competition under a common set of rules, open to practitioners of every style. The World Karate Federation\'s rules have two disciplines: kata, judged on performance, and kumite, point sparring with controlled contact. Karate was part of the Tokyo 2020 Olympic Games, held in 2021.',
      ],
    },
    {
      heading: 'Kobudō',
      paragraphs: [
        'Kobudō is the Okinawan art of traditional weapons, such as the bō (staff), sai, tonfa, nunchaku and kama. It is a separate tradition from empty-hand karate, though many karate schools teach it alongside.',
      ],
    },
    {
      heading: 'Karate and other martial arts',
      paragraphs: [
        'Karate is a striking art: punches, strikes, kicks and blocks, with throws and locks in some styles. Judo, founded by Jigorō Kanō in 1882, is a throwing and grappling art; jūjutsu is the older Japanese family of grappling arts. Taekwondo is a Korean art, developed in the 1950s, that drew partly on karate and emphasises kicking. Kung fu is a general name for Chinese martial arts, some of which influenced Okinawan karate. Kickboxing is a combat sport that combines karate-style technique with boxing.',
      ],
    },
  ],
  references: [
    { title: 'Karate-Dō: My Way of Life', author: 'Gichin Funakoshi', publisher: 'Kodansha International', year: '1975', kind: 'primary' },
    BISHOP,
    MCCARTHY,
    WIKI('Karate'),
  ] as StyleReference[],
};

export const STYLE_BY_SLUG = new Map(KARATE_STYLES.map((s) => [s.slug, s]));

/** Every profile and the overview: the units a reviewer approves. */
export function reviewUnits(): Array<{ slug: string; title: string }> {
  return [{ slug: STYLES_OVERVIEW.slug, title: 'Overview: how the traditions relate' }, ...KARATE_STYLES.map((s) => ({ slug: s.slug, title: s.name }))];
}

/** The content a reviewer approves, as one stable string. */
export function reviewContent(slug: string): string | null {
  if (slug === STYLES_OVERVIEW.slug) return JSON.stringify(STYLES_OVERVIEW);
  const style = STYLE_BY_SLUG.get(slug);
  return style ? JSON.stringify(style) : null;
}
