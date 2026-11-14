// The MMAKF Academy catalogue: the lifelong journey, the grades, the schools and
// the careers Karate leads to.
//
// WHAT THIS FILE IS. The configurable structure /courses and its pages render:
// five stages of a lifetime in Karate-Do, all twenty grades from White Belt to
// Judan, ten schools organised by DISCIPLINE (not by belt), and the professional
// pathways. A learner may study in several schools at once; a grade is never
// the same thing as a programme completed, a teaching authorisation or an
// external licence, and this file keeps the four apart.
//
// WHAT IT IS NOT. A price list or a rulebook. Fees are fee CODES, priced by the
// fee register at render time; a fee not approved reads "Fee to be confirmed".
// Minimum times in grade are read from the federation's published grading data
// (the content store's beltGrading, shown on /belt-system) and the kata, kihon
// and kumite of each grade from its syllabus — never restated here, so the two
// cannot disagree.
//
// MMAKF ELIGIBILITY VS EXTERNAL LICENCES. The federation's own rules, as its
// office stated them: coaching, refereeing and judging pathways open from Nidan;
// the technical examiner pathway from Sandan; monthly fees through Sandan; from
// Sandan a practitioner teaches and assists, from Godan leads, and from
// Hachidan guides. A WKF, national-federation, SAI or school-board licence or
// post is issued by that body under its own rules; no MMAKF grade grants one.
//
// INCOME FIGURES are only those a cited source publishes, with the source and
// the date it was checked. Where no reliable figure exists, the page says so.
// MMAKF is not a university and awards no degrees; its certificates are the
// federation's own.

/**
 * The Dan belt moves from black to red: black from I to V Dan, red-and-white
 * (kōhaku) from VI to VIII Dan, and red at IX and X Dan. `belt` is a CSS
 * background, so the two-colour belt is drawn as alternating panels.
 */
const KOHAKU = 'repeating-linear-gradient(90deg, #c62828 0 10px, #f4f4f4 10px 20px)';
const RED_BELT = '#c62828';

export const ACADEMY_PRINCIPLE = 'A black belt is not the destination. It is the beginning of a deeper journey.';
export const SOURCES_CHECKED_ON = '2026-11-08';

export type StageKey = 'foundation' | 'specialised' | 'advanced' | 'senior' | 'legacy';

export interface Stage {
  key: StageKey;
  order: number;
  name: string;
  span: string;
  /** The practitioner's place in the federation during this stage. */
  role: string;
  summary: string;
  focus: string[];
  howYouPay: string;
  /** Fee codes shown with this stage, priced by the register. */
  feeCodes: string[];
  /** Career pathways that open during this stage (slugs). */
  opens: string[];
  /** The grade the stage starts from and the grade that completes it (level slugs). */
  fromLevel: string;
  toLevel: string;
}

export const STAGES: Stage[] = [
  {
    fromLevel: 'white-belt', toLevel: 'shodan',
    key: 'foundation', order: 1, name: 'Foundation', span: 'White Belt → Shodan (I Dan)',
    role: 'Student',
    summary: 'The foundation of Karate-Do: stance, kihon, the Heian kata, controlled kumite and the etiquette that holds them together. It ends at Shodan, which is the true beginning, not the end.',
    focus: ['Kihon: stances, blocks, strikes and kicks', 'The Heian and Tekki kata, then Bassai Dai and Kanku Dai', 'Step sparring to free sparring', 'Reigi: respect, etiquette and discipline', 'Fitness, flexibility and healthy routine'],
    howYouPay: 'A one-time admission, then monthly training — or the Complete Black Belt programme in one place. Each kyu examination has its own fee.',
    feeCodes: ['admission.academy', 'training.online.standard.month', 'training.onsite.standard.student-month', 'course.shotokan.01-taste-the-discipline', 'course.shotokan.02-the-black-belt', 'grading.dan.shodan'],
    opens: [],
  },
  {
    fromLevel: 'shodan', toLevel: 'sandan',
    key: 'specialised', order: 2, name: 'Specialised Mastery', span: 'Shodan (I Dan) → Sandan (III Dan)',
    role: 'Black belt in training; assistant instructor',
    summary: 'Black belt is where real study begins: advanced kata and bunkai, tactical kumite, teaching method, and the first professional pathways. From Nidan, MMAKF\'s coaching, refereeing and judging pathways open.',
    focus: ['Advanced Shotokan kata and bunkai', 'Tactical kumite and competition', 'Teaching method under a senior instructor', 'Rules of kata and kumite', 'Leadership in the dojo'],
    howYouPay: 'Monthly training continues through Sandan, with the Dan examination fees and, if chosen, the Shodan-to-Nidan and Nidan-to-Sandan programmes.',
    feeCodes: ['training.online.standard.month', 'course.shotokan.03a-shodan-to-nidan', 'course.shotokan.03b-nidan-to-sandan', 'course.shotokan.advanced-black-belt', 'grading.dan.nidan', 'grading.dan.sandan'],
    opens: ['assistant-instructor', 'club-instructor', 'kata-judge', 'kumite-referee', 'school-karate-coach', 'national-coaching', 'wkf-coach'],
  },
  {
    fromLevel: 'sandan', toLevel: 'godan',
    key: 'advanced', order: 3, name: 'Advanced Mastery and Teaching', span: 'Sandan (III Dan) → Godan (V Dan)',
    role: 'Instructor, mentor and examiner in training',
    summary: 'The monthly-fee years end at Sandan. From here a practitioner serves: teaching, assisting the federation, mentoring juniors and developing athletes — with paid teaching assignments where the federation appoints them. The technical examiner pathway opens.',
    focus: ['Teaching and mentoring juniors', 'Athlete development', 'Examination standards', 'Programme and syllabus work', 'Personal mastery of the senior kata'],
    howYouPay: 'No monthly training fee. Dan examinations carry their own fees; seminars and specialist programmes are optional.',
    feeCodes: ['grading.dan.yondan', 'grading.dan.godan'],
    opens: ['technical-examiner', 'academy-owner'],
  },
  {
    fromLevel: 'godan', toLevel: 'hachidan',
    key: 'senior', order: 4, name: 'Senior Mastery and Leadership', span: 'Godan (V Dan) → Hachidan (VIII Dan)',
    role: 'Master; leader of the federation\'s technical work',
    summary: 'From Godan a karateka is a master — and still a student of their own teacher. Senior masters lead: technical committees, examination panels, programme design and the governance of the federation, as the technical authority appoints.',
    focus: ['Technical committees and syllabus authority', 'Examination panels, where appointed', 'Mentoring instructors and examiners', 'Institutional leadership'],
    howYouPay: 'Senior grades are conferred by the federation\'s technical authority. Any fee is published by the office.',
    feeCodes: [],
    opens: ['dan-grading-panel', 'federation-leadership'],
  },
  {
    fromLevel: 'hachidan', toLevel: 'judan',
    key: 'legacy', order: 5, name: 'Legacy and Lifetime Guidance', span: 'Hachidan (VIII Dan) → Judan (X Dan)',
    role: 'The light and guide, closest to the head of the system',
    summary: 'The highest grades preserve and pass on the art: guidance for the federation, international mentorship, and the lineage itself. Even a Judan remains a student of Karate-Do.',
    focus: ['Preserving the system and its lineage', 'Guiding the federation\'s masters', 'International mentorship', 'Lifetime contribution'],
    howYouPay: 'Conferred by the federation, not examined on a mat.',
    feeCodes: [],
    opens: [],
  },
];

