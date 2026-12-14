// Weekly ingredient sheet import (Goods-In).
//
// Reads an Excel workbook (.xlsx / .xlsm) or CSV file entirely in the browser,
// with no third-party library, and turns the rows into week material
// requirements (PlanningWeek.materials). Those requirements already feed the
// Goods-In daily balance and the Pre-prep suggested tasks.
//
// Column headers are never assumed: the planner picks which column is the
// material code, quantity, unit, date and description. guessMapping() only
// pre-selects likely columns from the header text.

import type { MaterialRecord, PlanningWeek } from './types';
import { parseGrid } from './utils';

export interface SheetData {
  name: string;
  rows: string[][];
}

export interface IngredientMapping {
  code: number;
  quantity: number;
  unit: number | null;
  date: number | null;
  description: number | null;
}

export interface IngredientLine {
  materialCode: string;
  description: string;
  quantity: number;
  unit: string;
  requiredDate: string | null;
  sourceRows: number[];
  /** Assembly number and finished SKU for Unleashed assembly lines, e.g. "ASM-… · 01-…". */
  reference?: string;
  /** Unleashed product group, e.g. "03 Raw Material Ingredients". */
  group?: string;
}

export interface IngredientBuild {
  lines: IngredientLine[];
  skipped: { row: number; reason: string }[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Zip / xlsx reading

const textDecoder = new TextDecoder('utf-8');

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw Error('This browser cannot open Excel files. Save the sheet as CSV and try again.');
  }
  const stream = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export interface ZipArchive {
  names: string[];
  read(name: string): Promise<Uint8Array | undefined>;
}

/** Indexes a zip archive; files are only decompressed when read. */
export function openZip(bytes: Uint8Array): ZipArchive {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw Error('Not an Excel (.xlsx) file. Older .xls files must be re-saved as .xlsx or CSV.');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const entries = new Map<string, { method: number; compSize: number; local: number }>();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw Error('Damaged Excel file');
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = textDecoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    entries.set(name, { method, compSize, local });
  }
  return {
    names: [...entries.keys()],
    async read(name) {
      const e = entries.get(name);
      if (!e) return undefined;
      const lNameLen = view.getUint16(e.local + 26, true);
      const lExtraLen = view.getUint16(e.local + 28, true);
      const start = e.local + 30 + lNameLen + lExtraLen;
      const raw = bytes.subarray(start, start + e.compSize);
      if (e.method === 0) return raw.slice();
      if (e.method === 8) return inflateRaw(raw);
      throw Error('Unsupported compression in Excel file');
    },
  };
}

/** Reads the files inside a zip archive (only the ones `want` accepts). */
export async function readZip(
  bytes: Uint8Array,
  want: (name: string) => boolean = () => true,
): Promise<Map<string, Uint8Array>> {
  const zip = openZip(bytes);
  const out = new Map<string, Uint8Array>();
  for (const name of zip.names) {
    if (!want(name)) continue;
    const data = await zip.read(name);
    if (data) out.set(name, data);
  }
  return out;
}

function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return m ? decodeXml(m[1]) : null;
}

/** Concatenated text of all <t> elements (handles rich-text runs). */
function textOf(xml: string): string {
  let s = '';
  for (const m of xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)) s += m[1];
  return decodeXml(s);
}

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Built-in and custom number formats that display as dates. */
function dateStyleIndexes(stylesXml: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!stylesXml) return out;
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<(?:\w+:)?numFmt\s[^>]*>/g)) {
    const id = Number(attr(m[0], 'numFmtId'));
    custom.set(id, attr(m[0], 'formatCode') ?? '');
  }
  const isDateFmt = (id: number) => {
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return true;
    const code = custom.get(id);
    if (!code) return false;
    const plain = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return /[dmy]/i.test(plain) && !/[#0]/.test(plain.replace(/[dmyhs]/gi, ''));
  };
  const xfs = stylesXml.match(/<(?:\w+:)?cellXfs[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/)?.[1] ?? '';
  let i = 0;
  for (const m of xfs.matchAll(/<(?:\w+:)?xf\s[^>]*?\/?>/g)) {
    if (isDateFmt(Number(attr(m[0], 'numFmtId') ?? 0))) out.add(i);
    i++;
  }
  return out;
}

export function excelSerialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  return new Date(Math.round((serial - 25569) * 86400000)).toISOString().slice(0, 10);
}

