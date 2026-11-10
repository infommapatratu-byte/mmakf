// A small Markdown renderer for text the federation publishes through its
// document register (the privacy notice, policies, regulations).
//
// ESCAPE FIRST. Every character of the source is HTML-escaped before any form
// is recognised, so raw HTML in a published document is shown as text and can
// never run as script on www.mmakf.in. Links are accepted only to https/http,
// mailto, tel and the site's own paths; a javascript: or data: link stays text.
//
// Forms: # headings (shifted down one level: the page's own title is the h1),
// paragraphs, - and 1. lists, > quotes, --- rules, **bold**, *italic*,
// [label](url), and bare https:// links and email addresses.

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ESC[c]);
}

/** A link target the site will render, or null. Takes the raw (unescaped) value. */
export function safeHref(raw: string): string | null {
  const u = String(raw ?? '').trim();
  if (/^https?:\/\/[^\s<>"']+$/i.test(u)) return u;
  if (/^mailto:[^\s@<>"']+@[^\s@<>"']+$/i.test(u)) return u;
  if (/^tel:\+?[0-9][0-9 -]{5,}$/i.test(u)) return u;
  if (/^\/(?!\/)[^\s<>"']*$/.test(u)) return u;
  return null;
}

function anchor(href: string, label: string): string {
  const external = /^https?:/i.test(href);
  return `<a href="${escapeHtml(href)}"${external ? ' rel="noopener noreferrer"' : ''}>${label}</a>`;
}

/** Inline forms over one block of raw text. Returns HTML. */
export function inline(raw: string): string {
  // Explicit links are cut out first, so the bare-URL pass cannot reach inside
  // them; each is replaced by a placeholder no source text can contain.
  const held: string[] = [];
  const hold = (html: string) => `\u0000${held.push(html) - 1}\u0000`;
  let text = String(raw ?? '').replace(/\u0000/g, '');

  text = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (whole, label: string, href: string) => {
    const h = safeHref(href);
    return h ? hold(anchor(h, emphasis(escapeHtml(label)))) : whole;
  });
  text = text.replace(/\bhttps?:\/\/[^\s<>"'()]+[^\s<>"'().,;:!?]/gi, (url) => hold(anchor(url, escapeHtml(url))));
  text = text.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g, (mail) => hold(anchor(`mailto:${mail}`, escapeHtml(mail))));

  const html = emphasis(escapeHtml(text));
  return html.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => held[Number(i)] ?? '');
}

function emphasis(escaped: string): string {
  return escaped
    .replace(/\*\*(?=\S)([^*]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\*)/g, '$1<em>$2</em>');
}

function slug(text: string, used: Set<string>): string {
  const base = text.toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'section';
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

/** The whole document as HTML. Empty or missing text gives an empty string. */
export function renderMarkdownLite(source: string | null | undefined): string {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  const ids = new Set<string>();
  let para: string[] = [];
  let list: { tag: 'ul' | 'ol'; items: string[] } | null = null;
  let quote: string[] = [];

  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; } };
  const flushQuote = () => { if (quote.length) { out.push(`<blockquote><p>${inline(quote.join(' '))}</p></blockquote>`); quote = []; } };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); };

  for (const line of lines) {
    const t = line.trim();
    if (!t) { flushAll(); continue; }

    const h = /^(#{1,6})\s+(.+?)\s*#*$/.exec(t);
    if (h) {
      flushAll();
      const level = Math.min(h[1].length + 1, 4);
      out.push(`<h${level} id="${slug(h[2], ids)}">${inline(h[2])}</h${level}>`);
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flushAll(); out.push('<hr />'); continue; }

    const q = /^>\s?(.*)$/.exec(t);
    if (q) { flushPara(); flushList(); quote.push(q[1]); continue; }

    const ul = /^[-*+]\s+(.+)$/.exec(t);
    const ol = /^\d{1,3}[.)]\s+(.+)$/.exec(t);
    if (ul || ol) {
      flushPara(); flushQuote();
      const tag = ul ? 'ul' : 'ol';
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      list.items.push((ul ?? ol)![1]);
      continue;
    }

    // A line following a list item without a blank line continues that item.
    if (list && /^\s+/.test(line)) { list.items[list.items.length - 1] += ` ${t}`; continue; }
    flushList(); flushQuote();
    para.push(t);
  }
  flushAll();
  return out.join('\n');
}