export interface Level {
  slug: string;
  order: number;
  kind: 'kyu' | 'dan';
  stage: StageKey;
  /** 'White Belt', 'Shodan' … */
  name: string;
  /** '10th Kyu', 'I Dan' … */
  grade: string;
  /** The rank text in the federation's grading data, used to read its minimum time in grade. */
  rankKey: string;
  /** The syllabus row (grade text) this grade studies toward the next one. */
  syllabusGrade: string | null;
  meaning: string;
  focus: string[];
  benefits: string[];
  responsibilities: string[];
  /** Career pathways this grade makes one eligible to BEGIN (slugs). */
  opens: string[];
  /** The examination fee to reach this grade, or null when none is published. */
  gradingFeeCode: string | null;
  belt: string;
}

const kyu = (o: Omit<Level, 'kind' | 'stage' | 'opens' | 'responsibilities'> & { responsibilities?: string[] }): Level =>
  ({ kind: 'kyu', stage: 'foundation', opens: [], responsibilities: ['Train regularly and keep the dojo\'s etiquette', 'Help the grades below you'], ...o });

export const LEVELS: Level[] = [
  kyu({ slug: 'white-belt', order: 1, name: 'White Belt', grade: '10th Kyu', rankKey: '10th Kyu', belt: '#e8e8e8', syllabusGrade: '10th → 9th Kyu', gradingFeeCode: null,
    meaning: 'The beginner\'s mind. Everything is new, and that is the point: the white belt learns how to stand, how to move and how to bow.',
    focus: ['How to stand: zenkutsu-dachi', 'First punch, first blocks', 'Dojo etiquette and safe training'],
    benefits: ['Your MMAKF member record and member ID', 'A place in the federation\'s classes, online or at the dojo'] }),
  kyu({ slug: 'yellow-belt', order: 2, name: 'Yellow Belt', grade: '9th Kyu', rankKey: '9th Kyu', belt: '#e6c619', syllabusGrade: '9th → 8th Kyu', gradingFeeCode: 'grading.kyu.yellow',
    meaning: 'The first grade earned on the mat. The yellow belt has shown it can learn: the first kata is in the body, not just the memory.',
    focus: ['Heian Nidan', 'Combining blocks and kicks', 'Five-step sparring with control'],
    benefits: ['Your first federation grade, on your record and verifiable'] }),
  kyu({ slug: 'orange-belt', order: 3, name: 'Orange Belt', grade: '8th Kyu', rankKey: '8th Kyu', belt: '#e07820', syllabusGrade: '8th → 7th Kyu', gradingFeeCode: 'grading.kyu.orange',
    meaning: 'Movement becomes deliberate. The back stance and the knife-hand block teach that defence is a position, not just an arm.',
    focus: ['Kokutsu-dachi and shuto-uke', 'Side kicks', 'Three-step sparring'],
    benefits: ['A recorded grade toward the black belt'] }),
  kyu({ slug: 'green-belt', order: 4, name: 'Green Belt', grade: '7th Kyu', rankKey: '7th Kyu', belt: '#2e8b3a', syllabusGrade: '7th → 6th Kyu', gradingFeeCode: 'grading.kyu.green',
    meaning: 'Growth. The horse stance and the elbow strike bring power from the hips; the student begins to understand why, not only how.',
    focus: ['Kiba-dachi, empi strikes, mawashi-geri', 'Heian Yondan', 'Timing and distance'],
    benefits: ['Eligible for the intermediate grading examinations'] }),
  kyu({ slug: 'blue-belt-6th-kyu', order: 5, name: 'Blue Belt', grade: '6th Kyu', rankKey: '6th Kyu', belt: '#2456b0', syllabusGrade: '6th → 5th Kyu', gradingFeeCode: 'grading.kyu.blue-6',
    meaning: 'Depth. Combinations lengthen and the back kick appears; the five Heian kata are complete.',
    focus: ['Heian Godan', 'Compound combinations', 'One-step sparring'],
    benefits: ['The five Heian kata complete'] }),
  kyu({ slug: 'blue-belt-5th-kyu', order: 6, name: 'Blue Belt', grade: '5th Kyu', rankKey: '5th Kyu', belt: '#2456b0', syllabusGrade: '5th → 4th Kyu', gradingFeeCode: 'grading.kyu.blue-5',
    meaning: 'The blue belt retained, the standard raised: speed and intent at full commitment, and the first Tekki kata.',
    focus: ['Tekki Shodan', 'Advanced combinations at full speed', 'One-step sparring under pressure'],
    benefits: ['Eligible for the brown-belt examinations'] }),
  kyu({ slug: 'brown-belt-4th-kyu', order: 7, name: 'Brown Belt', grade: '4th Kyu', rankKey: '4th Kyu', belt: '#6b4226', syllabusGrade: '4th → 3rd Kyu', gradingFeeCode: 'grading.kyu.brown-4',
    meaning: 'The senior student. The brown belt reviews the whole syllabus under pressure and begins Bassai Dai — to storm the fortress.',
    focus: ['Bassai Dai', 'The full syllabus under pressure', 'Semi-free sparring'],
    benefits: ['A senior student of the dojo'], responsibilities: ['Set the example for the junior grades', 'Help the instructor with warm-ups and drills'] }),
  kyu({ slug: 'brown-belt-3rd-kyu', order: 8, name: 'Brown Belt', grade: '3rd Kyu', rankKey: '3rd Kyu', belt: '#5c3820', syllabusGrade: '3rd → 2nd Kyu', gradingFeeCode: 'grading.kyu.brown-3',
    meaning: 'Control and consistency: every technique, both sides, at full intent, in front of the juniors who are watching.',
    focus: ['All previous kata, polished', 'Semi-free sparring', 'Leading drills'],
    benefits: ['A senior student of the dojo'], responsibilities: ['Set the example for the junior grades', 'Help the instructor with warm-ups and drills'] }),
  kyu({ slug: 'brown-belt-2nd-kyu', order: 9, name: 'Brown Belt', grade: '2nd Kyu', rankKey: '2nd Kyu', belt: '#4d2f1b', syllabusGrade: '2nd → 1st Kyu', gradingFeeCode: 'grading.kyu.brown-2',
    meaning: 'Preparing for the black belt: stamina, spirit and the habit of training when nobody is checking.',
    focus: ['Bassai Dai and every previous kata', 'Free sparring with control', 'Endurance and spirit'],
    benefits: ['A senior student of the dojo'], responsibilities: ['Set the example for the junior grades', 'Help the instructor with warm-ups and drills'] }),
  kyu({ slug: 'brown-belt-1st-kyu', order: 10, name: 'Brown Belt', grade: '1st Kyu', rankKey: '1st Kyu', belt: '#3d2515', syllabusGrade: '1st Kyu → Shodan', gradingFeeCode: 'grading.kyu.brown-1',
    meaning: 'The threshold. The 1st Kyu prepares the Shodan examination: the complete kihon, Bassai Dai, Kanku Dai, a chosen kata and free sparring.',
    focus: ['Bassai Dai, Kanku Dai and a tokui (favourite) kata', 'Free sparring', 'The complete kihon syllabus, both sides'],
    benefits: ['Eligible for the Shodan examination after the minimum time'], responsibilities: ['Lead the junior grades by example', 'Assist the instructor in class'] }),
  {
    slug: 'shodan', order: 11, kind: 'dan', stage: 'specialised', name: 'Shodan', grade: 'I Dan', rankKey: 'Shodan', belt: '#111', syllabusGrade: null, gradingFeeCode: 'grading.dan.shodan',
    meaning: 'Shodan means "beginning grade". It is not mastery: it is proof that the foundation is laid and real study can begin. Many karateka stop here believing the journey is complete — it has only started.',
    focus: ['Advanced Shotokan kata and bunkai (application)', 'Tactical kumite', 'Learning to teach under a senior instructor'],
    benefits: ['Entry on the federation\'s black belt register, verifiable by anyone', 'May assist instruction under a senior instructor', 'Begins the Specialised Mastery programmes'],
    responsibilities: ['Represent the dojo and the federation well', 'Help the kyu grades', 'Keep training: Shodan is the start of the deeper syllabus'],
    opens: ['assistant-instructor'],
  },
  {
    slug: 'nidan', order: 12, kind: 'dan', stage: 'specialised', name: 'Nidan', grade: 'II Dan', rankKey: 'Nidan', belt: '#111', syllabusGrade: null, gradingFeeCode: 'grading.dan.nidan',
    meaning: 'The second step: technique becomes personal and the karateka starts to serve others — as coach, referee or judge.',
    focus: ['Deeper kata and bunkai', 'Competition tactics', 'Rules of kata and kumite', 'Coaching method'],
    benefits: ['Eligible to begin MMAKF\'s coaching, refereeing and judging pathways', 'May lead classes as the dojo\'s head instructor directs'],
    responsibilities: ['Coach and mentor the grades below', 'Officiate at federation events once qualified'],
    opens: ['club-instructor', 'kata-judge', 'kumite-referee', 'school-karate-coach', 'national-coaching', 'wkf-coach'],
  },
  {
    slug: 'sandan', order: 13, kind: 'dan', stage: 'advanced', name: 'Sandan', grade: 'III Dan', rankKey: 'Sandan', belt: '#111', syllabusGrade: null, gradingFeeCode: 'grading.dan.sandan',
    meaning: 'The third step completes Specialised Mastery. The Sandan understands the system well enough to examine others in it — and begins to give back what they received.',
    focus: ['Examination standards', 'Teaching across all kyu grades', 'Athlete development'],
    benefits: ['Eligible to begin MMAKF\'s technical examiner pathway', 'The monthly-fee years end: from here the practitioner teaches and serves'],
    responsibilities: ['Teach and assist the federation', 'Mentor junior black belts'],
    opens: ['technical-examiner', 'academy-owner'],
  },
  {
    slug: 'yondan', order: 14, kind: 'dan', stage: 'advanced', name: 'Yondan', grade: 'IV Dan', rankKey: 'Yondan', belt: '#111', syllabusGrade: null, gradingFeeCode: 'grading.dan.yondan',
    meaning: 'The senior instructor: responsible not only for students but for the instructors who teach them.',
    focus: ['Mentoring instructors', 'Programme and syllabus work', 'Personal mastery of the senior kata'],
    benefits: ['Senior instructor authority within the federation', 'Paid teaching assignments where the federation appoints'],
    responsibilities: ['Develop instructors', 'Uphold examination standards'],
    opens: [],
  },
  {
    slug: 'godan', order: 15, kind: 'dan', stage: 'senior', name: 'Godan', grade: 'V Dan', rankKey: 'Godan', belt: '#111', syllabusGrade: null, gradingFeeCode: 'grading.dan.godan',
    meaning: 'A master — and still a student of their own master. Godan begins the years of leadership.',
    focus: ['Technical leadership', 'Examination panels, where appointed', 'Federation programme development'],
    benefits: ['Federation-level technical authority, as appointed'],
    responsibilities: ['Lead technical work', 'Guide instructors and examiners'],
    opens: ['dan-grading-panel', 'federation-leadership'],
  },
  {
    slug: 'rokudan', order: 16, kind: 'dan', stage: 'senior', name: 'Rokudan', grade: 'VI Dan', rankKey: 'Rokudan', belt: KOHAKU, syllabusGrade: null, gradingFeeCode: null,
    meaning: 'Shihan — master instructor: a teacher of teachers.',
    focus: ['Shaping how the art is taught', 'Senior mentorship'], benefits: ['The title Shihan, master instructor'],
    responsibilities: ['Lead the federation\'s teaching'], opens: [],
  },
  {
    slug: 'shichidan', order: 17, kind: 'dan', stage: 'senior', name: 'Shichidan', grade: 'VII Dan', rankKey: 'Shichidan', belt: KOHAKU, syllabusGrade: null, gradingFeeCode: null,
    meaning: 'Senior examiner: entrusted with judging the grades of others at the highest levels.',
    focus: ['Senior examinations', 'Technical committees'], benefits: ['Senior examiner authority'],
    responsibilities: ['Guard the standard of the grades'], opens: [],
  },
  {
    slug: 'hachidan', order: 18, kind: 'dan', stage: 'legacy', name: 'Hachidan', grade: 'VIII Dan', rankKey: 'Hachidan', belt: KOHAKU, syllabusGrade: null, gradingFeeCode: null,
    meaning: 'The technical directorate: the karateka now guides the direction of the art within the federation.',
    focus: ['Technical direction', 'Preserving the system'], benefits: ['A place in the technical directorate'],
    responsibilities: ['Guide the federation\'s masters'], opens: [],
  },
  {
    slug: 'kudan', order: 19, kind: 'dan', stage: 'legacy', name: 'Kudan', grade: 'IX Dan', rankKey: 'Kudan', belt: RED_BELT, syllabusGrade: null, gradingFeeCode: null,
    meaning: 'Conferred by the federation in recognition of a lifetime given to the art.',
    focus: ['Lineage and legacy', 'International mentorship'], benefits: ['Conferred by the federation'],
    responsibilities: ['Pass the art on intact'], opens: [],
  },
  {
    slug: 'judan', order: 20, kind: 'dan', stage: 'legacy', name: 'Judan', grade: 'X Dan', rankKey: 'Judan', belt: RED_BELT, syllabusGrade: null, gradingFeeCode: null,
    meaning: 'The highest grade — conferred, not examined. Even a Judan remains a student of Karate-Do, learning under their own teacher and giving to the next generation.',
    focus: ['The light and guide of the system'], benefits: ['The highest grade of the federation'],
    responsibilities: ['Guide, preserve and inspire'], opens: [],
  },
];

