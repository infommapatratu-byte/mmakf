// Buying guides for the shop (owner's brief, 12 November 2026, section 8:
// "Create detailed, authoritative content covering…").
//
// DRAFTED WITH AI ASSISTANCE AND NOT PUBLIC UNTIL APPROVED. Each guide is
// shown only after a named reviewer, with their qualification, has read it and
// checked it against its sources (src/db/shop-guides.ts, /admin/shop-guides).
// The approval covers the exact text: editing a guide here withdraws it until
// it is approved again. The page says it was drafted with AI assistance and
// who reviewed it.
//
// Every rule quoted is from the WKF Kata and Kumite Competition Rules valid
// from 1 January 2026, read on 14 November 2026; every source link was opened
// that day. Nothing here says MMAKF's equipment is WKF-approved: that is a
// statement about a manufacturer and model, made on each product page.

export interface GuideSection { h: string; p?: string[]; list?: string[] }
export interface Guide {
  slug: string;
  title: string;
  /** The question the guide answers, as a buyer would ask it. */
  question: string;
  /** The answer first, in two or three sentences. */
  answer: string;
  sections: GuideSection[];
  links: Array<{ label: string; href: string }>;
  sources: Array<{ title: string; url: string }>;
  /** What the guide does not settle. */
  limits: string;
  drafted: string;
}

const KATA_RULES = { title: 'WKF Kata Competition Rules, version 2026.0, valid from 1 January 2026', url: 'https://www.wkf.net/files/pdf/documents/WKF%20Kata%20Competition%20Rules%202026%20MASTER%20COPY_V2.pdf' };
const KUMITE_RULES = { title: 'WKF Kumite Competition Rules, version 2026.01, valid from 1 January 2026', url: 'https://www.wkf.net/files/pdf/documents/WKF_2026_Kumite_Competition_Rules_MASTER_COPY_V13FINAL.pdf' };
const WKF_DOCS = { title: 'WKF documents', url: 'https://www.wkf.net/documents' };
const D = '2026-11-14';

