/**
 * The public, cross-discipline martial-arts directory. Copy is MMAKF's own
 * concise synthesis; every profile carries primary-source links for the facts
 * it uses. The directory is deliberately a set of substantive editorial
 * records, not a matrix of keyword/location permutations.
 */
export interface MartialArtsSource {
  title: string;
  publisher: string;
  url: string;
}

export interface MartialArtsEntry {
  slug: string;
  name: string;
  origin: string;
  family: 'striking' | 'grappling' | 'mixed' | 'traditional';
  summary: string;
  focus: string[];
  body: string[];
  sources: MartialArtsSource[];
  related?: Array<{ label: string; href: string }>;
}

export const MARTIAL_ARTS: MartialArtsEntry[] = [
  {
    slug: 'karate', name: 'Karate', origin: 'Okinawa, Japan', family: 'striking',
    summary: 'A family of striking arts with Okinawan roots. Schools differ in lineage, kata, distance, training method and competition rules.',
    focus: ['Kata and fundamentals', 'Strikes, blocks and kicks', 'Several distinct lineages'],
    body: [
      'Karate is not a single uniform syllabus. It is a family of related traditions whose modern development is closely tied to Okinawa and the later spread of karate in Japan and around the world. A school’s name is only a starting point: its teacher, lineage, training culture and rules matter too.',
      'Many karate schools teach kihon (fundamentals), kata (prearranged forms) and kumite (partner practice or sparring). How much time each receives depends on the school. Competition rules also vary: a point-sparring bout, a full-contact bout and a traditional dojo exercise are different activities.',
      'For a new student, a useful first question is what a normal class looks like and how beginners are introduced to partner work. Ask how the instructor handles contact, protective equipment, grading and missed classes. Visit a class before buying a uniform or protective gear; the school can tell you what is required and when.',
      'MMAKF teaches Shotokan karate. Its technical library covers kata, stances, techniques, kumite and dojo terminology. The karate styles directory introduces other karate lineages; its profiles should be read as a starting point, not as a verdict about which one is best.',
    ],
    sources: [
      { title: 'Supreme Master Funakoshi Gichin', publisher: 'Japan Karate Association', url: 'https://www.jka.or.jp/en/about-jka/supreme-master-funakoshi-gichin/' },
      { title: 'Competition rules and official documents', publisher: 'World Karate Federation', url: 'https://www.wkf.net/documents' },
    ],
    related: [{ label: 'Shotokan technical library', href: '/encyclopaedia' }, { label: 'Karate styles', href: '/styles' }],
  },
  {
    slug: 'judo', name: 'Judo', origin: 'Japan', family: 'grappling',
    summary: 'A Japanese budō and grappling sport developed by Kanō Jigorō at the Kōdōkan in 1882, with throwing and ground-control practice.',
    focus: ['Throws and takedowns', 'Pins, holds and submissions', 'Breakfalls and partner practice'],
    body: [
      'Judo was developed by Kanō Jigorō, who opened the Kōdōkan in 1882. The International Judo Federation describes it as a method of physical, intellectual and moral education that grew from earlier Japanese combat traditions. Judo later became an Olympic sport at the Tokyo Games in 1964.',
      'Judo practice combines nage-waza (throwing techniques) and katame-waza (ground-control techniques). Students also learn ukemi, the methods for falling safely, before training throws at speed. Randori is free practice with a partner; kata uses set forms. A class normally builds these skills in stages under a coach’s supervision.',
      'Competition rules define which techniques score and which are restricted. They can change, so a student preparing for a specific event should use that event’s current rulebook rather than an old summary. A club should explain its beginner pathway, partner matching, hygiene requirements and what uniform to bring.',
      'Judo is a good example of why martial arts should not be sorted into a single “best style” ranking. Its central practice is close-range grappling, which differs from striking arts such as karate or taekwondo. People can compare class structure, coaching, safety and personal goals instead.',
    ],
    sources: [{ title: 'History and culture of judo', publisher: 'International Judo Federation', url: 'https://ijf.org/page/history-and-culture/2/history' }, { title: 'Judo techniques: Gokyo no Waza', publisher: 'International Judo Federation', url: 'https://judo.ijf.org/' }],
  },
  {
    slug: 'taekwondo', name: 'Taekwondo', origin: 'Korea', family: 'striking',
    summary: 'A Korean martial art with multiple organisations and practice formats; World Taekwondo competition emphasizes fast kicking exchanges.',
    focus: ['Kicking and footwork', 'Patterns or forms in many schools', 'Sport and traditional practice'],
    body: [
      'Taekwondo developed in Korea and is practised both as a martial art and as a sport. The name covers more than one organisation and competition system. World Taekwondo is the international federation for the Olympic sport format; other groups maintain their own curricula and rules. A school’s affiliation therefore matters when you want to compete or follow a particular syllabus.',
      'In World Taekwondo sparring, athletes use controlled kicking and punching under a defined ruleset, with protective equipment and electronic scoring in major events. Many schools also teach patterns, basic techniques, partner exercises, self-defence applications and breaking. The balance between these parts differs by instructor and organisation.',
      'A beginner can ask which rules the club follows, whether it offers non-competitive classes, what protective equipment is provided and when students are expected to buy their own. A well-run first class should explain contact levels and pair students appropriately; you do not need to purchase competition equipment before trying the class.',
      'World Taekwondo’s statutes record its founding in 1973, its Olympic demonstration appearances in Seoul 1988 and Barcelona 1992, and its place as an official Olympic sport from Sydney 2000. Those dates describe the World Taekwondo pathway, not every taekwondo organisation.',
    ],
    sources: [{ title: 'World Taekwondo statutes, effective September 2024', publisher: 'World Taekwondo', url: 'https://www.worldtaekwondo.org/att_file/documents/STATUTES%20%28September%2030%2C%202024%29_revised.pdf' }, { title: 'Competition results and Olympic events', publisher: 'World Taekwondo Results', url: 'https://results.worldtaekwondo.org/competitions' }],
  },
  {
    slug: 'wushu', name: 'Wushu', origin: 'China', family: 'traditional',
    summary: 'An umbrella term for a wide range of Chinese martial practices, including traditional systems and modern sport formats such as taolu and sanda.',
    focus: ['Many regional traditions', 'Taolu forms and performance', 'Sanda sparring competition'],
    body: [
      'Wushu is a broad Chinese term for martial arts, not the name of one uniform style. Traditional practice includes many systems developed in different places and communities. The International Wushu Federation distinguishes traditional wushu from modern sport competition, which includes taolu routines and sanda bouts.',
      'Taolu is a judged routine of prescribed or choreographed movements. Sanda is a combat-sport format involving striking and throws under competition rules. A school teaching traditional kungfu may have a very different class structure from a sport-wushu team, so it helps to ask what the school actually practises and which organisation’s rules it follows.',
      'Some wushu schools include weapons forms. Training weapons, performance props and competition equipment are not interchangeable, and they should only be used under qualified instruction. Beginners should not buy a weapon because a video or product page says it is “traditional”; first check the coach’s class policy and the venue’s safety rules.',
      'The IWUF’s overview traces wushu through a long and diverse history and describes how it developed into organised sport. The federation’s pages are useful for understanding its competition categories, but no short directory entry can represent every Chinese martial lineage.',
    ],
    sources: [{ title: 'Sport Wushu', publisher: 'International Wushu Federation', url: 'https://www.iwuf.org/en/sport-wushu/' }, { title: 'Traditional Wushu', publisher: 'International Wushu Federation', url: 'https://www.iwuf.org/en/sport-wushu/traditional-wushu/' }],
  },
  {
    slug: 'brazilian-jiu-jitsu', name: 'Brazilian jiu-jitsu', origin: 'Brazil', family: 'grappling',
    summary: 'A grappling discipline centred on positional control and submissions, trained through technical practice and live rounds under a school’s rules.',
    focus: ['Ground positions and control', 'Escapes and submissions', 'Gi and no-gi formats'],
    body: [
      'Brazilian jiu-jitsu (BJJ) is a grappling discipline in which students practise taking position, maintaining control, escaping and applying submissions. Classes often combine a technical lesson with controlled live rounds. Some schools focus on competition; others emphasize recreation, self-defence or general skill development.',
      'Gi classes use a uniform that provides grips; no-gi classes use athletic clothing and a different grip game. Competition rule sets vary by organizer, belt, age and division. A movement that is permitted for one group may be restricted for another, so competitors should consult the current event rules and ask their coach about eligibility.',
      'For a first class, ask whether the academy lends a clean gi, what clothing is acceptable for no-gi, and how beginners opt out of live rounds. Mats are shared spaces: nail care, clean clothing and prompt attention to skin concerns are basic etiquette. A responsible instructor explains partner conduct and how to stop a drill.',
      'The International Brazilian Jiu-Jitsu Federation publishes competition rules and graduation guidance. These documents describe that federation’s framework; a local academy may use another system. Confirm the academy’s affiliation before treating any belt chart or tournament policy as universal.',
    ],
    sources: [{ title: 'Rule book and official resources', publisher: 'International Brazilian Jiu-Jitsu Federation', url: 'https://ibjjf.com/books-videos' }, { title: 'Graduation system', publisher: 'International Brazilian Jiu-Jitsu Federation', url: 'https://ibjjf.com/graduation-system' }],
  },
  {
    slug: 'wrestling', name: 'Wrestling', origin: 'Practised in many regions and rule systems', family: 'grappling',
    summary: 'A family of grappling sports; Olympic wrestling includes freestyle and Greco-Roman for men and freestyle for women.',
    focus: ['Takedowns and throws', 'Control and pins', 'Freestyle and Greco-Roman rules'],
    body: [
      'Wrestling is a family of grappling sports with rules shaped by their communities and governing bodies. In United World Wrestling competition, freestyle allows attacks involving the legs, while Greco-Roman restricts holds below the waist and the use of the legs to attack. These rules create different tactical problems even though both formats aim to control and pin an opponent.',
      'Training typically develops stance, hand-fighting, takedowns, defense, top control and escapes. Sessions often include partner drills and live wrestling. A student should ask how a club introduces live rounds, how partners are selected and what footwear or clothing the room requires.',
      'Wrestling shoes, headgear and a singlet may be used in competition, but practice requirements are set by the club and event. Buy only the items your coach says are needed. A beginner can usually learn the basics before committing to competition-specific kit.',
      'International rules and competition categories can change. The current United World Wrestling rules and the event’s own instructions take priority over older articles, especially for age divisions, uniforms and scoring.',
    ],
    sources: [{ title: 'The sport', publisher: 'United World Wrestling', url: 'https://uww.org/about-uww/sport' }, { title: 'Wrestling disciplines', publisher: 'United World Wrestling', url: 'https://uww.org/disciplines' }],
  },
  {
    slug: 'boxing', name: 'Boxing', origin: 'A sport with ancient roots and modern international rules', family: 'striking',
    summary: 'A combat sport based on punches, footwork, defense and ringcraft, with rules and protective requirements that depend on the competition format.',
    focus: ['Punching and defense', 'Footwork and timing', 'Recreational and competitive classes'],
    body: [
      'Boxing trains punching, defense, footwork, timing and ringcraft. A boxing class may be non-contact fitness practice, technical partner work, controlled sparring or preparation for competition. Ask which kind of class is being offered; the word “boxing” alone does not tell you the contact level.',
      'Coaches teach skills progressively, often using shadowboxing, bag work, pads and partner drills. Sparring should be supervised, agreed by the participants and matched to the students’ experience. A new student should not feel pressured to spar or to buy a full kit before the coach has explained the class.',
      'Gloves, hand wraps, mouthguards and head protection may be required depending on the training and competition rules. The club should explain fit, cleaning and when each item is needed. Equipment that is too large, damaged or shared without hygiene controls can create avoidable problems.',
      'International competition governance has changed over time. World Boxing describes its role within the Olympic Movement and publishes current organisational information. For an event, always check the relevant national federation and event regulations rather than relying on a generic equipment list.',
    ],
    sources: [{ title: 'About World Boxing', publisher: 'World Boxing', url: 'https://worldboxing.org/about/' }],
  },
  {
    slug: 'muaythai', name: 'Muaythai', origin: 'Thailand', family: 'striking',
    summary: 'A Thai martial art and combat sport with a strong cultural dimension; modern international competition is governed by distinct rule sets.',
    focus: ['Punches, kicks, knees and elbows', 'Clinch work in permitted formats', 'Wai kru and cultural practice'],
    body: [
      'Muaythai is a Thai martial art and combat sport. IFMA describes a practice that connects competition with cultural heritage, education and values such as respect and fair play. Some promotional descriptions call it “the science of eight limbs”; the actual techniques and contact allowed depend on the class and ruleset.',
      'Training can include shadowboxing, pads, bag work, footwork, clinch drills and conditioning. Beginners may attend non-contact classes first. Ask whether a class includes sparring, how contact is controlled and what protective equipment is needed for the specific activity. You do not need to buy every item sold as “Muaythai gear” before attending.',
      'Muaythai also has ceremonial and cultural elements, including wai kru in some settings. A respectful school explains the meaning and context rather than presenting these practices as decoration. Traditions and competition formats vary, and a short guide cannot capture every regional practice.',
      'IFMA’s official pages give a useful reference for its international competition pathway and its descriptions of Muaythai disciplines. Local rules and equipment requirements still need to be checked with the organizer and coach.',
    ],
    sources: [{ title: 'About IFMA', publisher: 'International Federation of Muaythai Associations', url: 'https://muaythai.sport/organisation/about-us/' }, { title: 'Muaythai disciplines', publisher: 'International Federation of Muaythai Associations', url: 'https://muaythai.sport/about-muaythai/muaythai-disciplines/' }],
  },
  {
    slug: 'indian-martial-arts', name: 'Indian martial traditions', origin: 'Across India', family: 'traditional',
    summary: 'India has many distinct regional martial traditions. Government sports programmes identify several indigenous disciplines for promotion and development.',
    focus: ['Regional traditions and lineages', 'Armed and unarmed practice', 'Distinct local histories'],
    body: [
      'There is no single Indian martial art. India’s martial traditions developed in different regions and communities and have different training methods, histories and cultural settings. A useful starting point is to learn each tradition on its own terms rather than combine them into one generic category.',
      'The Sports Authority of India and the Ministry of Youth Affairs and Sports identify Kalaripayattu, Gatka, Thang-Ta, Mallakhamb and Silambam among indigenous disciplines supported under Khelo India initiatives. That list describes a government sports-development programme; it is not a complete inventory of India’s martial history.',
      'These practices can include empty-hand work, stick or weapon training, movement, performance and competition. What a student encounters depends on the tradition, school and teacher. Ask who teaches the class, what lineage or organization they represent, how training tools are controlled and what the beginner curriculum covers.',
      'This directory presents separate starting points for Kalaripayattu, Gatka, Thang-Ta and Silambam. Its summaries are deliberately limited to claims supported by cited sources. Local teachers and cultural practitioners are essential sources for details that official sport pages do not document.',
    ],
    sources: [{ title: 'Sports Authority of India', publisher: 'Sports Authority of India, Ministry of Youth Affairs and Sports', url: 'https://sportsauthorityofindia.nic.in/' }, { title: 'Khelo India support for traditional and indigenous sports', publisher: 'Sports Authority of India', url: 'https://sportsauthorityofindia.nic.in/sai_new/public/assets/uploads/documents/0513c0de-92b8-4872-870f-e88aec27b821.pdf' }],
  },
  {
    slug: 'kalaripayattu', name: 'Kalaripayattu', origin: 'Kerala, India', family: 'traditional',
    summary: 'A martial art associated with Kerala and included by India’s sports authorities among traditional disciplines supported for development.',
    focus: ['Regional Kerala tradition', 'Movement and conditioning', 'Training varies by school'],
    body: [
      'Kalaripayattu is a martial tradition associated with Kerala. India’s Sports Authority identifies it among traditional and indigenous disciplines supported through sports-development programmes. This official recognition is a reliable point of reference for its present-day sporting context, while detailed lineage histories are best learned from qualified practitioners and specialist scholarship.',
      'Training content and progression can vary by school. A prospective student should ask about the instructor’s lineage, the first months of practice, whether classes use weapons or partner contact, and what safety measures are used. Do not assume a performance demonstration represents a beginner lesson or the full curriculum.',
      'If a school includes sticks, blades or other training tools, follow the instructor’s rules and do not practise independently with improvised equipment. The right time to purchase anything depends on the class and the teacher’s guidance.',
      'A short online article cannot settle disputed historical claims. This entry separates the official sports-programme fact from broader interpretations and points readers toward source material rather than presenting one contested origin story as certain.',
    ],
    sources: [{ title: 'Traditional and indigenous sports', publisher: 'Sports Authority of India', url: 'https://sportsauthorityofindia.nic.in/' }, { title: 'Khelo India support for Kalaripayattu', publisher: 'Sports Authority of India', url: 'https://sportsauthorityofindia.nic.in/sai_new/public/assets/uploads/documents/0513c0de-92b8-4872-870f-e88aec27b821.pdf' }],
  },
  {
    slug: 'gatka', name: 'Gatka', origin: 'Punjab, India', family: 'traditional',
    summary: 'A martial tradition associated with Punjab, practised in cultural and sporting settings and recognized in Indian indigenous-sport programmes.',
    focus: ['Stick and weapon forms in some schools', 'Cultural and sporting practice', 'Instructor-led equipment use'],
    body: [
      'Gatka is a martial tradition associated with Punjab. The Sports Authority of India has included Gatka among indigenous disciplines in its traditional-sports development work. Practice may be presented in cultural, demonstration or sporting settings; a school’s curriculum and competition rules should be checked directly.',
      'Some Gatka practice uses sticks or other training implements. These are training tools, not toys. A beginner should receive instruction on distance, control, protective equipment and how the class is supervised before taking part in partner drills.',
      'Ask a school how it teaches the cultural context of the practice, what the first class involves and whether equipment is provided. Buying a stick or protective kit before a trial class is usually unnecessary; follow the instructor’s specifications if the student continues.',
      'The sources linked here establish the current Indian sports-programme context. They do not replace oral history or the knowledge held by Gatka practitioners and organizations.',
    ],
    sources: [{ title: 'Indigenous sports and martial arts', publisher: 'Sports Authority of India', url: 'https://sportsauthorityofindia.nic.in/' }, { title: 'Khelo India support for Gatka', publisher: 'Sports Authority of India', url: 'https://sportsauthorityofindia.nic.in/sai/assets/news/1632978677_KI_20th%20Dec%20-%20Copy.pdf' }],
  },
  {
    slug: 'thang-ta', name: 'Thang-Ta', origin: 'Manipur, India', family: 'traditional',
    summary: 'A martial tradition of Manipur recognized among India’s indigenous sports; classes and demonstrations may include weapon forms.',
    focus: ['Manipuri martial tradition', 'Weapon forms in some practice', 'School-specific progression'],
    body: [
      'Thang-Ta is a martial tradition associated with Manipur. India’s Sports Authority lists it among indigenous sports and martial arts receiving support through national sports programmes. That is a grounded description of its modern development context; more detailed historical accounts should be attributed to qualified sources and practitioners.',
      'Some practice and demonstrations include weapons forms. A beginner should learn the school’s etiquette and safety rules before handling training tools. Ask whether a first class is introductory, what equipment is supplied and how the instructor supervises partner practice.',
      'Training can differ between cultural performance groups, community schools and competition pathways. Before enrolling, ask what the regular class teaches and how progress is assessed. A video clip or event demonstration may show only one part of a broader tradition.',
      'Use only the equipment specified by the teacher. Avoid sharp or improvised weapons and do not practise partner weapon drills outside a supervised class.',
    ],
    sources: [{ title: 'Indigenous sports and martial arts', publisher: 'Sports Authority of India', url: 'https://sportsauthorityofindia.nic.in/' }, { title: 'Khelo India support for Thang-Ta', publisher: 'Sports Authority of India', url: 'https://sportsauthorityofindia.nic.in/sai/assets/news/1632978677_KI_20th%20Dec%20-%20Copy.pdf' }],
  },
  {
    slug: 'silambam', name: 'Silambam', origin: 'Tamil Nadu, India', family: 'traditional',
    summary: 'A South Indian martial tradition commonly associated with staff practice and identified by India’s sports authorities for indigenous-sport promotion.',
    focus: ['Staff-based practice in many schools', 'Timing and distance', 'Traditional and modern sport settings'],
    body: [
      'Silambam is a martial tradition associated with Tamil Nadu and is widely known for staff practice. The Sports Authority of India includes Silambam among indigenous disciplines identified for promotion. The exact syllabus and lineage depend on the school, so students should ask a local teacher to explain the tradition they teach.',
      'Staff practice depends on control, timing and safe distance. Training implements should be chosen and used under instruction. A new student should ask whether the class supplies a practice staff, what protective gear is required and how partner drills are introduced.',
      'Modern competitions and demonstrations may use their own rules. A competition format is one expression of the practice, not a complete account of every school. Check the event’s current rules before buying equipment or preparing for an examination.',
      'The online sources cited here document current recognition in Indian sports policy. For lineage, terminology and local practice, seek instruction from a teacher whose background and organization can be discussed openly.',
    ],
    sources: [{ title: 'Indigenous sports and martial arts', publisher: 'Sports Authority of India', url: 'https://sportsauthorityofindia.nic.in/' }, { title: 'Traditional sports promotion', publisher: 'Sports Authority of India', url: 'https://sportsauthorityofindia.nic.in/' }],
  },
];

export const MARTIAL_ART_FAMILY: Record<MartialArtsEntry['family'], string> = {
  striking: 'Striking arts', grappling: 'Grappling arts', mixed: 'Mixed formats', traditional: 'Traditional and cultural arts',
};