export interface SchoolProgramme {
  name: string;
  levels: string;
  mode: string;
  /** Priced by the register; empty for a programme that is not yet offered. */
  feeCodes: string[];
  status: 'open' | 'planned';
  outcomes: string[];
}

export interface School {
  slug: string;
  order: number;
  name: string;
  mission: string;
  departments: string[];
  programmes: SchoolProgramme[];
  /** Career pathway slugs. */
  careers: string[];
  research?: string[];
  conditions?: string[];
}

export const SCHOOLS: School[] = [
  {
    slug: 'kihon-fundamentals', order: 1, name: 'School of Kihon & Fundamental Karate Studies',
    mission: 'The foundation every karateka returns to for life: stance, movement, breathing and the basic techniques, taught as a system from the first day to the last.',
    departments: ['Stances and movement', 'Basic techniques', 'Children\'s Karate', 'Online training'],
    programmes: [
      { name: 'Regular Karate training (monthly)', levels: 'White Belt and above', mode: 'Online or at the dojo', feeCodes: ['training.online.standard.month', 'training.onsite.standard.student-month'], status: 'open', outcomes: ['Steady progress through the kyu grades', 'Fitness, discipline and etiquette'] },
      { name: 'Foundation: White to Yellow Belt', levels: 'Beginners', mode: 'Online or at the dojo', feeCodes: ['course.shotokan.01-taste-the-discipline'], status: 'open', outcomes: ['The first grade, with a structured start'] },
      { name: 'Complete Black Belt: White Belt to Shodan', levels: 'White Belt → Shodan', mode: 'Structured, 54 months', feeCodes: ['course.shotokan.02-the-black-belt'], status: 'open', outcomes: ['The full Foundation stage, kit included'] },
      { name: 'Children\'s Karate (monthly)', levels: 'Ages 5–14', mode: 'Dojo or on-site', feeCodes: ['programme.childrens-karate.month'], status: 'open', outcomes: ['Motor skill, focus and discipline before technique'] },
    ],
    careers: ['assistant-instructor', 'club-instructor'],
  },
  {
    slug: 'kata-traditional', order: 2, name: 'School of Kata & Traditional Karate Studies',
    mission: 'Kata is the library of Karate-Do. The school teaches the Shotokan kata, their bunkai (application) and the traditions they carry.',
    departments: ['Shotokan kata', 'Bunkai and application', 'Kata for competition', 'Traditional Karate history'],
    programmes: [
      { name: 'Kata within regular training', levels: 'All grades', mode: 'Online or at the dojo', feeCodes: ['training.online.standard.month'], status: 'open', outcomes: ['The kata of each grade, examined at grading'] },
      { name: 'Shodan to Nidan', levels: 'I Dan → II Dan', mode: 'Structured programme', feeCodes: ['course.shotokan.03a-shodan-to-nidan'], status: 'open', outcomes: ['Advanced kata and bunkai for the second Dan'] },
      { name: 'Nidan to Sandan', levels: 'II Dan → III Dan', mode: 'Structured programme', feeCodes: ['course.shotokan.03b-nidan-to-sandan'], status: 'open', outcomes: ['The senior kata and teaching of them'] },
    ],
    careers: ['kata-judge', 'technical-examiner'],
  },
  {
    slug: 'kumite-competition', order: 3, name: 'School of Kumite & Competitive Combat',
    mission: 'From step sparring to WKF competition: distance, timing, tactics and the courage to apply them under rules.',
    departments: ['Structured kumite', 'WKF kumite', 'Competition preparation', 'Athlete development'],
    programmes: [
      { name: 'WKF competitive development (monthly)', levels: 'Intermediate and above', mode: 'Online or on-site', feeCodes: ['wkf.online.batch.month', 'wkf.onsite.batch.student-month'], status: 'open', outcomes: ['WKF kata and kumite, rules and strategy, competition preparation'] },
      { name: 'Premium athlete development (monthly)', levels: 'Competitive athletes', mode: 'Online or on-site', feeCodes: ['wkf.online.premium.month', 'wkf.onsite.premium.student-month'], status: 'open', outcomes: ['Closer coaching for competitive athletes'] },
      { name: 'Competitive Athlete Development (monthly)', levels: 'Competitive athletes', mode: 'Dojo', feeCodes: ['programme.competitive-athlete.month'], status: 'open', outcomes: ['District to national competition readiness'] },
    ],
    careers: ['kumite-referee', 'wkf-coach', 'national-coaching'],
  },
  {
    slug: 'warrior-performance', order: 4, name: 'School of Warrior Training & Human Performance',
    mission: 'The body that carries the art: strength, endurance, flexibility and recovery, trained safely for a lifetime of practice.',
    departments: ['Conditioning', 'Mobility and flexibility', 'Endurance', 'Injury prevention'],
    programmes: [
      { name: 'Advanced Karate Development (monthly)', levels: 'Coloured belt and above', mode: 'Dojo', feeCodes: ['programme.advanced-karate.month'], status: 'open', outcomes: ['Conditioning and advanced technique together'] },
    ],
    careers: ['sports-performance'],
  },
  {
    slug: 'self-defence', order: 5, name: 'School of Unarmed Martial Arts & Self-Defence',
    mission: 'Practical defence, situational awareness and escape — for women, children, students and communities.',
    departments: ['Personal self-defence', 'Women\'s self-defence', 'Community and institutional programmes'],
    programmes: [
      { name: 'Advanced Self-Defence', levels: 'All levels, 12+', mode: 'Dojo, online or on-site', feeCodes: ['programme.advanced-self-defence'], status: 'open', outcomes: ['Awareness, escape and practical defence'] },
      { name: 'Women\'s Self-Defence', levels: 'Women, 14+', mode: 'Dojo or on-site', feeCodes: ['womens-self-defence.onsite.batch.month', 'womens-self-defence.onsite.batch.session', 'womens-self-defence.onsite.one-to-one.month', 'womens-self-defence.onsite.one-to-one.session'], status: 'open', outcomes: ['Confidence and practical defence, in women-only batches', 'Twelve self-defence sessions a month', 'Four full karate training sessions a month on Sundays: karate culture, curriculum and lifestyle'] },
    ],
    careers: ['school-karate-coach'],
  },
  {
    slug: 'kobudo-weapons', order: 6, name: 'School of Traditional Weapons & Kobudo Studies',
    mission: 'The traditional Okinawan weapons arts, studied as a separate discipline alongside Karate-Do.',
    departments: ['Bo', 'Sai', 'Tonfa and nunchaku'],
    programmes: [],
    careers: [],
    conditions: [
      'Not yet offered: no Kobudo programme is open.',
      'Kobudo is not part of the Shotokan grading syllabus or of WKF competition.',
      'When offered: minimum ages, qualified supervision, protective equipment, safe training spaces and compliance with local law on carrying and storing weapons.',
    ],
  },
  {
    slug: 'coaching-instructor', order: 7, name: 'School of Coaching & Instructor Education',
    mission: 'Teaching Karate well is its own discipline. The school prepares instructors and coaches, from assisting a class to coaching at national level.',
    departments: ['Instructor development', 'Coaching science', 'School and university coaching', 'Coach licensing preparation'],
    programmes: [
      { name: 'Instructor development', levels: 'Shodan and above', mode: 'Seminars and supervised teaching', feeCodes: ['programme.instructor-development'], status: 'open', outcomes: ['Teaching method, class management, safeguarding'] },
      { name: 'Coaching seminar', levels: 'Nidan and above', mode: 'Seminar', feeCodes: ['seminar.coaching'], status: 'open', outcomes: ['Coaching methods for competition and the dojo'] },
    ],
    careers: ['assistant-instructor', 'club-instructor', 'school-karate-coach', 'national-coaching', 'wkf-coach', 'government-coach', 'academy-owner'],
  },
  {
    slug: 'refereeing-examination', order: 8, name: 'School of Refereeing & Technical Examination',
    mission: 'Fair competition and honest grading depend on trained officials. The school teaches the rules, officiating practice and examination standards.',
    departments: ['Kata judging', 'Kumite refereeing', 'Tournament technical operations', 'Grading examination'],
    programmes: [
      { name: 'Referee seminar', levels: 'Nidan and above', mode: 'Seminar and supervised officiating', feeCodes: ['seminar.referee'], status: 'open', outcomes: ['Kata and kumite rules, scoring, penalties, tatami management'] },
      { name: 'Technical seminar', levels: 'All black belts', mode: 'Seminar', feeCodes: ['seminar.technical'], status: 'open', outcomes: ['Technical standards across the syllabus'] },
    ],
    careers: ['kata-judge', 'kumite-referee', 'technical-examiner', 'dan-grading-panel'],
  },
  {
    slug: 'sports-science', order: 9, name: 'School of Sports Science & Human Development',
    mission: 'Studying Karate scientifically: how the body moves, adapts, learns and recovers — and how to train it better and more safely.',
    departments: ['Biomechanics and movement', 'Exercise physiology', 'Sports psychology', 'Sports medicine and rehabilitation', 'Nutrition', 'Sports data and engineering'],
    programmes: [],
    careers: ['sports-performance', 'karate-researcher'],
    research: ['Human movement and biomechanics', 'Exercise physiology and performance', 'Motor learning and cognition', 'Sports psychology', 'Injury prevention and rehabilitation', 'Training equipment and sports engineering'],
    conditions: ['Programmes and research projects are being prepared. A Dan grade is not an academic qualification: this school works with qualified scientists and clinicians.'],
  },
  {
    slug: 'philosophy-leadership', order: 10, name: 'School of Martial Philosophy & Leadership',
    mission: 'The mind of the art: the dojo kun, ethics, history, leadership and the responsibility that rises with every grade.',
    departments: ['Martial philosophy and ethics', 'History of Karate-Do', 'Leadership and governance', 'Executive programmes'],
    programmes: [
      { name: 'Dan preparation', levels: 'Brown belt and above', mode: 'Under the technical authority', feeCodes: ['programme.dan-preparation'], status: 'open', outcomes: ['Preparation for Dan examination'] },
      { name: 'Executive programmes', levels: 'Executives', mode: 'Small online cohorts or one-to-one', feeCodes: ['executive.online.month', 'executive.private'], status: 'open', outcomes: ['Discipline, focus and leadership through Karate'] },
    ],
    careers: ['federation-leadership', 'karate-researcher'],
  },
];

