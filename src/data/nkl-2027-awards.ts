// The NKL 2027 awards and prize catalogue.
//
// The prize schedule is the owner's, approved on 23 November 2026 ("I approve
// the NKL 2027 awards and prize structure. Do not ask me to manually create
// awards or enter each prize."). Amounts are in rupees. The recognition awards
// the brief named (Lifetime Achievement … Federation Recognition) are approved
// as trophies and certificates with no money unless the federation adds an
// amount. Awards the brief asked for by kind but did not list by name — for
// judges, technical officials, medical staff, volunteers and innovation — are
// loaded PROPOSED, for the federation to approve or remove.
//
// "Each Bronze" is paid to each of the two bronze medallists of a category,
// because WKF brackets award two bronze medals (repechage); the same applies
// to a team category's two third-placed teams. The number of bronzes is
// configurable per award, and the admin screen shows the liability it makes.

import type { AwardKind } from '@/db/nkl';

export const NKL_2027_AWARDS_AUTHORITY = "Owner's approval of 23 November 2026 (NKL 2027 awards and prize structure)";

export type AwardGroup = 'category' | 'team' | 'overall' | 'special' | 'officials' | 'recognition' | 'participation';
export type AwardScope = 'each_individual_category' | 'each_team_category' | 'edition';

export const AWARD_GROUPS: Record<AwardGroup, string> = {
  category: 'Individual category prizes',
  team: 'Team category prizes',
  overall: 'Overall state and delegation standings',
  special: 'Special awards',
  officials: 'Officials, staff and volunteers',
  recognition: 'Recognition awards',
  participation: 'Every athlete',
};

export interface AwardSpec {
  key: string;
  group: AwardGroup;
  scope: AwardScope;
  /** 1, 2 or 3 for placings; drawn from official results. */
  place?: 1 | 2 | 3;
  /** How many of this award each category gives (two bronzes). */
  perCategory?: number;
  kind: AwardKind;
  title: string;
  amountRupees: number | null;
  items: string[];
  eligibility: string;
  determination: string;
  presentation: string;
  /** Approved by the owner; false = proposed for the federation's decision. */
  approved: boolean;
}

const ATHLETE_ELIGIBILITY = 'An athlete entered in and competing at NKL 2027, eligible for the category, with no disciplinary sanction in force.';
const PAYOUT = 'Prize money is paid by bank transfer to the winner (to the parent or guardian of a minor) after identity and bank details are verified, with any tax the law requires deducted.';
const JURY = 'Chosen by the NKL awards jury — the Technical Director, the Chief Referee and two members named by the federation — and ratified by the federation; the jury records its reasons.';
const CLOSING = 'Presented at the closing ceremony.';

const placing = (scope: AwardScope, group: AwardGroup, place: 1 | 2 | 3, title: string, rupees: number, items: string[], perCategory = 1): AwardSpec => ({
  key: `${group}.place${place}`, group, scope, place, perCategory, kind: 'prize_money', title, amountRupees: rupees, items,
  eligibility: group === 'team' ? 'Each team entered in and competing in a team category; every member eligible for it.' : ATHLETE_ELIGIBILITY,
  determination: `From the category's official results: ${place === 1 ? 'first place' : place === 2 ? 'second place' : 'each of the two third places (WKF repechage)'}. Paid once the results are final, with no protest or appeal pending. ${PAYOUT}`,
  presentation: 'Presented at the category’s medal ceremony, after its final.',
  approved: true,
});

const special = (key: string, title: string, rupees: number, eligibility: string, criteria: string, approved = true): AwardSpec => ({
  key: `special.${key}`, group: 'special', scope: 'edition', kind: 'prize_money', title, amountRupees: rupees,
  items: ['Trophy', 'Certificate'], eligibility, determination: `${criteria} ${JURY} ${PAYOUT}`, presentation: CLOSING, approved,
});

const recognition = (key: string, title: string, eligibility: string, approved = true, group: AwardGroup = 'recognition'): AwardSpec => ({
  key: `${group}.${key}`, group, scope: 'edition', kind: 'trophy', title, amountRupees: null,
  items: group === 'officials' ? ['Memento', 'Certificate'] : ['Trophy', 'Certificate'],
  eligibility,
  determination: group === 'officials'
    ? 'Chosen from the edition’s evaluation records and the reports of the chiefs responsible, and ratified by the federation.'
    : 'Nominated by members of the federation’s Executive Committee and decided by the Executive Committee; the decision and its citation are recorded.',
  presentation: CLOSING, approved,
});

