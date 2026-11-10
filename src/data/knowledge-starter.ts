// Starting drafts for the Knowledge Centre.
//
// Researched first drafts, written to be checked, not published as they stand.
// The office loads them at /admin/knowledge ("Load the starting drafts"); each
// becomes an ordinary DRAFT and reaches the public only after a second person
// reviews it against the editorial checklist and its references. Where the
// sources disagree (a date, a name), the text says so instead of choosing.
//
// The owner, 10 November 2026: "the most authentic … dig it from everywhere".
// Authentic here means: every claim traceable to a listed source, legend named
// as legend, and nothing claimed for MMAKF that it does not do.

import type { ReferenceInput } from '@/db/knowledge';

export interface StarterArticle {
  slug: string;
  category: string;
  title: string;
  summary: string;
  bodyMarkdown: string;
  references: ReferenceInput[];
}

export const STARTER_AUTHOR = 'MMAKF Editorial Team';

const JKA_FUNAKOSHI: ReferenceInput = { title: 'Supreme Master Funakoshi Gichin', publisher: 'Japan Karate Association', url: 'https://www.jka.or.jp/en/about-jka/supreme-master-funakoshi-gichin' };
const KYOHAN: ReferenceInput = { title: 'Karate-dō Kyōhan: The Master Text', publisher: 'Funakoshi Gichin, trans. Tsutomu Ohshima, Kodansha International, 1973' };
const WKF: ReferenceInput = { title: 'World Karate Federation', publisher: 'WKF (statutes, rules and the official kata list)', url: 'https://www.wkf.net' };