export interface Source { title: string; url: string; published?: string }
export interface IncomeFact { label: string; figure: string; source: Source }

export interface Pathway {
  slug: string;
  title: string;
  school: string;
  summary: string;
  /** MMAKF's own eligibility, or null where MMAKF sets none. */
  mmakf: string | null;
  /** What other bodies require; MMAKF grants none of these. */
  external: string[];
  work: string;
  opportunities: string[];
  income: IncomeFact[];
  incomeNote: string;
  sources?: Source[];
}

const SAI_DEPUTATION: Source = { title: 'Sports Authority of India — advertisement for appointment of coaches on deputation', url: 'https://www.sportsauthorityofindia.gov.in/sai/assets/news/1632130282_Advt%20for%20appointment%20on%20deputation.pdf', published: '2021' };
const SAI_ASSISTANT: Source = { title: 'SAI Assistant Coach recruitment 2026 (as reported)', url: 'https://www.mysarkarinaukri.com/find/sports-authority-of-india-jobs/156734', published: '2026' };
const KVS_PAY: Source = { title: 'KVS teacher pay levels (TGT Level 7, PGT Level 8), Physics Wallah', url: 'https://www.pw.live/teaching/exams/kvs-teacher-salary', published: '2025' };
const AMBITIONBOX_INSTRUCTOR: Source = { title: 'AmbitionBox — Karate Instructor salaries in India', url: 'https://ambitionbox.com/profile/karate-instructor-salary' };
const AMBITIONBOX_TEACHER: Source = { title: 'AmbitionBox — Karate Teacher salaries in India', url: 'https://ambitionbox.com/profile/karate-teacher-salary' };
const WKF_COACH_REGS: Source = { title: 'WKF General Regulations for Coaches', url: 'https://www.wkf.net/news-center-new/new-coach-examination-for-kumite-and-kata-on-wkf-e-learning-platform/1421', published: '2024' };
const WKF_COACH_2019: Source = { title: 'WKF Coach Programme, Santiago de Chile 2019 (fees)', url: 'https://www.sportdata.org/wkf/ausschreibungen/346/WKF%20Coach%20Programme%20Santiago%20de%20Chile%202019.pdf', published: '2019' };
const WKF_RC_2026: Source = { title: 'WKF Referee Commission information, January 2026', url: 'https://www.wkf.net/files/pdf/documents/WKF%20RC-INFO%2024%20Jan.%202026.pdf', published: '2026' };
const NSNIS: Source = { title: 'NSNIS Patiala — academic courses (Diploma in Sports Coaching)', url: 'https://nsnis.org' };