export const NKL_2027_AWARDS: AwardSpec[] = [
  placing('each_individual_category', 'category', 1, 'Individual gold — category champion', 100000, ['Gold medal', 'Certificate']),
  placing('each_individual_category', 'category', 2, 'Individual silver', 50000, ['Silver medal', 'Certificate']),
  placing('each_individual_category', 'category', 3, 'Individual bronze (each)', 25000, ['Bronze medal', 'Certificate'], 2),
  placing('each_team_category', 'team', 1, 'Team champion', 300000, ['Gold medals for the team', 'Team trophy', 'Certificates']),
  placing('each_team_category', 'team', 2, 'Team runner-up', 150000, ['Silver medals for the team', 'Certificates']),
  placing('each_team_category', 'team', 3, 'Team third place (each)', 75000, ['Bronze medals for the team', 'Certificates'], 2),
  ...([
    [1, 'Overall state/delegation champion', 500000],
    [2, 'Overall runner-up', 300000],
    [3, 'Overall third place', 200000],
  ] as const).map(([place, title, rupees]): AwardSpec => ({
    key: `overall.place${place}`, group: 'overall', scope: 'edition', place, kind: 'prize_money', title, amountRupees: rupees,
    items: ['Trophy', 'Certificate'],
    eligibility: 'A state association or delegation whose athletes competed at NKL 2027.',
    determination: 'Ranked on the medal table of official results by delegation: most gold medals, then most silver, then most bronze. A tie that remains is shared and the prize divided equally. Paid to the delegation’s association or academy, not to individuals.',
    presentation: CLOSING, approved: true,
  })),
  special('mvp', 'League MVP', 200000, ATHLETE_ELIGIBILITY, 'The athlete of the edition: results across categories, quality of performance and conduct.'),
  special('best-male', 'Best Male Athlete', 100000, ATHLETE_ELIGIBILITY, 'From the men’s gold medallists: medals won and quality of performance.'),
  special('best-female', 'Best Female Athlete', 100000, ATHLETE_ELIGIBILITY, 'From the women’s gold medallists: medals won and quality of performance.'),
  special('best-kata', 'Best Kata Athlete', 100000, ATHLETE_ELIGIBILITY, 'From the kata medallists: the judges’ technical and athletic scores across rounds.'),
  special('best-kumite', 'Best Kumite Athlete', 100000, ATHLETE_ELIGIBILITY, 'From the kumite medallists: bouts won, scoring and control.'),
  special('best-coach', 'Best Coach', 100000, 'A coach accredited for NKL 2027 whose credentials the federation has verified.', 'The results and conduct of the coach’s athletes, and the coach’s own conduct.'),
  special('best-academy', 'Best Academy/Club', 100000, 'An academy or club delegation at NKL 2027.', 'The academy delegations’ medal-table record, conduct and organisation.'),
  special('best-state', 'Best State Association', 100000, 'A state association delegation at NKL 2027.', 'Organisation, conduct, development of athletes and results.'),
  special('best-team', 'Best Team', 100000, 'A team entered in a team category.', 'From the team-category medallists: performance across rounds.'),
  special('best-official', 'Best Referee/Official', 50000, 'A referee, judge or technical official appointed to NKL 2027.', 'The officials’ evaluation scorecards and the Chief Referee’s report.'),
  special('rising-star', 'Rising Star', 50000, 'An athlete competing at their first national championship.', 'Performance and progress at the edition.'),
  special('young-athlete', 'Best Young Athlete', 50000, 'An athlete in the Under-14 or Cadet age groups.', 'Medals won and quality of performance.'),
  special('fair-play', 'Fair Play', 50000, 'Any athlete or team at NKL 2027.', 'Sporting conduct, as reported by referees and coaches.'),
  special('spirit', 'Spirit of Karate', 50000, 'Any athlete at NKL 2027.', 'Respect, etiquette and the values of karate-do on and off the tatami.'),
  special('outstanding-performance', 'Outstanding Performance', 50000, ATHLETE_ELIGIBILITY, 'A single performance or bout of exceptional quality.'),
  special('most-technical', 'Most Technical Performance', 50000, ATHLETE_ELIGIBILITY, 'Technical execution, as assessed by the judges.'),
  special('most-promising', 'Most Promising Athlete', 50000, 'An athlete in the Junior or Under-21 age groups.', 'Potential shown at the edition.'),
  recognition('lifetime', 'Lifetime Achievement Award', 'A person whose service to karate in India spans decades.'),
  recognition('distinguished-service', 'Distinguished Service Award', 'A person who has served the federation or the sport with distinction.'),
  recognition('contribution', 'Outstanding Contribution to Karate', 'A person or organisation that has advanced karate in India.'),
  recognition('leadership', 'Leadership Award', 'A leader of a state association, academy or federation body.'),
  recognition('international', 'International Contribution Award', 'A person who has represented or advanced Indian karate internationally.'),
  recognition('federation', 'Federation Recognition Award', 'A person or organisation the federation wishes to recognise.'),
  recognition('judge', 'Outstanding Judge', 'A judge appointed to NKL 2027.', false, 'officials'),
  recognition('technical', 'Outstanding Technical Official', 'A scorer, timekeeper, recorder or call-room official at NKL 2027.', false, 'officials'),
  recognition('medical', 'Medical Team Recognition', 'The edition’s medical team.', false, 'officials'),
  recognition('volunteer', 'Volunteer of the Edition', 'A volunteer at NKL 2027.', false, 'officials'),
  recognition('innovation', 'Innovation in Karate Development', 'A person or organisation with a new contribution to coaching, refereeing or the development of karate.', false),
  {
    key: 'participation.certificate', group: 'participation', scope: 'edition', kind: 'certificate', title: 'Certificate of participation',
    amountRupees: null, items: ['Certificate'], eligibility: 'Every athlete who competes at NKL 2027.',
    determination: 'Issued from the entry list once the athlete has competed; verifiable on the federation’s register.',
    presentation: 'Issued online after the edition.', approved: true,
  },
];