export const STARTER_ARTICLES: StarterArticle[] = [
  {
    slug: 'shotokan-lineage-from-shuri-to-the-world',
    category: 'history',
    title: 'From Shuri to the world: the lineage of Shotokan karate',
    summary: 'How an art taught in Shuri, Okinawa, became Shotokan: Funakoshi Gichin, his teachers, the change of name to "empty hand", and the Japan Karate Association.',
    bodyMarkdown: [
      'Shotokan is the style of karate MMAKF teaches. Its line runs from the old Ryukyu Kingdom, now Okinawa Prefecture of Japan, through one teacher, Funakoshi Gichin, to dojos on every continent. This article traces that line and marks where the evidence is firm and where accounts differ.',
      '',
      '# Okinawa and "te"',
      'Before it was called karate, the fighting art of Okinawa was known as *te* ("hand") or *tōde* (唐手, "Tang hand" or "China hand"), a name that recorded the influence of Chinese boxing on the islands. Later writers grouped its teachers by town: Shuri, Naha and Tomari. The grouping is a convenience of historians rather than three rival schools, but it is useful: Shotokan descends from the Shuri teachers.',
      '',
      '# Funakoshi Gichin and his teachers',
      'Funakoshi Gichin (1868–1957) was born in Shuri. He trained under two of the most respected teachers of his day, Asato (Azato) Ankō and Itosu Ankō. Itosu is credited with bringing karate into Okinawa\'s schools in the early 1900s and with composing the Pinan kata, the forms Shotokan calls the Heian.',
      '',
      'In 1922 Funakoshi demonstrated karate in Tokyo at a physical-education exhibition organised by Japan\'s Ministry of Education. He stayed in Japan, taught at universities, and wrote books on the art for a Japanese readership, from *Ryūkyū Kenpō: Tōde* (1922) to *Karate-dō Kyōhan* (1935).',
      '',
      '# From "China hand" to "empty hand"',
      'In the 1930s the first character of 唐手 was replaced with 空, "empty", giving 空手: karate, the empty hand. Funakoshi was among its champions, and he added *dō*, "the way", to say that the art trains character as well as fighting. On 25 October 1936 a meeting of Okinawan masters and civic leaders in Naha endorsed the new name. In 2005 the Okinawa Prefectural Assembly declared 25 October "Karate Day" in memory of that meeting.',
      '',
      '# The Shotokan dojo',
      '*Shōtō*, "pine waves", was Funakoshi\'s pen name as a poet. His students called their training hall in Mejiro, Tokyo, the *Shōtōkan*, "Shōtō\'s hall", and the name passed to the style. Accounts differ on the date: construction is placed between 1936 and 1938, and several sources give its formal opening as January 1939. The hall was destroyed in an air raid in 1945.',
      '',
      '# The Japan Karate Association',
      'In 1949 (some accounts say 1948) Funakoshi\'s senior students formed the Japan Karate Association (JKA). Funakoshi was its honorary head; Nakayama Masatoshi became chief instructor and shaped the systematic Shotokan taught today. Nakayama\'s *Best Karate* series remains a standard reference. From the 1960s JKA instructors carried Shotokan to Europe, the Americas and Asia.',
      '',
      '# Shotokan today',
      'Shotokan is one of the four traditions whose kata are performed in World Karate Federation competition, with Gōjū-ryū, Shitō-ryū and Wadō-ryū. At MMAKF the syllabus from white belt to the Dan grades follows the line described here: see the [belt system](/belt-system) and the [kata library](/kata).',
    ].join('\n'),
    references: [
      JKA_FUNAKOSHI,
      { title: 'Karate-dō: My Way of Life', publisher: 'Funakoshi Gichin, Kodansha International, 1975' },
      KYOHAN,
      { title: 'Best Karate (series)', publisher: 'Nakayama Masatoshi, Kodansha International, 1977–1989' },
      { title: 'The Meeting of Okinawan Karate Masters in 1936 (translation and notes)', url: 'https://isshin-concentration.blogspot.com/2019/06/the-meeting-of-okinawan-karate-masters.html' },
    ],
  },
  {
    slug: 'major-karate-styles-compared',
    category: 'history',
    title: 'Shotokan, Gōjū, Shitō, Wadō, Kyokushin: how the major karate styles differ',
    summary: 'The major styles share an Okinawan root and differ in stance, distance, breathing and how they test what they teach. What each founder set out to do.',
    bodyMarkdown: [
      '"Which style is best?" is the question every new student asks. The honest answer is that the major styles share an Okinawan root and differ in emphasis: in stance, in distance, in breathing, and in how they test what they teach. This article sets out those differences as the lineages themselves describe them.',
      '',
      '# Shotokan',
      'Built on the teaching of Funakoshi Gichin (1868–1957), from the Shuri line of Okinawan karate. Shotokan is known for long, deep stances, strong hip rotation, linear movement and *kime*, the instant focus of the whole body at the end of a technique. It is the style MMAKF teaches. See [the lineage of Shotokan](/knowledge/shotokan-lineage-from-shuri-to-the-world).',
      '',
      '# Gōjū-ryū',
      'Founded by Miyagi Chōjun (1888–1953), a student of Higaonna Kanryō of Naha. The name comes from a line in the *Bubishi*, an old Chinese text on boxing: *hō wa gōjū wo donto su*, "the way of inhaling and exhaling is hardness and softness". Gōjū-ryū works at close range with circular blocks, and its kata Sanchin trains breathing and body tension.',
      '',
      '# Shitō-ryū',
      'Founded by Mabuni Kenwa (1889–1952), who studied under both Itosu Ankō of Shuri and Higaonna Kanryō of Naha. The name joins characters from his two teachers\' names: 糸 from Itosu and 東 from Higaonna. Shitō-ryū keeps one of the largest kata curricula of any style.',
      '',
      '# Wadō-ryū',
      'Founded by Ōtsuka Hironori (1892–1982), who trained in Shindō Yōshin-ryū jūjutsu before studying karate with Funakoshi. *Wadō* means "the way of harmony". It favours evasion and *tai sabaki*, moving the body off the line of attack, over force against force.',
      '',
      '# Kyokushin',
      'Founded by Ōyama Masutatsu (1923–1994), who established the International Karate Organization Kyokushinkaikan in 1964. Kyokushin is a full-contact style: its knockdown competition allows punches to the body and kicks to the head, and tests endurance and toughness. It is not one of the traditions performed under World Karate Federation rules.',
      '',
      '# The four traditions of WKF competition',
      'In World Karate Federation kata competition, athletes perform kata from the official list, drawn from Shotokan, Gōjū-ryū, Shitō-ryū and Wadō-ryū. Kumite, sparring, is scored under one set of rules whatever an athlete\'s style.',
      '',
      '# Choosing',
      'A good teacher in any of these lineages will make you better. What matters most is regular training, a teacher whose grade and lineage can be checked, and a syllabus you can follow. You can check an MMAKF grade at [/verify](/verify).',
    ].join('\n'),
    references: [
      KYOHAN,
      { title: 'Bubishi: The Classic Manual of Combat', publisher: 'Patrick McCarthy (trans.), Tuttle Publishing, 2008' },
      { title: 'Traditional Karate-do: Okinawa Goju Ryu, vol. 1', publisher: 'Higaonna Morio, Japan Publications, 1985' },
      WKF,
    ],
  },
  {
    slug: 'india-martial-traditions-evidence',
    category: 'history',
    title: 'India\'s martial traditions: what the evidence says',
    summary: 'From the Dhanurveda to Kalaripayattu, Gatka and Thang-ta: what India\'s sources really record, and why the Bodhidharma story belongs to folklore rather than history.',
    bodyMarkdown: [
      'India has some of the oldest written records of organised combat training in the world, and a living family of martial arts, from Kerala\'s Kalaripayattu to Punjab\'s Gatka and Manipur\'s Thang-ta. It is also the subject of popular claims that do not survive a look at the sources. This article separates the two.',
      '',
      '# What the old texts record',
      'Indian literature describes archery, wrestling and armed combat for well over two thousand years. *Dhanurveda*, "the knowledge of the bow", names a traditional body of military learning, and treatises under that name, with chapters of the *Agni Purāṇa*, discuss archery, weapons and the training of fighters. The epics stage famous wrestling bouts (*malla-yuddha*), such as Bhīma\'s against Jarāsandha in the *Mahābhārata*. The twelfth-century *Mānasollāsa*, attributed to the Chālukya king Someśvara III, describes *vajra-muṣṭi*, a combat sport fought with a knuckle weapon.',
      '',
      '# Living traditions',
      '- **Kalaripayattu** (Kerala) trains the body through stretches, kicks and stances before moving to sticks, blades and the empty hand. The word *kalari* appears in early Tamil (Sangam) poetry, where it means a battlefield or arena. Phillip Zarrilli, who trained in the art for years, traces its recognisable form to around the eleventh and twelfth centuries.',
      '- **Silambam** (Tamil Nadu) is the art of the long bamboo staff.',
      '- **Gatka** (Punjab) is the Sikh art of stick and sword.',
      '- **Thang-ta** (Manipur) takes its name from *thang*, sword, and *ta*, spear.',
      '- **Mallakhamb**, pole and rope gymnastics from Maharashtra and Madhya Pradesh, grew out of wrestlers\' training.',
      '',
      'On 20 December 2020 the Ministry of Youth Affairs and Sports announced that Gatka, Kalaripayattu, Thang-ta and Mallakhamba would be part of the Khelo India Youth Games 2021, which were held in Haryana in June 2022.',
      '',
      '# The Bodhidharma story',
      'A popular story says that Bodhidharma, a monk from India, taught exercises at the Shaolin Monastery in China that became kung fu, and so, eventually, karate. Historians of the Chinese martial arts find no early evidence for it. The earliest records of the monastery do not connect him with fighting, and the *Yijin jing*, the exercise manual later attributed to him, was written in the seventeenth century, probably around 1624. The story belongs to martial-arts folklore, not to its history.',
      '',
      '# What karate owes, and to whom',
      'Karate\'s documented roots are Okinawan, shaped by contact with the boxing of southern China, especially Fujian. India\'s own traditions are remarkable on their own evidence and need no borrowed legends. Respecting them means reading the sources; the books below are the place to start.',
    ].join('\n'),
    references: [
      { title: 'When the Body Becomes All Eyes: Paradigms, Discourses and Practices of Power in Kalarippayattu', publisher: 'Phillip B. Zarrilli, Oxford University Press, New Delhi, 1998' },
      { title: 'The Shaolin Monastery: History, Religion, and the Chinese Martial Arts', publisher: 'Meir Shahar, University of Hawai\'i Press, 2008' },
      { title: 'Gatka, Kalaripayattu, Thang-Ta and Mallakhamba included in Khelo India Youth Games 2021', publisher: 'Press Information Bureau, Ministry of Youth Affairs and Sports, 20 December 2020', url: 'https://pib.gov.in/PressReleasePage.aspx?PRID=1682218' },
      { title: '2021 Khelo India Youth Games: inclusion of indigenous sports', publisher: 'Olympics.com', url: 'https://olympics.com/en/news/khelo-india-youth-games-2021-indigenous-sports-kalaripayattu-mallakhamba-gatka' },
    ],
  },
  {
    slug: 'japanese-of-the-dojo',
    category: 'training',
    title: 'The Japanese of the dojo: words every karateka should know',
    summary: 'Karate is taught in Japanese the world over. The words for the place, the people, the commands and the ideas behind good technique, with the dojo kun.',
    bodyMarkdown: [
      'Karate is taught in Japanese the world over. The words are few, and each one carries a piece of the art\'s manners and method. Learn them and you can follow a class anywhere. For the full glossary, see [Shotokan terminology](/shotokan/terminology).',
      '',
      '# The place and the people',
      '- **Karate-dō** (空手道): "the way of the empty hand".',
      '- **Dōjō** (道場): the training hall; literally "the place of the way".',
      '- **Sensei** (先生): teacher; literally "one born before".',
      '- **Senpai** (先輩) and **kōhai** (後輩): the senior and the junior student.',
      '- **Karateka** (空手家): a person who practises karate.',
      '- **Dōgi** (道着) and **obi** (帯): the training uniform and the belt.',
      '',
      '# Courtesy',
      '- **Rei** (礼): the bow, and courtesy itself. The first of Funakoshi\'s twenty precepts: karate begins and ends with *rei*.',
      '- **Seiza** (正座): the formal kneeling posture.',
      '- **Mokusō** (黙想): quiet reflection, eyes closed, at the start and end of class.',
      '- **Osu** (押忍): a greeting and acknowledgement used in many dojos; its use varies from school to school.',
      '',
      '# Commands you will hear',
      '- **Yōi** (用意): ready.',
      '- **Hajime** (始め): begin.',
      '- **Yame** (止め): stop.',
      '- **Naore** (直れ): return to the starting position.',
      '- **Mawatte** (回って): turn around.',
      '',
      '# The three pillars of training',
      '- **Kihon** (基本): the basics: stances, blocks, strikes and kicks.',
      '- **Kata** (型): prescribed forms, the art\'s textbook of technique.',
      '- **Kumite** (組手): sparring, from step sparring to free fighting.',
      '- **Bunkai** (分解): reading a kata\'s movements as applications.',
      '',
      '# Ideas behind good technique',
      '- **Kime** (極め): focus, the whole body tightening at the instant of impact.',
      '- **Kiai** (気合): the shout that unites breath and effort.',
      '- **Zanshin** (残心): "remaining mind", the alertness kept after a technique.',
      '- **Hikite** (引き手): the pulling hand that returns to the hip.',
      '- **Ma-ai** (間合い): distance, and the timing it controls.',
      '',
      '# Stances',
      '- **Zenkutsu-dachi** (前屈立ち): front stance.',
      '- **Kōkutsu-dachi** (後屈立ち): back stance.',
      '- **Kiba-dachi** (騎馬立ち): straddle, or "horse-riding", stance.',
      '',
      '# Counting to ten',
      'ichi (一), ni (二), san (三), shi or yon (四), go (五), roku (六), shichi or nana (七), hachi (八), ku or kyū (九), jū (十).',
      '',
      '# The dojo kun',
      'Many Shotokan dojos recite the *dōjō kun* (道場訓), five precepts, at the end of class. Each begins *hitotsu*, "one":',
      '',
      '1. *Jinkaku kansei ni tsutomuru koto* (人格完成に努むること): seek perfection of character.',
      '2. *Makoto no michi o mamoru koto* (誠の道を守ること): be faithful.',
      '3. *Doryoku no seishin o yashinau koto* (努力の精神を養うこと): endeavour.',
      '4. *Reigi o omonzuru koto* (礼儀を重んずること): respect others.',
      '5. *Kekki no yū o imashimuru koto* (血気の勇を戒むること): refrain from violent behaviour.',
    ].join('\n'),
    references: [
      KYOHAN,
      { title: 'Dynamic Karate', publisher: 'Nakayama Masatoshi, Kodansha International, 1966' },
      JKA_FUNAKOSHI,
      { title: 'Shotokan terminology', publisher: 'MMAKF', url: '/shotokan/terminology' },
    ],
  },
  {
    slug: 'competition-karate-wuko-to-olympics',
    category: 'kumite',
    title: 'From WUKO to the Olympic Games: how competition karate is organised',
    summary: 'Who runs international karate, how kata and kumite are judged, and how a competitor reaches the world stage.',
    bodyMarkdown: [
      'Competition is one part of karate, not the whole of it, but it is the part most people see. This article explains who runs international karate, what the judges look for, and how a competitor reaches the world stage.',
      '',
      '# One world body',
      'In October 1970 national federations met in Tokyo and founded the World Union of Karate-do Organizations (WUKO); the first World Karate Championships were held there the same year, with teams from thirty-three countries. In the early 1990s WUKO became the World Karate Federation (WKF); sources date the change between 1992 and 1994. The International Olympic Committee recognises the WKF as karate\'s world governing body.',
      '',
      '# The Olympic Games',
      'Karate made its Olympic debut at the Tokyo 2020 Games, held in 2021, with medals in kata and kumite at the Nippon Budokan. It was not on the programme for Paris 2024. Its place at future Games depends on decisions of the IOC and of each host city.',
      '',
      '# Kata and kumite',
      '- **Kata**: an athlete performs a kata from the WKF\'s official list, drawn from the Shotokan, Gōjū-ryū, Shitō-ryū and Wadō-ryū traditions. Judges score each performance, and the rules weigh technical performance (stances, technique, transitions, timing, breathing, focus) more heavily than athletic performance (strength, speed, balance).',
      '- **Kumite**: two athletes score with controlled techniques to permitted targets. A punch or strike scores *yuko* (one point), a kick to the body *waza-ari* (two points), and a kick to the head, or a scoring technique on a thrown or fallen opponent, *ippon* (three points).',
      '',
      '# The road to the world stage',
      'International teams are selected by each country\'s WKF member federation, under its own rules. MMAKF prepares athletes for competition through its [WKF Performance course](/courses/programmes/wkf-performance); national and international selection is the decision of the federation that holds that membership.',
    ].join('\n'),
    references: [
      WKF,
      { title: 'World Karate Federation (history)', publisher: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/World_Karate_Federation' },
      { title: 'Karate at the Olympic Games', publisher: 'Olympics.com', url: 'https://olympics.com/en/sports/karate/' },
    ],
  },
];
