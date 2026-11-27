// Press coverage of the federation's athletes, kept in the repository so it is
// reviewable and appears alongside whatever news the office edits in the CMS.
//
// Owner, 27 November 2026: "put some more latest news ... each year's students'
// wins from school to district to state to national to international level".
// Every item here is a REPORT someone else published, read and checked on the
// day it was added: the date is when it was reported, the source names the
// paper, and nothing goes beyond what the report says. Children are named by
// first name only. Posts from the federation's Facebook and Instagram pages are
// added the same way once the office sends them (those pages need a login, so
// they cannot be read from here).

export interface NewsItem {
  id: number | string;
  title: string;
  date: string;
  type: string;
  img?: string;
  source: string;
  sourceUrl?: string;
  body: string;
}

export const PRESS_NEWS: NewsItem[] = [
  {
    id: 'press-2023-01-paris',
    title: 'Selected for India at the International Open Karate Championship, Paris',
    date: 'Jan 2023',
    type: 'International',
    source: 'Lagatar24, 3 January 2023',
    sourceUrl: 'https://lagatar24.com/ramgarhs-karateka-to-take-part-in-international-open-karate-cship',
    body: 'Siddharth Prasad, who trains at the karate centre in Rasda, Ramgarh district, under Chief Instructor Sensei Vikas Pathak, was selected for the Indian team at the International Open Karate Championship in Paris, France, on 20–22 January. He had trained for eight years and won the National Karate Championship four times. The team was led by Ganesh Gadrikaran, Chief Instructor of the Modern Martial Arts Karate-Do Federation.',
  },
  {
    id: 'press-2022-08-shimla',
    title: 'Gold at the Oceanic Cup National Karate Championship, Shimla',
    date: 'Aug 2022',
    type: 'National',
    source: 'Lagatar24, 22 August 2022',
    sourceUrl: 'https://lagatar24.com/patratu-op-jindal-schools-vansh-wins-gold-in-national-karate-championship/',
    body: 'Vansh, a Class 6 student of OP Jindal School, Patratu, won gold at the Oceanic Cup National Karate Championship in Shimla. He is coached by his father, Dheeraj Kumar Pathak, the school\'s physical education teacher.',
  },
];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Nov 2023", "2023-11-04" or "November 2023" → a sortable number (0 when unreadable). */
function when(date: unknown): number {
  const t = String(date ?? '').trim().toLowerCase();
  const iso = /^(\d{4})-(\d{2})/.exec(t);
  if (iso) return Number(iso[1]) * 100 + Number(iso[2]);
  const m = /([a-z]{3})[a-z]*\s+(\d{4})/.exec(t);
  if (m && MONTHS.includes(m[1])) return Number(m[2]) * 100 + MONTHS.indexOf(m[1]) + 1;
  const y = /(\d{4})/.exec(t);
  return y ? Number(y[1]) * 100 : 0;
}

/** The office's own news with the press coverage, newest first, without repeating a title. */
export function withPress(news: unknown): NewsItem[] {
  const own = Array.isArray(news) ? (news as NewsItem[]) : [];
  const seen = new Set(own.map((n) => String(n.title ?? '').trim().toLowerCase()));
  const merged = [...own, ...PRESS_NEWS.filter((p) => !seen.has(p.title.trim().toLowerCase()))];
  return merged
    .map((n, i) => ({ n, i }))
    .sort((a, b) => when(b.n.date) - when(a.n.date) || a.i - b.i)
    .map((x) => x.n);
}
