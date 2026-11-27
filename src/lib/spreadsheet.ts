// Reading the spreadsheets HR uploads (CSV and Excel .xlsx) and writing CSV.
//
// Browser-safe and dependency-free: the recruitment desk parses the file IN
// THE BROWSER and sends the rows to the server in small batches, so a large
// upload costs the server no parsing and no request comes near a size or time
// limit (owner, 27 November 2026: "do not cause anything which suddenly spikes
// the compute"). The server validates every row again; nothing here is trusted.
//
// An .xlsx file is a ZIP of XML parts. readXlsxRows() walks the ZIP's central
// directory, inflates only the parts it needs with the inflater it is given
// (the browser's DecompressionStream, or zlib in tests), and reads the first
// worksheet. Limits stop a "zip bomb" or a runaway sheet.
//
// Every row keeps the number it has in the spreadsheet, so a refused row is
// reported as the row HR can find, even when blank rows were skipped.

export const MAX_ROWS = 20_000;
export const MAX_COLUMNS = 60;
export const MAX_CELL = 8_000;
const MAX_PART_BYTES = 40 * 1024 * 1024;

export class SpreadsheetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpreadsheetError';
  }
}

/** One row of a sheet with the number it has in the spreadsheet (the heading row is usually 1). */
export interface SheetRow { n: number; cells: string[] }

const tooMany = () => new SpreadsheetError(`The file has more than ${MAX_ROWS.toLocaleString('en-IN')} rows. Split it into smaller files.`);

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes, a BOM, CRLF or LF. */
export function parseCsvRows(text: string): SheetRow[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: SheetRow[] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let n = 1;
  let filled = 0;
  const endRow = () => {
    row.push(field);
    field = '';
    if (row.some((c) => c.trim() !== '')) {
      filled += 1;
      if (filled > MAX_ROWS + 1) throw tooMany();
      rows.push({ n, cells: row });
    }
    row = [];
    n += 1;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') { quoted = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { endRow(); continue; }
    field += ch;
  }
  if (field !== '' || row.length) endRow();
  return trimRows(rows);
}

/** The cells of every non-empty row. */
export function parseCsv(text: string): string[][] {
  return parseCsvRows(text).map((r) => r.cells);
}

/** Drop wholly empty rows and trailing empty cells; cap each cell and the row width. */
function trimRows(rows: SheetRow[]): SheetRow[] {
  const out: SheetRow[] = [];
  for (const r of rows) {
    const cells = r.cells.map((c) => String(c ?? '').trim().slice(0, MAX_CELL));
    while (cells.length && cells[cells.length - 1] === '') cells.pop();
    if (cells.length) out.push({ n: r.n, cells: cells.slice(0, MAX_COLUMNS) });
  }
  return out;
}

/** One CSV line, quoting what needs it, and neutralising a cell a spreadsheet would read as a formula. */
export function csvLine(cells: Array<string | number | null | undefined>): string {
  return cells.map((v) => {
    let t = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) t = `'${t}`;
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  }).join(',');
}

export const toCsv = (rows: Array<Array<string | number | null | undefined>>) => rows.map(csvLine).join('\r\n') + '\r\n';

// ─── .xlsx ──────────────────────────────────────────────────────────────────

export type Inflate = (data: Uint8Array) => Promise<Uint8Array>;

interface ZipEntry { name: string; method: number; compressed: number; size: number; offset: number }

function u16(b: Uint8Array, o: number) { return b[o] | (b[o + 1] << 8); }
function u32(b: Uint8Array, o: number) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

