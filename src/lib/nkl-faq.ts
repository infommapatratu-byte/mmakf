// The questions people ask about a league edition, answered from its record.
//
// The brief (22 Nov 2026, part 31): answer directly, be factually accurate,
// link to the official pages, "clearly distinguish confirmed information from
// provisional information", and "do not manufacture answers to unresolved
// questions". So every answer here is built from the edition's own facts:
// a confirmed date is stated, a proposed one is called proposed, and a
// question the federation has not settled (prize money before it is
// published) says that it has not been announced. Nothing here ranks the
// league against any other competition; a claim nobody can check is not an
// answer.

import type { EditionAward, PublicFact } from '@/db/nkl';
import { formatMinor } from '@/lib/inr';

export interface FaqItem { q: string; a: string }

export interface EditionFaqInput {
  title: string;
  code: string;
  facts: { dates: PublicFact; city: PublicFact; venue: PublicFact };
  registrationOpen: boolean;
  registrationClosesAt: Date | string | null;
  ageGroups: string[];
  categoryCount: number;
  hasTeamCategories: boolean;
  fees: Array<{ label: string; amountPaise: number }>;
  awards: EditionAward[];
}

const rupees = (paise: number) => formatMinor(paise).replace(/\.00$/, '');
const list = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const day = (d: Date | string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

export function editionFaq(e: EditionFaqInput): FaqItem[] {
  const out: FaqItem[] = [];
  const { dates, city, venue } = e.facts;

  out.push({
    q: `When is ${e.title}?`,
    a: dates.confirmed ? `${e.title} takes place on ${dates.value}.`
      : dates.proposed ? `${e.title} is proposed for ${dates.proposed}. The dates are confirmed on this page when the federation fixes them.`
      : 'The dates are announced on this page once the federation fixes them.',
  });

  out.push({
    q: `Where is ${e.title} held?`,
    a: venue.confirmed && city.confirmed ? `At ${venue.value}, ${city.value}.`
      : city.confirmed ? `In ${city.value}. The venue is announced on this page once it is confirmed.`
      : city.proposed ? `${city.proposed} is the proposed host city. The venue is announced on this page once it is confirmed.`
      : 'The host city and venue are announced on this page once they are confirmed.',
  });

  out.push({
    q: `How do I register for ${e.title}?`,
    a: e.registrationOpen
      ? `Online. Clubs and state associations register their teams at www.mmakf.in/compete/${e.code}: the team, its athletes and coaches, their categories and the entry fees. An athlete can also enter alone on www.mmakf.in/events with an MMAKF membership number and date of birth.${e.registrationClosesAt ? ` Registration closes on ${day(e.registrationClosesAt)}.` : ''}`
      : 'Registration opens online when the federation announces it. Clubs and state associations register their teams at www.mmakf.in/compete.',
  });

  out.push({
    q: 'Who can take part?',
    a: 'MMAKF members whose membership is active on the first day of competition, in an age group and category they are eligible for. As in the WKF rules, age is taken on the first day of competition. A member who is not yet registered registers at www.mmakf.in/register.',
  });

  if (e.categoryCount > 0) {
    out.push({
      q: `What are the categories at ${e.title}?`,
      a: `${e.categoryCount} categories in kata and kumite${e.hasTeamCategories ? ', individual and team,' : ''}${e.ageGroups.length ? ` for ${list(e.ageGroups)}` : ''}. Kumite is held in the WKF weight divisions, separately for men and women. The full list is on this page.`,
    });
  }

  if (e.fees.length) {
    out.push({
      q: `What is the entry fee for ${e.title}?`,
      a: `${list(e.fees.map((f) => `${f.label}: ${rupees(f.amountPaise)}`))}, per category entered. Fees are paid online when entering, by UPI, card or net banking.`,
    });
  }

  const prizes = e.awards.filter((a) => a.kind === 'prize_money');
  const others = e.awards.filter((a) => a.kind !== 'prize_money');
  out.push({
    q: `Is there prize money at ${e.title}?`,
    a: prizes.length
      ? `Yes: ${list(prizes.map((p) => `${p.title}${p.amountPaise ? ` (${rupees(p.amountPaise)})` : ''}`))}.${others.length ? ` Other awards: ${list(others.map((o) => o.title))}.` : ''}`
      : others.length
        ? `No prize money has been announced. The awards are: ${list(others.map((o) => o.title))}.`
        : 'The awards and any prize money are announced on this page once the federation approves them.',
  });

  out.push({
    q: 'Where can I see the draws and results?',
    a: 'Draws, bouts and results are published on www.mmakf.in/competitions and the live scoreboard as the competition runs, and every result is kept on the athlete’s permanent record.',
  });
  return out;
}
