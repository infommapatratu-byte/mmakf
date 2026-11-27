// src/lib/spreadsheet.ts — the CSV and .xlsx reader the recruitment desk runs
// in the browser. Tested here with Node's zlib as the inflater, on workbooks
// built byte by byte so the test depends on no spreadsheet library.

import { describe, it, expect } from 'vitest';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { parseCsvRows, parseCsv, csvLine, toCsv, readXlsxRows, excelSerialToIso, SpreadsheetError, MAX_ROWS } from '../src/lib/spreadsheet';

const inflate = async (d: Uint8Array) => new Uint8Array(inflateRawSync(d));

/** A ZIP of the given parts, deflated (or stored), with no CRCs — the reader does not check them. */
function zip(files: Record<string, string>, store = false): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8');
    const data = store ? raw : deflateRawSync(raw);
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(store ? 0 : 8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const WORKBOOK = '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Vacancies" sheetId="1" r:id="rId7"/></sheets></workbook>';
const RELS = '<Relationships><Relationship Id="rId3" Target="styles.xml"/><Relationship Target="worksheets/data.xml" Type="worksheet" Id="rId7"/></Relationships>';

describe('CSV', () => {
  it('keeps each row’s number in the sheet, across blank rows and line breaks inside quotes', () => {
    const rows = parseCsvRows('﻿Job title,Openings\r\nInstructor,5\r\n\r\n"Coach, senior","line one\nline two"\n,,\nReferee,"say ""hi"""');
    expect(rows).toEqual([
      { n: 1, cells: ['Job title', 'Openings'] },
      { n: 2, cells: ['Instructor', '5'] },
      { n: 4, cells: ['Coach, senior', 'line one\nline two'] },
      { n: 6, cells: ['Referee', 'say "hi"'] },
    ]);
    expect(parseCsv('a,b\n')).toEqual([['a', 'b']]);
  });

  it('writes CSV a spreadsheet will not execute', () => {
    expect(csvLine(['=HYPERLINK("x")', '-5', '+91 98', '@me', 'a,b', 'plain'])).toBe(`"'=HYPERLINK(""x"")",-5,'+91 98,'@me,"a,b",plain`);
    expect(toCsv([['a'], ['b']])).toBe('a\r\nb\r\n');
  });

  it('refuses a file with more rows than one upload takes', () => {
    const big = 'h\n' + 'x\n'.repeat(MAX_ROWS + 1);
    expect(() => parseCsvRows(big)).toThrow(SpreadsheetError);
  });
});

describe('.xlsx', () => {
  it('reads the first sheet through the workbook’s relationships, with shared and inline strings and the sheet’s row numbers', async () => {
    const sheet = '<worksheet><sheetData>'
      + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Closes</t></is></c></row>'
      + '<row r="2" spans="1:3"/>'
      + '<row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3"><v>25</v></c><c r="C3"><v>46418</v></c></row>'
      + '<row r="5"><c r="A5" t="str"><f>A3</f><v>Coach &amp; mentor</v></c><c r="C5" t="b"><v>1</v></c></row>'
      + '</sheetData></worksheet>';
    const shared = '<sst><si><t>Job title</t></si><si><r><t>Number of </t></r><r><t xml:space="preserve">openings</t></r></si><si><t>Karate Instructor</t></si></sst>';
    const bytes = zip({
      '[Content_Types].xml': '<Types/>',
      'xl/workbook.xml': WORKBOOK,
      'xl/_rels/workbook.xml.rels': RELS,
      'xl/sharedStrings.xml': shared,
      'xl/worksheets/data.xml': sheet,
    });
    const rows = await readXlsxRows(bytes, inflate);
    expect(rows).toEqual([
      { n: 1, cells: ['Job title', 'Number of openings', 'Closes'] },
      { n: 3, cells: ['Karate Instructor', '25', '46418'] },
      { n: 5, cells: ['Coach & mentor', '', 'TRUE'] },
    ]);
    expect(excelSerialToIso(Number(rows[1].cells[2]))).toBe('2027-01-31');
  });

  it('reads a stored (uncompressed) workbook with no relationships part', async () => {
    const bytes = zip({ 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="inlineStr"><is><t>a</t></is></c><c t="inlineStr"><is><t>b</t></is></c></row></sheetData></worksheet>' }, true);
    expect(await readXlsxRows(bytes, inflate)).toEqual([{ n: 1, cells: ['a', 'b'] }]);
  });

  it('says plainly when a file is not a workbook', async () => {
    await expect(readXlsxRows(new TextEncoder().encode('Job title,Openings\nA,1\n'), inflate)).rejects.toThrow(/not an Excel workbook/);
    await expect(readXlsxRows(zip({ 'xl/workbook.xml': WORKBOOK }), inflate)).rejects.toThrow(/no worksheet/);
  });
});