export const PATHWAYS: Pathway[] = [
  {
    slug: 'assistant-instructor', title: 'Assistant Karate Instructor', school: 'coaching-instructor',
    summary: 'Helping a senior instructor run classes: warm-ups, drills, the junior grades.',
    mmakf: 'From Shodan, under a senior instructor.',
    external: [],
    work: 'Usually part-time, within a club or the federation\'s classes.',
    opportunities: ['Club and academy classes', 'Children\'s batches', 'School programmes run by the federation'],
    income: [], incomeNote: 'No reliable published figure. Often part-time or a stipend, set by the club.',
  },
  {
    slug: 'club-instructor', title: 'Club and Academy Instructor / Karate Coach', school: 'coaching-instructor',
    summary: 'Teaching your own classes in a club, academy, gym or community centre.',
    mmakf: 'From Nidan, through MMAKF\'s coaching pathway (training and assessment).',
    external: ['Employers may ask for first aid and child-safeguarding training.'],
    work: 'Employed by a club, gym or academy, or self-employed.',
    opportunities: ['Clubs and academies', 'Gyms and fitness centres', 'Residential societies', 'Online classes'],
    income: [
      { label: 'Karate instructors (all of India)', figure: '₹10,000 – ₹35 lakh a year reported (41 salaries)', source: AMBITIONBOX_INSTRUCTOR },
      { label: 'Karate teachers (all of India)', figure: '₹10,000 – ₹5 lakh a year reported (48 salaries)', source: AMBITIONBOX_TEACHER },
    ],
    incomeNote: 'The published samples are small and spread very widely, so no reliable median exists. Income depends on city, hours, student numbers and employer.',
  },
  {
    slug: 'academy-owner', title: 'Academy Owner (Karate Entrepreneur)', school: 'coaching-instructor',
    summary: 'Running your own dojo or academy, affiliated to the federation.',
    mmakf: 'Senior grades (Sandan and above) are expected to lead a dojo; the club affiliates to MMAKF.',
    external: ['Local business, premises and tax registration.'],
    work: 'Self-employed.',
    opportunities: ['A dojo of your own', 'School and community contracts', 'Online batches'],
    income: [], incomeNote: 'Earnings are revenue minus costs (rent, insurance, equipment, assistants). The page shows an illustration of gross fees only, never an earnings estimate.',
  },
  {
    slug: 'school-karate-coach', title: 'School Karate Coach / Physical Education', school: 'coaching-instructor',
    summary: 'Teaching Karate in schools — as a contracted Karate coach, or in a physical-education post.',
    mmakf: 'From Nidan for MMAKF school programmes.',
    external: ['A physical-education POST in a school is filled under the employer\'s rules, usually with a physical-education degree (for example B.P.Ed. or M.P.Ed.). A Dan grade alone does not qualify for it.'],
    work: 'Employed by a school (PE posts) or contracted per programme.',
    opportunities: ['Schools and school groups', 'School Games team preparation'],
    income: [
      { label: 'KVS TGT (Physical & Health Education), pay Level 7', figure: '₹44,900 – ₹1,42,400 a month (basic pay range)', source: KVS_PAY },
      { label: 'KVS PGT (Physical Education), pay Level 8', figure: '₹47,600 – ₹1,51,100 a month (basic pay range)', source: KVS_PAY },
    ],
    incomeNote: 'Government school figures are pay-matrix ranges before allowances, for posts with their own qualifications. Private-school and contract pay is not published reliably.',
  },
  {
    slug: 'government-coach', title: 'Government Sports Coach (SAI)', school: 'coaching-instructor',
    summary: 'Coaching posts with the Sports Authority of India and state sports departments.',
    mmakf: null,
    external: ['Recruited by SAI or the state under each notice\'s own qualifications — commonly a coaching diploma or degree (for example from NSNIS Patiala) or a record of international achievement.'],
    work: 'Government employment (regular, contractual or on deputation).',
    opportunities: ['SAI training centres', 'State sports academies', 'Khelo India centres'],
    income: [
      { label: 'SAI Assistant Coach, pay Level 6', figure: '₹35,400 – ₹1,12,400 a month (basic pay range)', source: SAI_ASSISTANT },
      { label: 'SAI Coach, pay Level 10', figure: '₹56,100 – ₹1,77,500 a month (basic pay range)', source: SAI_DEPUTATION },
      { label: 'SAI Senior Coach, pay Level 11', figure: '₹67,700 – ₹2,08,700 a month (basic pay range)', source: SAI_DEPUTATION },
      { label: 'SAI Chief Coach, pay Level 12', figure: '₹78,800 – ₹2,09,200 a month (basic pay range)', source: SAI_DEPUTATION },
    ],
    incomeNote: 'Pay-matrix ranges before allowances, from SAI notices. Check the current notice: levels and eligibility change.',
    sources: [NSNIS],
  },
  {
    slug: 'national-coaching', title: 'State and National Team Coach', school: 'coaching-instructor',
    summary: 'Coaching state or national squads for championships.',
    mmakf: 'From Nidan, with a record of coaching athletes; MMAKF squads are selected by the federation.',
    external: ['National and international teams of the WKF member federation in India are appointed by that federation, under its own rules.'],
    work: 'Appointment, often alongside another coaching role.',
    opportunities: ['MMAKF state and national squads', 'School Games team preparation, where a state nominates the coach'],
    income: [], incomeNote: 'No published figure: appointments are usually honoraria or expenses, set by the appointing body.',
  },
  {
    slug: 'wkf-coach', title: 'WKF Licensed Coach (Accredited, Kata, Kumite, Karate)', school: 'coaching-instructor',
    summary: 'The World Karate Federation\'s own coach licences, needed to coach at WKF events.',
    mmakf: 'MMAKF prepares coaches from Nidan; it does not issue WKF licences.',
    external: [
      'WKF Accredited Coach first: the coach agreement, the course content and a briefing; kept valid by attending WKF events.',
      'Then the Certified Kata or Kumite Coach examination, which needs a valid Accredited licence.',
      'WKF Karate Coach needs both certified licences and at least five years since the first one.',
      'Courses are organised by the WKF and continental federations; candidates come through the WKF member federation of their country.',
    ],
    work: 'A licence to coach at WKF events, not a job in itself.',
    opportunities: ['Coaching at WKF and continental championships', 'National team coaching'],
    income: [
      { label: 'Licence costs (2019 example)', figure: '300 CHF accredited briefing; 200 CHF per certified examination', source: WKF_COACH_2019 },
    ],
    incomeNote: 'A licence, not a salary: the figures shown are what it cost to obtain in 2019. Check the WKF for current fees.',
    sources: [WKF_COACH_REGS],
  },
  {
    slug: 'kata-judge', title: 'Kata Judge', school: 'refereeing-examination',
    summary: 'Judging kata at federation, national and international competitions.',
    mmakf: 'From Nidan: MMAKF\'s judging pathway — rules, practical observation, supervised judging and assessment.',
    external: ['National kata judge licences are issued by the national federation; WKF kata judge licences (B, then A) by the WKF, for candidates their national federation nominates.'],
    work: 'Appointment per event.',
    opportunities: ['MMAKF championships', 'National and international events, once licensed by those bodies'],
    income: [], incomeNote: 'Officials are usually paid per event or reimbursed expenses, as the organiser sets. No reliable published figure.',
    sources: [WKF_RC_2026],
  },
  {
    slug: 'kumite-referee', title: 'Kumite Referee', school: 'refereeing-examination',
    summary: 'Refereeing and judging kumite, from district events to international tatami.',
    mmakf: 'From Nidan: MMAKF\'s refereeing pathway — rules, scoring, penalties, tatami management, supervised officiating and assessment.',
    external: [
      'WKF licences progress Judge B → Judge A → Referee B → Referee A.',
      'WKF referee courses take candidates nominated by their national federation who already hold that federation\'s top national licence.',
    ],
    work: 'Appointment per event.',
    opportunities: ['MMAKF championships', 'National and international events, once licensed by those bodies'],
    income: [], incomeNote: 'Usually paid per event or reimbursed expenses, as the organiser sets. No reliable published figure.',
    sources: [WKF_RC_2026],
  },
  {
    slug: 'technical-examiner', title: 'Technical Examiner', school: 'refereeing-examination',
    summary: 'Examining kyu and Dan candidates to the federation\'s standard.',
    mmakf: 'From Sandan: MMAKF\'s technical examiner pathway, then appointment by the federation.',
    external: [],
    work: 'Appointment by the federation.',
    opportunities: ['Kyu gradings', 'Dan grading panels at senior grades'],
    income: [], incomeNote: 'Set by the federation per examination. No published figure.',
  },
  {
    slug: 'dan-grading-panel', title: 'Dan Grading Panel Member', school: 'refereeing-examination',
    summary: 'Sitting on the panels that examine and confer Dan grades.',
    mmakf: 'Senior Dan grades, as the technical authority appoints.',
    external: [], work: 'Appointment by the federation.',
    opportunities: ['National Dan examinations'], income: [], incomeNote: 'Set by the federation. No published figure.',
  },
  {
    slug: 'federation-leadership', title: 'Federation Leadership and Sports Administration', school: 'philosophy-leadership',
    summary: 'Running the federation: technical committees, state units, events and governance.',
    mmakf: 'Office bearers and committee members are appointed or elected under the federation\'s constitution.',
    external: ['Sports administration posts elsewhere have their own qualifications (for example sports management degrees).'],
    work: 'Elected, appointed or employed.',
    opportunities: ['Technical committees', 'State and district units', 'Event organisation'],
    income: [], incomeNote: 'No published figure: many federation roles are honorary.',
  },
  {
    slug: 'sports-performance', title: 'Sports Performance Specialist', school: 'sports-science',
    summary: 'Strength and conditioning, sports science and athlete monitoring for karateka.',
    mmakf: null,
    external: ['These roles need their own qualifications — sports science, physiotherapy or strength-and-conditioning credentials. A Dan grade is not one.'],
    work: 'Employed by academies, institutes and teams, or self-employed.',
    opportunities: ['High-performance centres', 'Academies and teams', 'Private practice'],
    income: [], incomeNote: 'No Karate-specific figure is published reliably.',
  },
  {
    slug: 'karate-researcher', title: 'Karate Researcher', school: 'sports-science',
    summary: 'Studying Karate scientifically or historically, with universities and institutes.',
    mmakf: null,
    external: ['Research needs academic training and ethical approval for work with people. Dan rank is not an academic qualification.'],
    work: 'Academic, institutional or independent.',
    opportunities: ['University collaborations', 'Sports science institutes', 'Publication of research'],
    income: [], incomeNote: 'Depends on the academic post or grant. No Karate-specific figure.',
  },
];

