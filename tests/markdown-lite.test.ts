import { describe, it, expect } from 'vitest';
import { renderMarkdownLite, inline, safeHref, escapeHtml, youtubeId } from '../src/lib/markdown-lite';

describe('markdown-lite: nothing in a published document can run as script', () => {
  it('shows raw HTML as text', () => {
    const html = renderMarkdownLite('Hello <script>alert(1)</script> <img src=x onerror=alert(1)>');
    expect(html).not.toMatch(/<script|<img/i);
    expect(html).toContain('&lt;script&gt;');
  });

  it('refuses javascript:, data: and protocol-relative links', () => {
    for (const href of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', '//evil.example/x', 'vbscript:x']) {
      expect(safeHref(href)).toBeNull();
      expect(inline(`[click](${href})`)).not.toMatch(/<a /);
    }
  });

  it('cannot break out of an href attribute', () => {
    const html = inline('[x](https://a.example/"onmouseover="alert(1))');
    expect(html).not.toMatch(/onmouseover="/);
  });

  it('escapes the five HTML characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
});

describe('markdown-lite: the forms a policy uses', () => {
  const doc = [
    '# What we hold',
    'Name, date of birth and **grade**.',
    'A second line of the same paragraph.',
    '',
    '- membership',
    '- grading',
    '',
    '1. access',
    '2. correction',
    '',
    '> Children are protected first.',
    '',
    '---',
    'Write to admin@mmakf.in or see [the contact page](/contact) and https://www.mmakf.in/verify.',
  ].join('\n');
  const html = renderMarkdownLite(doc);

  it('shifts headings down one level and gives them ids', () => {
    expect(html).toContain('<h2 id="what-we-hold">What we hold</h2>');
  });
  it('joins wrapped lines into one paragraph and keeps bold', () => {
    expect(html).toContain('<p>Name, date of birth and <strong>grade</strong>. A second line of the same paragraph.</p>');
  });
  it('renders bullet and numbered lists', () => {
    expect(html).toContain('<ul><li>membership</li><li>grading</li></ul>');
    expect(html).toContain('<ol><li>access</li><li>correction</li></ol>');
  });
  it('renders quotes and rules', () => {
    expect(html).toContain('<blockquote><p>Children are protected first.</p></blockquote>');
    expect(html).toContain('<hr />');
  });
  it('links emails, site paths and bare https addresses', () => {
    expect(html).toContain('<a href="mailto:admin@mmakf.in">admin@mmakf.in</a>');
    expect(html).toContain('<a href="/contact">the contact page</a>');
    expect(html).toContain('<a href="https://www.mmakf.in/verify" rel="noopener noreferrer">https://www.mmakf.in/verify</a>.');
  });
  it('gives nothing for empty text', () => {
    expect(renderMarkdownLite('')).toBe('');
    expect(renderMarkdownLite(null)).toBe('');
  });
});


describe('markdown-lite: curated video in Knowledge Centre articles', () => {
  it('reads the video id from every usual YouTube address, and nothing else', () => {
    for (const u of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ', 'https://youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=30s']) {
      expect(youtubeId(u)).toBe('dQw4w9WgXcQ');
    }
    for (const u of ['https://evil.example/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', 'https://youtube.com/watch?v=short', 'https://youtube.com/watch?v=dQw4w9WgXcQ"><script>']) {
      expect(youtubeId(u)).toBeNull();
    }
  });

  it('embeds a YouTube address alone on its line, privacy-enhanced, only when asked', () => {
    const src = 'Watch the kata:\n\nhttps://youtu.be/dQw4w9WgXcQ\n\nThen practise.';
    const html = renderMarkdownLite(src, { embeds: true });
    expect(html).toContain('<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"');
    expect(html).toContain('<p>Then practise.</p>');
    expect(renderMarkdownLite(src)).not.toContain('<iframe');
    // A video address inside a sentence stays a link.
    expect(renderMarkdownLite('See https://youtu.be/dQw4w9WgXcQ now', { embeds: true })).not.toContain('<iframe');
  });
});
