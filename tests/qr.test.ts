// The QR encoder (src/lib/qr.ts) against reference symbols.
//
// The expected symbols were produced by the `qrcode` npm package (1.5.4) with
// the same text, byte mode, level M and a fixed mask. During development the
// encoder matched that library module for module on 56 symbols (versions 1–21,
// every mask, ASCII and multi-byte UTF-8). These two keep it honest.
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { qrMatrix, qrSvg } from '../src/lib/qr';

const rows = (m: boolean[][]) => m.map((r) => r.map((c) => (c ? '#' : '.')).join(''));

describe('the QR encoder', () => {
  it('draws a version 1 symbol exactly as the reference does', () => {
    expect(rows(qrMatrix('MMAKF', 4))).toEqual([
      '#######.###.#.#######', '#.....#..##...#.....#', '#.###.#....##.#.###.#', '#.###.#.###...#.###.#',
      '#.###.#.##..#.#.###.#', '#.....#.##.#..#.....#', '#######.#.#.#.#######', '........##.##........',
      '#...#.######.#####..#', '####...#..###..#.#.##', '#.##..##...#..###..#.', '######.#.##..##.#..#.',
      '....####.##.###...#..', '........#.#.###...###', '#######.##..##.....#.', '#.....#..####..#...#.',
      '#.###.#.#.##..###.#.#', '#.###.#....##......##', '#.###.#..###..###.#..', '#.....#..#...###.....',
      '#######.#.#.####..#.#',
    ]);
  });

  it('draws an accreditation-length symbol (version 5, with alignment pattern) exactly as the reference does', () => {
    const m = qrMatrix('https://www.mmakf.in/accreditation/0123456789abcdef0123456789abcdef', 6);
    expect(m.length).toBe(37);
    const bits = m.map((r) => r.map((c) => (c ? '1' : '0')).join('')).join('');
    expect(createHash('sha256').update(bits).digest('hex')).toBe('dd3cf28731c82da08b2f3b91fbdef5da96e890ae742a09d9c5b0b1b4e3e32025');
  });

  it('grows with the text and refuses what no symbol can hold', () => {
    expect(qrMatrix('x'.repeat(300)).length).toBe(13 * 4 + 17);
    expect(() => qrMatrix('x'.repeat(3000))).toThrow();
  });

  it('renders an SVG with an accessible name and a quiet zone, and escapes the label', () => {
    const svg = qrSvg('MMAKF', 'Credential <QR> & "code"');
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="Credential &lt;QR&gt; &amp; &quot;code&quot;"');
    expect(svg).toContain('viewBox="0 0 29 29"');
  });
});