/** Karate as a way of life: what the practice develops. No medical claim is made. */
export const LIFESTYLE: string[] = [
  'Physical fitness, strength and endurance',
  'Flexibility and mobility',
  'Mental discipline, focus and concentration',
  'Emotional control under pressure',
  'Confidence and practical self-defence',
  'Respect, etiquette and sportsmanship',
  'Leadership and personal responsibility',
  'A healthy daily routine',
  'Safe training and injury prevention',
];

export const LIFESTYLE_NOTE = 'Karate is a lifelong practice for physical, mental and personal development. It is not a medical or mental-health treatment: anyone with a health condition should talk to a doctor before training.';

export const GOVERNANCE_NOTE = 'MMAKF awards its own Karate-Do grades and certificates. WKF, national-federation, SAI and school-board licences and posts are granted by those bodies under their own rules — no MMAKF grade grants them. Grades are awarded on examination, never on time served alone.';

export function levelBySlug(slug: string): Level | null {
  return LEVELS.find((l) => l.slug === slug) ?? null;
}
export function schoolBySlug(slug: string): School | null {
  return SCHOOLS.find((s) => s.slug === slug) ?? null;
}
/**
 * What the academy says about the programme a fee pays for: every school
 * programme that names the fee, and every stage whose fees include it. The
 * programme page (/courses/programmes/[code]) shows exactly this, and nothing
 * the catalogue does not say.
 */
export function programmesForFee(code: string): { programmes: Array<SchoolProgramme & { school: School }>; stages: Stage[] } {
  const programmes = SCHOOLS.flatMap((school) => school.programmes
    .filter((pr) => pr.feeCodes.includes(code))
    .map((pr) => ({ ...pr, school })));
  return { programmes, stages: STAGES.filter((st) => st.feeCodes.includes(code)) };
}
export function pathwayBySlug(slug: string): Pathway | null {
  return PATHWAYS.find((p) => p.slug === slug) ?? null;
}
/** The belt a grade wears, in words. */
export function beltName(level: Pick<Level, 'kind' | 'name' | 'order'>): string {
  if (level.kind === 'kyu') return level.name;
  if (level.order <= 15) return 'Black Belt';
  if (level.order <= 18) return 'Red-and-White Belt';
  return 'Red Belt';
}

export function stageOf(key: StageKey): Stage {
  return STAGES.find((s) => s.key === key)!;
}

/** "Minimum 2 years after Shodan" → 2; null when the text states no years. */
export function minimumYears(note: unknown): number | null {
  const m = /minimum\s+(\d+)\s+years?/i.exec(String(note ?? ''));
  return m ? Number(m[1]) : null;
}