function zipEntries(b: Uint8Array): ZipEntry[] {
  // The end-of-central-directory record is in the last 64 KB + 22 bytes.
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) {
    if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new SpreadsheetError('That file is not an Excel workbook (.xlsx). Save it as .xlsx or .csv and try again.');
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const out: ZipEntry[] = [];
  const dec = new TextDecoder();
  for (let k = 0; k < count && k < 5000; k++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) throw new SpreadsheetError('The workbook is damaged.');
    const method = u16(b, p + 10);
    const compressed = u32(b, p + 20);
    const size = u32(b, p + 24);
    const nameLen = u16(b, p + 28);
    const extraLen = u16(b, p + 30);
    const commentLen = u16(b, p + 32);
    const offset = u32(b, p + 42);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    out.push({ name, method, compressed, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function readPart(b: Uint8Array, e: ZipEntry, inflate: Inflate): Promise<string> {
  if (e.size > MAX_PART_BYTES) throw new SpreadsheetError('The workbook is too large. Split it into smaller files.');
  if (e.offset + 30 > b.length || u32(b, e.offset) !== 0x04034b50) throw new SpreadsheetError('The workbook is damaged.');
  const start = e.offset + 30 + u16(b, e.offset + 26) + u16(b, e.offset + 28);
  const raw = b.subarray(start, start + e.compressed);
  let data: Uint8Array;
  if (e.method === 0) data = raw;
  else if (e.method === 8) data = await inflate(raw);
  else throw new SpreadsheetError('The workbook uses a compression this page cannot read. Save it as .csv instead.');
  if (data.length > MAX_PART_BYTES) throw new SpreadsheetError('The workbook is too large. Split it into smaller files.');
  return new TextDecoder().decode(data);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function xmlText(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[e.toLowerCase()] ?? whole;
  });
}

/** "AB12" → 27 (zero-based column). */
function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** The text of every <t> inside a fragment (a shared string can be split into runs). */
function runs(fragment: string): string {
  let out = '';
  for (const m of fragment.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += xmlText(m[1]);
  return out;
}

/** The first worksheet of an .xlsx file, row by row with the sheet's own row numbers. Numbers come as Excel wrote them. */
export async function readXlsxRows(bytes: Uint8Array, inflate: Inflate): Promise<SheetRow[]> {
  const entries = zipEntries(bytes);
  const find = (name: string) => entries.find((e) => e.name === name);
  // The first sheet in workbook order.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = find('xl/workbook.xml');
  const rels = find('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const wbXml = await readPart(bytes, wb, inflate);
    const relXml = await readPart(bytes, rels, inflate);
    const firstRid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wbXml)?.[1];
    let target: string | null = null;
    if (firstRid) {
      for (const rel of relXml.matchAll(/<Relationship\b[^>]*>/g)) {
        if (rel[0].includes(`Id="${firstRid}"`)) { target = /\bTarget="([^"]+)"/.exec(rel[0])?.[1] ?? null; break; }
      }
    }
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const sheet = find(sheetPath);
  if (!sheet) throw new SpreadsheetError('The workbook has no worksheet this page can read.');
  const shared: string[] = [];
  const ss = find('xl/sharedStrings.xml');
  if (ss) {
    const xml = await readPart(bytes, ss, inflate);
    for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(runs(m[1]));
  }
  const xml = await readPart(bytes, sheet, inflate);
  const rows: SheetRow[] = [];
  let lastRow = 0;
  let filled = 0;
  // A row holding only formatting is self-closing: <row r="5"/>.
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowNo = Number(/\br="(\d+)"/.exec(rm[1])?.[1]) || lastRow + 1;
    lastRow = rowNo;
    const body = rm[2] ?? '';
    if (!body) continue;
    const row: string[] = [];
    let next = 0;
    for (const cm of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const inner = cm[2] ?? '';
      const ref = /\br="([A-Z]+\d+)"/i.exec(attrs)?.[1];
      const col = ref ? columnIndex(ref) : next;
      next = col + 1;
      if (col >= MAX_COLUMNS) continue;
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? 'n';
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let text = '';
      if (type === 's') text = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') text = runs(inner);
      else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
      else text = v != null ? xmlText(v) : '';
      while (row.length < col) row.push('');
      row[col] = text;
    }
    if (row.some((c) => c.trim() !== '')) {
      filled += 1;
      if (filled > MAX_ROWS + 1) throw tooMany();
      rows.push({ n: rowNo, cells: row });
    }
  }
  return trimRows(rows);
}

/** The cells of every non-empty row of the first worksheet. */
export async function readXlsx(bytes: Uint8Array, inflate: Inflate): Promise<string[][]> {
  return (await readXlsxRows(bytes, inflate)).map((r) => r.cells);
}

/** The browser's own inflater (Chrome, Edge, Safari 16.4+, Firefox 113+). */
export const browserInflate: Inflate = async (data) => {
  const DS = (globalThis as any).DecompressionStream;
  if (!DS) throw new SpreadsheetError('This browser cannot open .xlsx files. Save the sheet as .csv and upload that instead.');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DS('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

/** An Excel date serial (days since 30 December 1899) → YYYY-MM-DD. */
export function excelSerialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 20_000 || serial > 80_000) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}
