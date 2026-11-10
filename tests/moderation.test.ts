import { describe, it, expect } from 'vitest';
import { moderateArticle, findingsText, overlap, MODERATION_RULES } from '../src/lib/moderation';

const LONG = 'Zenkutsu-dachi is the front stance of Shotokan karate. Keep the front knee over the toes and the back leg straight. '.repeat(9);
const base = { title: 'Front stance', summary: 'How to stand.', bodyMarkdown: LONG, references: [{ title: 'Best Karate', url: 'https://example.org/book' }] };
const rules = (r: ReturnType<typeof moderateArticle>) => r.findings.map((f) => `${f.severity}:${f.rule}`);

describe('the moderation engine publishes a clean article', () => {
  it('passes a referenced article with nothing to flag', () => {
    const r = moderateArticle(base);
    expect(r.verdict).toBe('publish');
    expect(r.findings).toEqual([]);
    expect(findingsText(r)).toBe('Every automatic check passed.');
  });

  it('never mistakes karate words with diacritics for abuse', () => {
    const r = moderateArticle({ ...base, bodyMarkdown: `${LONG} Shitō-ryū and Gōjū-ryū are taught here; Shito-ryu too.` });
    expect(r.verdict).toBe('publish');
  });
});

describe('it sends back what must change', () => {
  const blocked = (text: string) => rules(moderateArticle({ ...base, bodyMarkdown: `${LONG} ${text}` }));
  it('personal data', () => {
    expect(blocked('Call me on 98765 43210.')).toContain('block:personal_phone');
    expect(blocked('Call +91-9876543210 today.')).toContain('block:personal_phone');
    expect(blocked('Write to sensei@gmail.com.')).toContain('block:personal_email');
    expect(blocked('Write to admin@mmakf.in.')).not.toContain('block:personal_email');
    expect(blocked('Aadhaar 1234 5678 9012.')).toContain('block:identity_number');
    expect(blocked('PAN ABCDE1234F.')).toContain('block:identity_number');
  });
  it('abuse, shortened or bare-IP links, guarantees', () => {
    expect(blocked('This is bullshit.')).toContain('block:abuse');
    expect(blocked('Behenchod.')).toContain('block:abuse');
    expect(blocked('See https://bit.ly/abc123')).toContain('block:link_shortener');
    expect(blocked('See http://192.168.1.4/page')).toContain('block:ip_link');
    expect(blocked('We guarantee a government job after the course.')).toContain('block:guarantee');
    expect(blocked('100% selection for nationals.')).toContain('block:guarantee');
  });
  it('a copy of a live article, and an article with no references', () => {
    const r = moderateArticle(base, { existing: [{ slug: 'front', title: 'Front stance basics', bodyMarkdown: LONG }] });
    expect(rules(r)).toContain('block:duplicate');
    expect(rules(moderateArticle({ ...base, references: [] }))).toContain('block:no_references');
    expect(moderateArticle({ ...base, references: [] }).verdict).toBe('return');
  });
});

describe('it asks a person about what needs judgement', () => {
  const flagged = (text: string, ctx = {}) => rules(moderateArticle({ ...base, bodyMarkdown: `${LONG} ${text}` }, ctx));
  it('medical, earnings, licence and degree claims', () => {
    expect(flagged('Karate cures diabetes.')).toContain('review:medical_claim');
    expect(flagged('It is clinically proven to help.')).toContain('review:medical_claim');
    expect(flagged('Coaches earn ₹50,000 a month.')).toContain('review:earnings_claim');
    expect(flagged('You will be WKF licensed after this.')).toContain('review:licence_claim');
    expect(flagged('MMAKF awards a degree in karate.')).toContain('review:licence_claim');
  });
  it('a child named with an age', () => {
    expect(flagged('Aarav Sharma, aged 9, won gold.')).toContain('review:child_identity');
    expect(flagged('Diya (8) passed her grading.')).toContain('review:child_identity');
    expect(flagged('An adult class of 40 people trained.')).not.toContain('review:child_identity');
  });
  it('spam patterns and a short article', () => {
    expect(flagged('BUY NOW!!!!')).toEqual(expect.arrayContaining(['review:punctuation', 'review:promotion']));
    expect(rules(moderateArticle({ ...base, bodyMarkdown: 'Too short to judge alone. '.repeat(10) }))).toContain('review:short');
    expect(rules(moderateArticle({ ...base, bodyMarkdown: `${'KIAI LOUDLY IN EVERY CLASS TODAY. '.repeat(30)}` }))).toContain('review:shouting');
    expect(rules(moderateArticle({ ...base, bodyMarkdown: `${LONG}\n${'The same sentence again and again.\n'.repeat(4)}` }))).toContain('review:repetition');
  });
  it('a video outside the federation media library, and credentials the register does not show', () => {
    expect(flagged('\n\nhttps://youtu.be/dQw4w9WgXcQ\n')).toContain('review:video_unlisted');
    expect(flagged('\n\nhttps://youtu.be/dQw4w9WgXcQ\n', { libraryVideoIds: new Set(['dQw4w9WgXcQ']) })).not.toContain('review:video_unlisted');
    const creds = (c: string, grade: string | null) => rules(moderateArticle({ ...base, authorCredentials: c }, { authorGrade: grade }));
    expect(creds('4th Dan, chief instructor', 'Shodan')).toContain('review:credentials');
    expect(creds('Shodan', 'Shodan (1st Dan)')).not.toContain('review:credentials');
    expect(creds('Club instructor', null)).not.toContain('review:credentials');
  });
  it('a near-copy goes to a person rather than back', () => {
    const half = LONG.slice(0, Math.floor(LONG.length * 0.45));
    const r = moderateArticle({ ...base, bodyMarkdown: `${half} ${'Kokutsu-dachi moves the weight back, seventy per cent on the rear leg, with the front foot light. '.repeat(6)}` }, { existing: [{ slug: 'front', title: 'Front stance basics', bodyMarkdown: LONG }] });
    expect(rules(r)).toContain('review:near_duplicate');
    expect(r.verdict).toBe('review');
  });
});

describe('the rules are listed for writers and the office', () => {
  it('names every rule with what happens', () => {
    expect(MODERATION_RULES.length).toBeGreaterThanOrEqual(10);
    expect(MODERATION_RULES.every((r) => r.text.length > 10)).toBe(true);
  });
  it('measures overlap in five-word runs', () => {
    expect(overlap(LONG, LONG)).toBe(1);
    expect(overlap(LONG, 'Something entirely different about kata and breathing and timing.'.repeat(20))).toBe(0);
  });
});