export const SHOP_GUIDES: Guide[] = [
  {
    slug: 'karate-equipment-needed',
    title: 'What equipment do you need for karate?',
    question: 'What equipment is needed for karate?',
    answer: 'To start, a karate-gi (the white uniform) and the belt of your grade. Sparring (kumite) adds protective equipment: mitts, a gum shield, shin and foot protection, and body protection. Kata needs nothing more than the uniform, though athletes add training aids for balance, movement and recording practice.',
    sections: [
      { h: 'For every class', list: ['A karate-gi: jacket and trousers, white for competition.', 'The belt of your grade, tied over the jacket.', 'A water bottle and a towel.'] },
      { h: 'For kumite (sparring)', p: ['In competition the WKF rules make protective equipment compulsory: mitts, a gum shield, body protection, shin pads, foot protection, and a groin guard for male athletes, with a helmet and external body protector for athletes under 14. Clubs usually ask for the same in sparring practice.'] },
      { h: 'For training at home or online', p: ['A mat, a stretching strap, resistance bands, a skipping rope and an agility ladder cover most conditioning work; a phone tripod and ring light help you record kata or classes.'] },
    ],
    links: [{ label: 'Karate-Gi', href: '/shop/karate-gi' }, { label: 'Complete practice kit', href: '/shop/practice-kit' }, { label: 'Professional WKF athlete kits', href: '/shop/wkf-athlete-kits' }],
    sources: [KUMITE_RULES, WKF_DOCS],
    limits: 'Your club or competition may ask for more, or for particular brands. Check with your instructor before buying protective equipment.',
    drafted: D,
  },
  {
    slug: 'kata-and-kumite-equipment',
    title: 'Kata and kumite equipment: what is different?',
    question: 'What is the difference between kata and kumite equipment?',
    answer: 'Kata is performed alone, so the athlete needs the uniform and, in competition, a red or blue belt. Kumite is a contest against an opponent, so it adds compulsory protective equipment in the athlete’s colour: mitts, shin pads and foot protection, plus a gum shield and body protection.',
    sections: [
      { h: 'What both need', p: ['A white karategi without stripes, piping or personal embroidery, and, in WKF competition, the red (AKA) or blue (AO) belt allocated by the draw.'] },
      { h: 'What kumite adds', list: ['Mitts, one athlete in red and the other in blue.', 'A gum shield.', 'A body protector for males; for females, a chest and body protector or an integrated one.', 'Shin pads and foot protection, red or blue.', 'A groin guard for male athletes.', 'Under 14: a helmet and an external body protector, and for girls a chest protector.'] },
      { h: 'Training aids', p: ['Kata athletes train balance and precision (balance boards, mats, recording from several angles); kumite athletes train speed and distance (focus mitts, kick shields, reaction balls). The two MMAKF athlete kits list every item, and the comparison page shows what only one of them has.'] },
    ],
    links: [{ label: 'Compare the kata and kumite kits', href: '/shop/compare' }, { label: 'Professional WKF athlete kits', href: '/shop/wkf-athlete-kits' }],
    sources: [KATA_RULES, KUMITE_RULES],
    limits: 'The list of compulsory equipment is the WKF’s; national and club events may differ. All protective equipment used in WKF competition must be WKF-approved models.',
    drafted: D,
  },
  {
    slug: 'beginner-karate-equipment',
    title: 'What a karate beginner needs',
    question: 'What equipment does a karate beginner need?',
    answer: 'A karate-gi in the right size is enough for the first classes, with the white belt. Protective equipment comes when the instructor starts sparring, and a complete practice kit makes sense once training is regular, at the dojo and at home.',
    sections: [
      { h: 'The first months', list: ['A karate-gi sized by the wearer’s height (see the sizing guide).', 'A white belt.', 'A bottle and a towel.'] },
      { h: 'When sparring starts', p: ['Ask your instructor which protective equipment the club uses before buying: mitts, a gum shield, shin and foot protection and body protection are the usual set.'] },
      { h: 'Training regularly', p: ['The MMAKF complete practice kit puts the uniform, coloured belts, protective equipment, conditioning aids and equipment for recording online classes in one order, sized for the athlete.'] },
    ],
    links: [{ label: 'Karate-Gi', href: '/shop/karate-gi' }, { label: 'Complete practice kit', href: '/shop/practice-kit' }],
    sources: [WKF_DOCS],
    limits: 'This is general advice; follow your instructor’s guidance for your club and age group.',
    drafted: D,
  },
  {
    slug: 'wkf-approved-karate-gi',
    title: 'What is a WKF-approved Karate-Gi?',
    question: 'What is a WKF-approved Karate-Gi?',
    answer: 'It is a white karategi from a manufacturer and model the World Karate Federation has approved for its competitions. The WKF rules require athletes to wear one, without stripes, piping or personal embroidery, with only the manufacturer’s labels, and with the national flag or emblem on the left breast no larger than 12 cm by 8 cm.',
    sections: [
      { h: 'What the rules say', list: ['“Athletes must wear a white, WKF approved, Karategi without stripes, piping, or personal embroidery other than specifically allowed by the WKF EC and specified in the bulletin for the competition.”', '“Only the original manufacturer’s labels can be displayed on the Karategi.”', '“The national emblem or flag of the country will be worn on the left breast of the jacket and may not exceed an overall size of 12cm by 8cm.”', '“In addition, identification issued by the Organising Committee will be worn on the back.”'] },
      { h: 'Names on a competition Gi', p: ['A personal name is personal embroidery, so it is not worn on the competition karategi unless the WKF allows it for that competition. Athletes put their name on a training Gi and on their bags instead.'] },
      { h: 'How MMAKF’s uniforms fit this', p: ['The MMAKF Karate-Gi can be ordered in a competition format with no name and only the national flag on the left breast; its product page says whether the model is WKF-approved. The athlete kits show, item by item, whether each model’s approval has been verified.'] },
    ],
    links: [{ label: 'Karate-Gi', href: '/shop/karate-gi' }, { label: 'Professional WKF athlete kits', href: '/shop/wkf-athlete-kits' }],
    sources: [KATA_RULES, KUMITE_RULES, WKF_DOCS],
    limits: 'Approval is for a specific manufacturer and model, and the competition’s own bulletin can add requirements. Check both before an event.',
    drafted: D,
  },
  {
    slug: 'kumite-protective-equipment',
    title: 'Protective equipment required for kumite',
    question: 'Which protective equipment is required for kumite?',
    answer: 'Under the WKF Kumite Competition Rules 2026: WKF-approved mitts, a gum shield, a body protector (for females, a chest and body protector or an integrated one), shin pads and foot protection, and a groin guard for male athletes. Athletes under 14 also wear a helmet and an external body protector, and girls under 14 a chest protector.',
    sections: [
      { h: 'Article 2.2.7, in full', list: ['WKF Approved mitts, one athlete wearing red and the other wearing blue.', 'Gum shield.', 'WKF Approved body protector for males. Females are to use a chest and body protector or the integrated chest/body protector.', 'WKF Approved shin pads, one athlete wearing red and the other wearing blue.', 'WKF Approved foot protection, one athlete wearing red and the other wearing blue.', 'WKF Approved groin guards for male athletes.', 'For athletes under 14, a WKF Approved helmet and external body protector.', 'For female athletes under 14, a WKF Approved chest protector as well.'] },
      { h: 'Also in the rules', p: ['Glasses are forbidden; soft contact lenses may be worn at the athlete’s own risk. Bandages or supports for an injury must be approved by the referee and the tournament doctor.'] },
    ],
    links: [{ label: 'Professional WKF Kumite Kit', href: '/shop/wkf-athlete-kits' }, { label: 'Complete practice kit', href: '/shop/practice-kit' }],
    sources: [KUMITE_RULES],
    limits: 'These are the WKF’s requirements for its competitions. A national or club event states its own; many follow the WKF.',
    drafted: D,
  },
  {
    slug: 'training-and-competition-equipment',
    title: 'Training equipment and competition equipment',
    question: 'What is the difference between training and competition equipment?',
    answer: 'Competition equipment is what the rules allow on the competition area: in WKF events, approved models in the athlete’s colour, with nothing personal on them. Training equipment is everything else that builds the athlete: spare uniforms with names, conditioning and agility aids, pads, and recording equipment.',
    sections: [
      { h: 'Competition', list: ['A white WKF-approved karategi without personal embroidery.', 'The red or blue belt of the draw, without personal markings.', 'For kumite, approved protective equipment in red or blue.'] },
      { h: 'Training', list: ['Training uniforms, which can carry a name.', 'Mats, balance boards, agility ladders, cones and resistance bands.', 'Focus mitts and kick shields for kumite.', 'A tripod, ring light and microphone to record and review practice.'] },
    ],
    links: [{ label: 'Professional WKF athlete kits', href: '/shop/wkf-athlete-kits' }, { label: 'Complete practice kit', href: '/shop/practice-kit' }],
    sources: [KATA_RULES, KUMITE_RULES],
    limits: 'The MMAKF kit pages mark each item as competition or training equipment, and show whether each competition model’s WKF approval has been verified.',
    drafted: D,
  },
  {
    slug: 'what-karate-referees-wear',
    title: 'What a karate referee or judge wears',
    question: 'What should a karate referee wear?',
    answer: 'In WKF competition: a single-breasted navy-blue blazer, plain light-grey trousers without turn-ups, a white short-sleeved shirt, the official tie without a tiepin, plain dark blue or black socks, black slip-on shoes, and a black whistle on a discreet white cord.',
    sections: [
      { h: 'The rule (Article 2.1.1)', list: ['A single-breasted navy-blue blazer (colour code 19-4023 TPX).', 'Plain light-grey trousers without turn-ups (colour code 18-0201 TPX).', 'A white shirt with short sleeves.', 'Plain dark blue or black socks and black slip-on shoes for the match area.', 'An official tie, worn without a tiepin.', 'A black whistle with a discreet white cord.'] },
      { h: 'Allowed, and not allowed', p: ['A plain wedding band, approved religious headwear, a hairclip and discreet earrings are allowed. Phones, smartwatches and sunglasses are not, and heels over 4 cm may not be worn with the uniform.'] },
      { h: 'Buying the dress is not accreditation', p: ['Referees and judges are qualified by their federation’s courses and examinations. The MMAKF referee kits are the dress and equipment, tailored to your measurements.'] },
    ],
    links: [{ label: 'Referee and judge collection', href: '/shop/referee-judge-kits' }],
    sources: [KUMITE_RULES],
    limits: 'National federations and multisport events can set their own dress; follow your federation’s instructions.',
    drafted: D,
  },
  {
    slug: 'karate-gi-sizing',
    title: 'How to choose the size of a Karate-Gi',
    question: 'How should a Karate-Gi be sized?',
    answer: 'MMAKF sizes are the wearer’s height in centimetres, from 110 to 200 cm, in men’s, women’s and children’s cuts. On the body, the jacket should cover the hips but not reach past three-quarters of the thigh, and the trousers should cover at least two-thirds of the shin without going below the ankle bone.',
    sections: [
      { h: 'Choosing', list: ['Measure the wearer’s height without shoes and choose that size, or the next one up between sizes.', 'The children’s cut comes in sizes up to 160 cm; above that choose the women’s or men’s cut.', 'For a double set, both uniforms are the same size; for two sizes, order single uniforms.'] },
      { h: 'How it should fit (the WKF rules)', list: ['Jacket: covers the hips when belted, no longer than three-quarters of the thigh.', 'Sleeves: no longer than the bend of the wrist and no shorter than halfway down the forearm; not rolled up.', 'Trousers: cover at least two-thirds of the shin and do not reach below the ankle bone; not rolled up.'] },
    ],
    links: [{ label: 'Karate-Gi', href: '/shop/karate-gi' }],
    sources: [KATA_RULES, KUMITE_RULES],
    limits: 'Cuts differ between makers. If unsure between two sizes, ask the office before ordering, especially with a name embroidered, which cannot be undone.',
    drafted: D,
  },
  {
    slug: 'karate-gi-care',
    title: 'How to look after a karate uniform',
    question: 'How should a karate uniform be maintained?',
    answer: 'Follow the care label. In general: wash after training rather than leaving it damp in a bag, wash white uniforms apart from coloured items, do not bleach embroidery or coloured belts, and dry it fully before packing it away.',
    sections: [
      { h: 'After every session', list: ['Take it out of the bag and let it air.', 'Wash it, or at least hang it to dry fully before the next session.'] },
      { h: 'Washing', list: ['Wash as the care label says.', 'Turn embroidered jackets inside out.', 'Wash whites on their own; coloured belts can run.', 'Avoid bleach on embroidery and belts.'] },
      { h: 'Drying and storing', list: ['Dry it fully before packing it away; high heat in a dryer can shrink cotton.', 'Store it dry and folded, the belt rolled.', 'For competition, the uniform must not be altered or shaped (WKF rules, 2026).'] },
    ],
    links: [{ label: 'Karate-Gi', href: '/shop/karate-gi' }],
    sources: [KATA_RULES],
    limits: 'This is general care advice; the label of the uniform you have comes first.',
    drafted: D,
  },
  {
    slug: 'karate-equipment-for-children',
    title: 'Karate equipment for children',
    question: 'Which karate equipment is suitable for children?',
    answer: 'A children’s-cut karate-gi in the child’s height, and the white belt, are all a beginner needs. For kumite, the WKF rules require athletes under 14 to wear an approved helmet and an external body protector, and girls under 14 a chest protector, as well as the standard protective equipment.',
    sections: [
      { h: 'Uniform', p: ['The MMAKF children’s cut comes in sizes from 110 to 160 cm (the wearer’s height). Older and taller children wear the women’s or men’s cut.'] },
      { h: 'Protection for sparring', list: ['Mitts, a gum shield, shin and foot protection, as for adults.', 'Under 14: a helmet and an external body protector.', 'Girls under 14: a chest protector as well.'] },
      { h: 'Kits for children', p: ['The MMAKF practice and athlete kits ask the athlete’s age group, and limit a child to children’s sizes, so the equipment fits.'] },
    ],
    links: [{ label: 'Karate-Gi', href: '/shop/karate-gi' }, { label: 'Complete practice kit', href: '/shop/practice-kit' }],
    sources: [KUMITE_RULES],
    limits: 'Children grow quickly; check sizes before each order, and follow the instructor’s rules for your child’s age group.',
    drafted: D,
  },
  {
    slug: 'how-to-wear-a-karate-gi',
    title: 'How to put on a karate-gi and tie the belt',
    question: 'How do you wear a karate-gi and tie a karate belt?',
    answer: 'Trousers first, tied firmly; then the jacket, left side crossed over the right, with its inside and outside ties fastened; then the belt, wrapped twice around the waist from the middle and finished with a flat square knot, the two ends hanging evenly.',
    sections: [
      { h: 'The trousers', list: ['Step in with the front of the trousers facing forward (the side with the drawstring loops or the label, on most uniforms).', 'Pull the drawstring snug and tie it with a bow you can undo; tuck the ends in.'] },
      { h: 'The jacket', list: ['Put it on and bring the right side across your body first.', 'Fasten the inside tie of the right side to the tie inside the left side.', 'Cross the left side over the right, and fasten the two outside ties at your left hip.', 'In competition the ties must be fastened at the start; a jacket without ties is not allowed (WKF rules, 2026).'] },
      { h: 'The belt', list: ['Find the middle of the belt and place it on your stomach, just below the navel.', 'Wrap both ends around your back and bring them to the front again, keeping the layers flat.', 'Cross the left end over the right and tuck it up under both layers of the belt.', 'Cross the top end over the other and pull it through the loop: a flat square knot.', 'Pull tight and check that both ends hang to the same length.'] },
      { h: 'Check the fit', p: ['The jacket should cover your hips when belted, the sleeves reach no further than the wrist bend, and the trousers stop above the ankle bone. Sleeves and trouser legs are worn down, not rolled up.'] },
    ],
    links: [{ label: 'Karate-Gi', href: '/shop/karate-gi' }],
    sources: [KATA_RULES, KUMITE_RULES],
    limits: 'Dojos differ in small details of the knot; your instructor’s way is the right one in your dojo.',
    drafted: D,
  },
  {
    slug: 'how-to-wear-kumite-protection',
    title: 'How to put on kumite protective equipment',
    question: 'How do you put on kumite protective equipment?',
    answer: 'From the inside out: a groin guard (male athletes) and any chest protector under the uniform, then the body protector as its maker shows, the shin and foot protectors, the gum shield, and the mitts last, in the colour of the draw. Everything should be firm and nothing should move when you do.',
    sections: [
      { h: 'In this order', list: ['Groin guard (male athletes), under the trousers.', 'Chest protector for women and girls, as its maker shows; or an integrated chest and body protector.', 'Body protector, fitted and fastened as the maker shows; athletes under 14 wear a helmet and an external body protector in WKF events.', 'Shin pads on the front of the shin, then the foot protectors over the instep, with the loop around the toes or ball of the foot.', 'The gum shield, fitted beforehand as its maker instructs.', 'The mitts last, so your hands are free until then.'] },
      { h: 'Check before you bow in', list: ['Nothing slides when you kick, step or turn.', 'Straps and Velcro are fastened flat.', 'Your colour matches the draw: red (AKA) or blue (AO).'] },
      { h: 'After training', list: ['Wipe the protectors and let them dry fully before packing them away.', 'Rinse the gum shield and keep it in its case.'] },
    ],
    links: [{ label: 'Professional WKF Kumite Kit', href: '/shop/wkf-athlete-kits' }, { label: 'Complete practice kit', href: '/shop/practice-kit' }],
    sources: [KUMITE_RULES],
    limits: 'Each maker’s fitting instructions come first; in competition the equipment must be WKF-approved models.',
    drafted: D,
  },
  {
    slug: 'how-to-use-training-equipment',
    title: 'How to use the training equipment in a karate kit',
    question: 'How should you use karate training equipment such as resistance bands, agility ladders and balance boards?',
    answer: 'Warm up first, check each piece before use, and start slowly: bands without nicks and firmly anchored, ladders and cones on a flat surface that does not slip, a balance board near a wall, and the foam roller on muscles rather than joints.',
    sections: [
      { h: 'Piece by piece', list: ['Resistance bands: look for nicks or tears first; anchor them firmly; never let go while a band is stretched.', 'Agility ladder and cones: on a flat floor that does not slip; quick light steps before speed.', 'Balance board: start beside a wall or a partner; small movements first.', 'Stretching strap: ease into a stretch and hold it; no bouncing.', 'Foam roller and massage ball: roll slowly over the muscles; stay off joints and bones; stop if it hurts.', 'Reaction ball: throw against a wall at a steady height and catch with soft hands.'] },
      { h: 'Recording your practice', list: ['Put the phone at about hip height on the tripod, far enough back to see you from head to feet.', 'Light from the front (the ring light behind the phone), not from a window behind you.', 'Record a kata from the front and from the side; watch it with your instructor.'] },
    ],
    links: [{ label: 'Complete practice kit', href: '/shop/practice-kit' }, { label: 'Professional WKF Kata Kit', href: '/shop/wkf-athlete-kits' }],
    sources: [WKF_DOCS],
    limits: 'General guidance only. With an injury or a health condition, ask your doctor and your instructor before training.',
    drafted: D,
  },
];

export const guideBySlug = (slug: string) => SHOP_GUIDES.find((g) => g.slug === slug) ?? null;
/** The exact text an approval covers. */
export const guideContent = (slug: string): string | null => {
  const g = guideBySlug(slug);
  return g ? JSON.stringify(g) : null;
};