function parseSheetXml(xml: string, shared: string[], dateStyles: Set<number>): string[][] {
  const rows: string[][] = [];
  const sheetData = xml.match(/<(?:\w+:)?sheetData[^>]*>([\s\S]*?)<\/(?:\w+:)?sheetData>/)?.[1] ?? '';
  let nextRow = 0;
  for (const rm of sheetData.matchAll(/<(?:\w+:)?row(\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const rAttr = rm[1] ? attr(rm[1], 'r') : null;
    const rowIdx = rAttr ? Number(rAttr) - 1 : nextRow;
    nextRow = rowIdx + 1;
    const row: string[] = [];
    let nextCol = 0;
    for (const cm of (rm[2] ?? '').matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const head = cm[1] ?? '';
      const body = cm[2] ?? '';
      const ref = attr(head, 'r');
      const col = ref ? colIndex(ref) : nextCol;
      nextCol = col + 1;
      const type = attr(head, 't') ?? 'n';
      const style = Number(attr(head, 's') ?? 0);
      const v = body.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      let value = '';
      if (type === 's') value = v != null ? (shared[Number(v)] ?? '') : '';
      else if (type === 'inlineStr') value = textOf(body);
      else if (type === 'b') value = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : '';
      else if (type === 'str' || type === 'e') value = v != null ? decodeXml(v) : '';
      else if (v != null) {
        const num = Number(v);
        value = dateStyles.has(style) ? (excelSerialToIso(num) ?? v) : String(num);
      }
      row[col] = value.trim();
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
    rows[rowIdx] = row;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows;
}

/** Names of the worksheets in an .xlsx/.xlsm workbook, in tab order. */
export async function workbookSheetNames(bytes: Uint8Array): Promise<string[]> {
  const zip = openZip(bytes);
  const wb = await zip.read('xl/workbook.xml');
  if (!wb) throw Error('Not an Excel workbook');
  return [...textDecoder.decode(wb).matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)].map((m) => attr(m[0], 'name') ?? '');
}

/**
 * Reads worksheets of an .xlsx/.xlsm workbook as grids of text.
 * Pass `only` to read just some sheets (by name) — much faster on big workbooks.
 */
export async function readWorkbook(bytes: Uint8Array, only?: (sheetName: string) => boolean): Promise<SheetData[]> {
  const zip = openZip(bytes);
  const text = async (n: string) => {
    const b = await zip.read(n);
    return b ? textDecoder.decode(b) : undefined;
  };
  const workbook = await text('xl/workbook.xml');
  if (!workbook) throw Error('Not an Excel workbook');
  const shared: string[] = [];
  const sst = await text('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)) shared.push(textOf(m[1]).trim());
  const dateStyles = dateStyleIndexes(await text('xl/styles.xml'));
  const rels = new Map<string, string>();
  for (const m of ((await text('xl/_rels/workbook.xml.rels')) ?? '').matchAll(/<Relationship\s[^>]*>/g)) {
    const id = attr(m[0], 'Id');
    const target = attr(m[0], 'Target');
    if (id && target) rels.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`);
  }
  const sheets: SheetData[] = [];
  let n = 0;
  for (const m of workbook.matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)) {
    n++;
    const name = attr(m[0], 'name') ?? `Sheet ${n}`;
    if (only && !only(name)) continue;
    const rid = attr(m[0], 'r:id') ?? attr(m[0], 'id');
    const path = rid ? rels.get(rid) : undefined;
    const xml = path ? await text(path) : undefined;
    if (xml) sheets.push({ name, rows: parseSheetXml(xml, shared, dateStyles) });
  }
  if (!sheets.length) throw Error(only ? 'None of the expected sheets were found in this workbook' : 'No worksheets found in this file');
  return sheets;
}

/** Reads a dropped file (.xlsx, .xlsm or .csv) into sheets. */
export async function readSpreadsheetFile(file: File): Promise<SheetData[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt') || name.endsWith('.tsv')) {
    const rows = parseGrid((await file.text()).replace(/^﻿/, ''));
    return [{ name: file.name, rows }];
  }
  if (name.endsWith('.xls')) {
    throw Error('Older .xls files cannot be read. In Excel use File → Save As → Excel Workbook (.xlsx) or CSV.');
  }
  return readWorkbook(new Uint8Array(await file.arrayBuffer()));
}

// ---------------------------------------------------------------------------
// Mapping rows to ingredient requirements

/** First row in the top 30 that looks like a header (2+ text cells). */
export function guessHeaderRow(rows: string[][]): number {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const cells = (rows[i] ?? []).filter((c) => c && c.trim());
    const texty = cells.filter((c) => !/^-?[\d.,]+$/.test(c.trim()));
    if (cells.length >= 2 && texty.length >= 2) return i;
  }
  return 0;
}

export function guessMapping(headers: string[]): IngredientMapping {
  const h = headers.map((x) => (x || '').toLowerCase());
  const find = (re: RegExp, not: number[] = []) => {
    const i = h.findIndex((x, idx) => re.test(x) && !not.includes(idx));
    return i < 0 ? null : i;
  };
  const code = find(/\b(material|ingredient|item|product|component|raw)\b.*\bcode\b|\bcode\b|\bsku\b|\bpart\b/) ?? find(/ingredient|material|item/) ?? 0;
  const description = find(/desc|name|ingredient|material/, [code]);
  const quantity = find(/\b(qty|quantity|required|requirement|amount|total|weight|kg|need)/, [code]) ?? (headers.length > 1 ? 1 : 0);
  const unit = find(/\b(unit|uom|units)\b/, [code, quantity]);
  const date = find(/date|day|required by|needed by|due/, [code, quantity]);
  return { code, quantity, unit, date, description };
}

function parseNumber(s: string): number | null {
  const t = (s || '').trim().replace(/,/g, '').replace(/\s*(kg|g|l|ltr|litres?|units?|ea)\s*$/i, '');
  if (!t || !/^-?\d*\.?\d+(e-?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Accepts ISO dates, dd/mm/yyyy, dd-mm-yy and Excel serial numbers. */
export function parseSheetDate(s: string): string | null {
  const t = (s || '').trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) {
    const iso = t.slice(0, 10);
    return Number.isNaN(Date.parse(iso)) ? null : iso;
  }
  if (/^\d{4,5}(\.\d+)?$/.test(t)) return excelSerialToIso(Number(t));
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    const iso = `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const d = new Date(iso + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
  }
  return null;
}

export function buildIngredientLines(
  rows: string[][],
  headerRow: number,
  map: IngredientMapping,
  defaults: { unit: string; date: string | null },
  week?: Pick<PlanningWeek, 'mondayDate'>,
): IngredientBuild {
  const skipped: IngredientBuild['skipped'] = [];
  const groups = new Map<string, IngredientLine>();
  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const rowNo = i + 1;
    if (!r.some((c) => c && c.trim())) continue;
    const code = (r[map.code] ?? '').trim();
    const qtyText = (r[map.quantity] ?? '').trim();
    if (!code && !qtyText) continue;
    if (!code) {
      skipped.push({ row: rowNo, reason: 'No material code' });
      continue;
    }
    if (/^(total|grand total|sub ?total)$/i.test(code)) continue;
    const quantity = parseNumber(qtyText);
    if (quantity === null) {
      skipped.push({ row: rowNo, reason: qtyText ? `Quantity "${qtyText}" is not a number` : 'No quantity' });
      continue;
    }
    if (quantity <= 0) {
      if (quantity < 0) skipped.push({ row: rowNo, reason: 'Negative quantity' });
      continue;
    }
    const unit = ((map.unit !== null ? r[map.unit] : '') || defaults.unit || '').trim();
    if (!unit) {
      skipped.push({ row: rowNo, reason: 'No unit — pick a unit column or a default unit' });
      continue;
    }
    let requiredDate = defaults.date;
    if (map.date !== null && (r[map.date] ?? '').trim()) {
      const d = parseSheetDate(r[map.date]);
      if (!d) {
        skipped.push({ row: rowNo, reason: `Date "${r[map.date]}" not recognised` });
        continue;
      }
      requiredDate = d;
    }
    const description = map.description !== null ? (r[map.description] ?? '').trim() : '';
    const key = JSON.stringify([code.toLowerCase(), unit.toLowerCase(), requiredDate]);
    const g = groups.get(key);
    if (g) {
      g.quantity += quantity;
      g.sourceRows.push(rowNo);
      if (!g.description && description) g.description = description;
    } else {
      groups.set(key, { materialCode: code, description, quantity, unit, requiredDate, sourceRows: [rowNo] });
    }
  }
  const lines = [...groups.values()].map((l) => ({ ...l, quantity: Math.round(l.quantity * 1e6) / 1e6 }));
  const warnings: string[] = [];
  const merged = lines.filter((l) => l.sourceRows.length > 1).length;
  if (merged) warnings.push(`${merged} material(s) appeared on more than one row with the same unit and date and were added together.`);
  const units = new Map<string, Set<string>>();
  for (const l of lines) {
    const k = l.materialCode.toLowerCase();
    if (!units.has(k)) units.set(k, new Set());
    units.get(k)!.add(l.unit);
  }
  const mixed = [...units.entries()].filter(([, u]) => u.size > 1).map(([k]) => k);
  if (mixed.length) warnings.push(`Mixed units for: ${mixed.join(', ')}. These are kept as separate lines and not converted.`);
  if (week) {
    const end = new Date(week.mondayDate + 'T00:00:00Z');
    end.setUTCDate(end.getUTCDate() + 6);
    const sunday = end.toISOString().slice(0, 10);
    const outside = lines.filter((l) => l.requiredDate && (l.requiredDate < week.mondayDate || l.requiredDate > sunday)).length;
    if (outside) warnings.push(`${outside} line(s) have a date outside this planning week.`);
  }
  if (!lines.some((l) => l.requiredDate)) warnings.push('No dates set: lines will show as undated demand and will not create dated Pre-prep tasks.');
  return { lines, skipped, warnings };
}

export const SHEET_IMPORT_TYPE = 'Ingredient sheet';

/**
 * Applies an ingredient sheet to the week. In 'replace' mode any lines from a
 * previous ingredient sheet are removed first; hand-entered lines are kept.
 */
export function applyIngredientSheet(
  week: PlanningWeek,
  lines: IngredientLine[],
  opts: { importId: string; fileName: string; sheet: string; mode: 'replace' | 'add'; at?: string; by?: string },
): PlanningWeek {
  const at = opts.at ?? new Date().toISOString();
  const by = opts.by ?? 'Local planner';
  const kept = opts.mode === 'replace' ? week.materials.filter((m) => !m.importId) : week.materials;
  const removed = week.materials.length - kept.length;
  const added: MaterialRecord[] = lines.map((l, i) => ({
    id: `${opts.importId}:${i}`,
    weekId: week.id,
    revision: 1,
    modifiedAt: at,
    modifiedBy: by,
    materialCode: l.materialCode,
    quantity: l.quantity,
    unit: l.unit,
    requiredDate: l.requiredDate,
    description: l.description || null,
    importId: opts.importId,
    source: l.reference ? `${opts.fileName} · ${l.reference}` : opts.fileName,
  }));
  return {
    ...week,
    materials: [...kept, ...added],
    imports: [
      ...week.imports,
      {
        id: opts.importId,
        weekId: week.id,
        revision: 1,
        modifiedAt: at,
        modifiedBy: by,
        type: SHEET_IMPORT_TYPE,
        sourceFilename: opts.fileName,
        sheet: opts.sheet,
        rowCount: added.length,
        importedAt: at,
        status: opts.mode === 'replace' ? 'Replaced previous sheet' : 'Added to existing lines',
      },
    ],
    events: [
      ...week.events,
      {
        recordId: opts.importId,
        oldValue: removed ? `${removed} previous sheet lines` : null,
        newValue: `${added.length} ingredient lines from ${opts.fileName}`,
        timestamp: at,
        reason: `Ingredient sheet import (${opts.mode})`,
      },
    ],
  };
}

export function removeIngredientSheetLines(week: PlanningWeek): PlanningWeek {
  return { ...week, materials: week.materials.filter((m) => !m.importId) };
}

// ---------------------------------------------------------------------------
// Unleashed "Production Enquiry" export
//
// Layout (Unleashed Production Enquiry export): a title row, then headers
//   Assembly Number, Assembly Date, Assemble By, Product Code, Product Description,
//   Product Group, Warehouse, Quantity, Total Cost, Assembly Status
// then, per assembly, one positive row for the finished product and negative
// rows for each component it consumes, then a "Count=" totals row.
// Assemble By is the date the components are needed. The export has no unit
// column, so units are inferred (see unleashedUnit) and can be overridden.
// Total Cost is deliberately not imported.

export interface UnleashedColumns {
  assembly: number;
  assembleBy: number;
  assemblyDate: number | null;
  code: number;
  description: number | null;
  group: number;
  quantity: number;
  status: number | null;
}

export interface UnleashedGroup {
  code: string;
  name: string;
  rows: number;
}

export interface UnleashedProduction {
  headerRow: number;
  columns: UnleashedColumns;
  groups: UnleashedGroup[];
  assemblies: { assembly: string; sku: string; description: string; quantity: number; date: string | null }[];
  materials: { code: string; description: string; group: string }[];
}

const norm = (s: string | undefined) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Finds an Unleashed Production Enquiry header row, or returns null. */
export function detectUnleashedProduction(rows: string[][]): UnleashedProduction | null {
  for (let h = 0; h < Math.min(rows.length, 15); h++) {
    const hdr = (rows[h] ?? []).map(norm);
    const col = (name: string) => {
      const i = hdr.indexOf(name);
      return i < 0 ? null : i;
    };
    const assembly = col('assembly number');
    const assembleBy = col('assemble by');
    const code = col('product code');
    const group = col('product group');
    const quantity = col('quantity');
    if (assembly === null || assembleBy === null || code === null || group === null || quantity === null) continue;
    const columns: UnleashedColumns = {
      assembly,
      assembleBy,
      assemblyDate: col('assembly date'),
      code,
      description: col('product description'),
      group,
      quantity,
      status: col('assembly status'),
    };
    const groups = new Map<string, UnleashedGroup>();
    const assemblies: UnleashedProduction['assemblies'] = [];
    const materials = new Map<string, { code: string; description: string; group: string }>();
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i] ?? [];
      const asm = (r[assembly] ?? '').trim();
      const pc = (r[code] ?? '').trim();
      if (!asm || !pc) continue;
      const q = parseNumber(r[quantity] ?? '');
      const g = (r[group] ?? '').trim();
      const desc = columns.description !== null ? (r[columns.description] ?? '').trim() : '';
      if (q !== null && q > 0) {
        assemblies.push({ assembly: asm, sku: pc, description: desc, quantity: q, date: unleashedDate(r, columns) });
        continue;
      }
      const gc = groupCode(g);
      const entry = groups.get(gc) ?? { code: gc, name: g, rows: 0 };
      entry.rows++;
      groups.set(gc, entry);
      if (!materials.has(pc)) materials.set(pc, { code: pc, description: desc, group: g });
    }
    return {
      headerRow: h,
      columns,
      groups: [...groups.values()].sort((a, b) => a.code.localeCompare(b.code)),
      assemblies,
      materials: [...materials.values()].sort((a, b) => a.code.localeCompare(b.code)),
    };
  }
  return null;
}

/** "03 Raw Material Ingredients" -> "03"; "033 Offcuts" -> "033". */
export function groupCode(group: string): string {
  return group.trim().match(/^(\d+)/)?.[1] ?? (group.trim() || 'Ungrouped');
}

function unleashedDate(r: string[], c: UnleashedColumns): string | null {
  return parseSheetDate(r[c.assembleBy] ?? '') ?? (c.assemblyDate !== null ? parseSheetDate(r[c.assemblyDate] ?? '') : null);
}

/**
 * Unit rule agreed for the Unleashed export (no unit column):
 * confirmed code list first; description mentions grams -> g; packaging (group 04) -> each; otherwise kg.
 */
/**
 * Confirmed units for materials whose description does not say so.
 * Add a code here when the planner confirms its Unleashed unit.
 */
export const KNOWN_UNLEASHED_UNITS: Record<string, string> = {
  '03-HIM-SALT': 'g', // confirmed 14/12/2026 (no base unit set in Unleashed)
};

export function unleashedUnit(description: string, group: string, code?: string): string {
  if (code && KNOWN_UNLEASHED_UNITS[code]) return KNOWN_UNLEASHED_UNITS[code];
  if (/\bgrams?\b/i.test(description)) return 'g';
  if (groupCode(group).startsWith('04')) return 'each';
  return 'kg';
}

export function buildUnleashedLines(
  rows: string[][],
  info: UnleashedProduction,
  opts: { groups: string[]; units?: Record<string, string> },
  week?: Pick<PlanningWeek, 'mondayDate'>,
): IngredientBuild {
  const c = info.columns;
  const skuByAsm = new Map(info.assemblies.map((a) => [a.assembly, a.sku]));
  const include = new Set(opts.groups);
  const lines: IngredientLine[] = [];
  const skipped: IngredientBuild['skipped'] = [];
  const orphan = new Set<string>();
  for (let i = info.headerRow + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const rowNo = i + 1;
    const asm = (r[c.assembly] ?? '').trim();
    const code = (r[c.code] ?? '').trim();
    if (!asm || !code) continue; // blank and "Count=" totals rows
    const q = parseNumber(r[c.quantity] ?? '');
    if (q === null) {
      skipped.push({ row: rowNo, reason: `Quantity "${r[c.quantity] ?? ''}" is not a number` });
      continue;
    }
    if (q >= 0) continue; // finished product rows (positive) and zero lines
    const group = (r[c.group] ?? '').trim();
    if (!include.has(groupCode(group))) continue;
    const date = unleashedDate(r, c);
    if (!date) {
      skipped.push({ row: rowNo, reason: `No valid Assemble By date ("${r[c.assembleBy] ?? ''}")` });
      continue;
    }
    const description = c.description !== null ? (r[c.description] ?? '').trim() : '';
    const sku = skuByAsm.get(asm);
    if (!sku) orphan.add(asm);
    lines.push({
      materialCode: code,
      description,
      quantity: Math.round(-q * 1e6) / 1e6,
      unit: opts.units?.[code] || unleashedUnit(description, group, code),
      requiredDate: date,
      sourceRows: [rowNo],
      reference: sku ? `${asm} · ${sku}` : asm,
      group,
    });
  }
  const warnings: string[] = [];
  if (orphan.size) warnings.push(`No finished product row found for ${[...orphan].join(', ')}.`);
  if (week) {
    const end = new Date(week.mondayDate + 'T00:00:00Z');
    end.setUTCDate(end.getUTCDate() + 6);
    const sunday = end.toISOString().slice(0, 10);
    const outside = lines.filter((l) => l.requiredDate! < week.mondayDate || l.requiredDate! > sunday).length;
    if (outside) warnings.push(`${outside} line(s) have an Assemble By date outside this planning week.`);
  }
  return { lines, skipped, warnings };
}
