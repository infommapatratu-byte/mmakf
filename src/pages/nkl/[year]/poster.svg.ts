/**
 * GET /nkl/2027/poster.svg — a printable A4 poster of the edition, drawn from
 * its record (owner, 23 December 2026: "downloadable posters ... promotional
 * kits for coaches, academies, schools and state representatives"). Only
 * confirmed facts; "To be confirmed" where the record has none. ?download=1
 * saves it as a file.
 */
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { editionForYear, editionFlagship } from '@/db/campaigns';
import { SITE_ORIGIN } from '@/lib/brand';

export const prerender = false;

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export const GET: APIRoute = async ({ params, url }) => {
  const year = String(params.year ?? '');
  let v: Awaited<ReturnType<typeof editionFlagship>> = null;
  try {
    const e: any = isConfigured() ? await editionForYear(db(), year) : null;
    v = e ? await editionFlagship(db(), e.code) : null;
  } catch { v = null; }
  if (!v) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

  const host = SITE_ORIGIN.replace(/^https?:\/\//, '').replace(/^www\./, '');
  const name = v.facts.title.replace(new RegExp(`\\s*${v.year ?? '\\b\\B'}\\s*$`), '').trim().toUpperCase();
  const lines = [
    v.placeText ?? 'City to be confirmed',
    v.datesText ?? 'Dates to be confirmed',
  ];
  const format = [v.format.who, v.format.what].filter(Boolean).join(' · ');
  const reg = v.phase.startsWith('registration_') && v.phase !== 'registration_closed';
  const url2 = `${host}/nkl/${v.year ?? ''}${reg ? '/register' : ''}`;
  // A poster is printed and opened on machines without Oswald, so every line is sized to fit the page in
  // the widest fallback (Arial), not only in the designed face; and the lines follow one another, so a
  // long title or city pushes the rest down instead of running into it.
  const nameLines = wrap(name, 13);
  const nameSize = Math.min(...nameLines.map((l) => fit(l, 230, 0.72)));
  const metaSize = Math.min(fit(lines[0], 96, 0.72, 6), fit(lines[1], 96, 0.72, 6));
  let y = 420;
  const nameY = nameLines.map((_, i) => (y = i === 0 ? y + Math.round(nameSize * 0.96) : y + nameSize));
  const yearSize = v.year ? fit(v.year, 430, 0.6, 12) : 0;
  const yearY = v.year ? (y = y + Math.round(yearSize * 0.72) + 150) : y;
  const ruleY = (y = y + 60);
  const metaY = [(y = y + 150), (y = y + Math.round(metaSize * 1.35))];
  const formatY = format ? (y = y + 130) : y;
  const statusY = (y = y + 120);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 2100 2970" role="img" aria-label="${esc(`${v.name}, ${lines.join(', ')}`)}">
  <title>${esc(v.name)}</title>
  <rect width="2100" height="2970" fill="#141210"/>
  <rect x="0" y="0" width="2100" height="36" fill="#b3141b"/>
  <rect x="160" y="${ruleY}" width="180" height="10" fill="#b3141b"/>
  <g font-family="Oswald, 'Bebas Neue', 'Arial Narrow', Arial, sans-serif" fill="#ffffff">
    <text x="160" y="420" font-size="64" letter-spacing="18" fill="#d7b45e">MMAKF PRESENTS</text>
    ${nameLines.map((l, i) => `<text x="160" y="${nameY[i]}" font-size="${nameSize}" font-weight="600">${esc(l)}</text>`).join('\n    ')}
    ${v.year ? `<text x="150" y="${yearY}" font-size="${yearSize}" font-weight="600" fill="#d7b45e" letter-spacing="12">${esc(v.year)}</text>` : ''}
    <text x="160" y="${metaY[0]}" font-size="${metaSize}" letter-spacing="6">${esc(lines[0].toUpperCase())}</text>
    <text x="160" y="${metaY[1]}" font-size="${metaSize}" letter-spacing="6">${esc(lines[1].toUpperCase())}</text>
    ${format ? `<text x="160" y="${formatY}" font-size="${fit(format, 62, 0.52)}" fill="#d9d3ca" font-family="Inter, Arial, sans-serif">${esc(format)}</text>` : ''}
    <text x="160" y="${statusY}" font-size="${fit(v.status, 62, 0.52)}" fill="#d9d3ca" font-family="Inter, Arial, sans-serif">${esc(v.status)}</text>
  </g>
  <rect x="160" y="2280" width="1780" height="300" rx="18" fill="${reg ? '#b3141b' : '#2a2622'}"/>
  <g font-family="Oswald, 'Arial Narrow', Arial, sans-serif" fill="#ffffff">
    <text x="230" y="2400" font-size="64" letter-spacing="10">${reg ? 'REGISTER ONLINE' : 'EVERYTHING ABOUT THE LEAGUE'}</text>
    <text x="230" y="2510" font-size="${fit(url2, 88, 0.62, 0, 1640)}" font-weight="600">${esc(url2)}</text>
  </g>
  <text x="160" y="2800" font-size="${fit(`Modern Martial Arts Karate-Do Federation of India · ${host}`, 48, 0.52)}" fill="#bdb6ab" font-family="Inter, Arial, sans-serif">Modern Martial Arts Karate-Do Federation of India · ${esc(host)}</text>
</svg>`;
  const headers: Record<string, string> = {
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  };
  if (url.searchParams.get('download') === '1') headers['Content-Disposition'] = `attachment; filename="${v.tag}-poster.svg"`;
  return new Response(svg, { status: 200, headers });
};

/**
 * The largest font size, up to max, at which text fits in the width available (1780 units: the page less
 * its margins), taking em as a generous average character width for the widest fallback face and adding
 * the letter-spacing.
 */
function fit(text: string, max: number, em: number, spacing = 0, avail = 1780): number {
  const n = Math.max(1, [...text].length);
  return Math.max(24, Math.min(max, Math.floor((avail - n * spacing) / (n * em))));
}

/** Break a title into lines of at most n characters, on spaces. */
function wrap(text: string, n: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/)) {
    if (line && (line + ' ' + w).length > n) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  return out.slice(0, 3);
}
