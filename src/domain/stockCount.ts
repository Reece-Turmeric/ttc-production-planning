// On-site stock count import (Goods-In).
//
// Reads a stock count sheet (.xlsx/.xlsm/.csv) and saves it as a dated
// SnapshotRecord, which gives the Goods-In daily balance its opening stock.
//
// Expected layout (TTC stock count, 14/12/2026): one header row
//   Count Date | Product Code | Batch Code | Expiery Date | Quantity
// Header names are matched loosely (e.g. "Expiry Date", "Best Before",
// "Material Code", "Batch") and Unit/Description columns are used if present.
// The sheet has no unit column, so units are resolved per material by the
// caller (see resolveStockUnit) to match the week's requirements.

import type { PlanningWeek, SnapshotLine, SnapshotRecord } from './types';
import { parseSheetDate, KNOWN_UNLEASHED_UNITS } from './ingredientSheet';

export interface StockColumns {
  countDate: number | null;
  code: number;
  batch: number | null;
  expiry: number | null;
  quantity: number;
  unit: number | null;
  description: number | null;
}

export interface StockLayout {
  headerRow: number;
  columns: StockColumns;
}

export interface StockBuild {
  countedAt: string | null;
  countDates: string[];
  lines: SnapshotLine[];
  materials: { code: string; description: string; quantity: number; unit: string }[];
  merged: number;
  expired: SnapshotLine[];
  skipped: { row: number; reason: string }[];
  warnings: string[];
}

export const STOCK_IMPORT_SOURCE = 'Stock count import';

const norm = (s: string | undefined) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');

export function detectStockCount(rows: string[][]): StockLayout | null {
  for (let h = 0; h < Math.min(rows.length, 15); h++) {
    const hdr = (rows[h] ?? []).map(norm);
    const find = (re: RegExp) => {
      const i = hdr.findIndex((x) => re.test(x));
      return i < 0 ? null : i;
    };
    const code = find(/^(product|material|item|stock|ttc) ?code$|^sku$/);
    const quantity = find(/^(quantity|qty|qty on hand|quantity on hand|on hand|stock on hand|counted|count quantity)$/);
    if (code === null || quantity === null) continue;
    return {
      headerRow: h,
      columns: {
        countDate: find(/^(count date|counted at|date counted|stock date|date)$/),
        code,
        batch: find(/^(batch|batch code|batch number|batch no|lot|lot number)$/),
        expiry: find(/^(expiry|expiery|expiry date|expiery date|expire date|best before|bbd|best before date|use by)$/),
        quantity,
        unit: find(/^(unit|units|uom|unit of measure)$/),
        description: find(/^(description|product description|material description|name)$/),
      },
    };
  }
  return null;
}

function parseQty(s: string): number | null {
  const t = (s || '').trim().replace(/,/g, '');
  if (!t || !/^-?\d*\.?\d+(e-?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Packaging codes (04, 05, 06 prefixes) are counted in each; otherwise kg. */
export function stockFallbackUnit(code: string): string {
  return /^0[456]-/.test(code) ? 'each' : 'kg';
}

export type UnitSource = 'Saved choice' | 'Material settings' | "This week's requirements" | 'Confirmed list' | 'Unit column' | 'Default rule';

/** Unit for a stock material, matched to how the rest of the app holds it. */
export function resolveStockUnit(
  code: string,
  ctx: {
    saved?: Record<string, string>;
    settings?: { code: string; unit: string }[];
    week?: Pick<PlanningWeek, 'materials'>;
    sheetUnit?: string;
  },
): { unit: string; source: UnitSource } {
  if (ctx.saved?.[code]) return { unit: ctx.saved[code], source: 'Saved choice' };
  const s = ctx.settings?.find((m) => m.code === code);
  if (s?.unit) return { unit: s.unit, source: 'Material settings' };
  const w = ctx.week?.materials.find((m) => m.materialCode === code && m.unit);
  if (w) return { unit: w.unit, source: "This week's requirements" };
  if (KNOWN_UNLEASHED_UNITS[code]) return { unit: KNOWN_UNLEASHED_UNITS[code], source: 'Confirmed list' };
  if (ctx.sheetUnit) return { unit: ctx.sheetUnit, source: 'Unit column' };
  return { unit: stockFallbackUnit(code), source: 'Default rule' };
}

export function buildStockCount(
  rows: string[][],
  layout: StockLayout,
  unitFor: (code: string, sheetUnit: string) => string,
  opts: { countedAt?: string | null } = {},
): StockBuild {
  const c = layout.columns;
  const skipped: StockBuild['skipped'] = [];
  const dates = new Set<string>();
  const merged = new Map<string, SnapshotLine & { rows: number }>();
  const descriptions = new Map<string, string>();
  let mergedCount = 0;
  for (let i = layout.headerRow + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const rowNo = i + 1;
    if (!r.some((x) => x && x.trim())) continue;
    const code = (r[c.code] ?? '').trim();
    const qText = (r[c.quantity] ?? '').trim();
    if (!code) {
      if (qText) skipped.push({ row: rowNo, reason: 'No product code' });
      continue;
    }
    if (/^(total|grand total|count=)/i.test(code)) continue;
    const q = parseQty(qText);
    if (q === null) {
      skipped.push({ row: rowNo, reason: qText ? `Quantity "${qText}" is not a number` : 'No quantity' });
      continue;
    }
    if (q < 0) {
      skipped.push({ row: rowNo, reason: 'Negative quantity' });
      continue;
    }
    if (c.countDate !== null && (r[c.countDate] ?? '').trim()) {
      const d = parseSheetDate(r[c.countDate]);
      if (d) dates.add(d);
    }
    let bestBefore = '';
    if (c.expiry !== null && (r[c.expiry] ?? '').trim()) {
      const d = parseSheetDate(r[c.expiry]);
      if (!d) {
        skipped.push({ row: rowNo, reason: `Expiry "${r[c.expiry]}" not recognised` });
        continue;
      }
      bestBefore = d;
    }
    const batch = c.batch !== null ? (r[c.batch] ?? '').trim() : '';
    const unit = unitFor(code, c.unit !== null ? (r[c.unit] ?? '').trim() : '');
    if (c.description !== null && (r[c.description] ?? '').trim() && !descriptions.has(code))
      descriptions.set(code, r[c.description].trim());
    const key = JSON.stringify([code, batch, bestBefore, unit]);
    const prev = merged.get(key);
    if (prev) {
      prev.quantity += q;
      prev.rows++;
      mergedCount++;
    } else {
      merged.set(key, { id: `${code}|${batch}|${bestBefore}`, materialCode: code, batch, bestBefore, quantity: q, unit, eligibility: 'Eligible', rows: 1 });
    }
  }
  const countDates = [...dates].sort();
  const countedAt = opts.countedAt || countDates[countDates.length - 1] || null;
  const lines: SnapshotLine[] = [...merged.values()].map(({ rows: _r, ...l }) => ({
    ...l,
    quantity: Math.round(l.quantity * 1e6) / 1e6,
    eligibility: countedAt && l.bestBefore && l.bestBefore < countedAt ? 'Not eligible' : 'Eligible',
  }));
  const expired = lines.filter((l) => l.eligibility === 'Not eligible');
  const totals = new Map<string, { code: string; description: string; quantity: number; unit: string }>();
  for (const l of lines) {
    const k = l.materialCode + '|' + l.unit;
    const t = totals.get(k) ?? { code: l.materialCode, description: descriptions.get(l.materialCode) ?? '', quantity: 0, unit: l.unit };
    t.quantity += l.quantity;
    totals.set(k, t);
  }
  const warnings: string[] = [];
  if (countDates.length > 1) warnings.push(`The sheet has ${countDates.length} different count dates (${countDates.join(', ')}). The latest is used.`);
  if (!countedAt) warnings.push('No count date in the sheet. Enter the date the stock was counted.');
  if (mergedCount) warnings.push(`${mergedCount} repeated batch line(s) (same material, batch and expiry) were added together.`);
  if (expired.length) warnings.push(`${expired.length} batch(es) were already past expiry on the count date and are kept as not eligible.`);
  return {
    countedAt,
    countDates,
    lines,
    materials: [...totals.values()].sort((a, b) => a.code.localeCompare(b.code)),
    merged: mergedCount,
    expired,
    skipped,
    warnings,
  };
}

/**
 * Saves the count as a confirmed or unconfirmed snapshot. An earlier stock
 * count import with the same count date is replaced; hand-entered counts stay.
 */
export function applyStockCount(
  week: PlanningWeek,
  build: Pick<StockBuild, 'lines'> & { countedAt: string },
  opts: { importId: string; fileName: string; sheet: string; complete: boolean; at?: string; by?: string },
): PlanningWeek {
  const at = opts.at ?? new Date().toISOString();
  const by = opts.by ?? 'Local planner';
  const replaced = week.snapshots.filter((s) => s.importType === STOCK_IMPORT_SOURCE && s.countedAt === build.countedAt);
  const snapshot: SnapshotRecord = {
    id: opts.importId,
    weekId: week.id,
    revision: 1,
    modifiedAt: at,
    modifiedBy: by,
    countedAt: build.countedAt,
    source: opts.fileName,
    importType: STOCK_IMPORT_SOURCE,
    completenessStatus: opts.complete ? 'Confirmed' : 'Unconfirmed',
    lines: build.lines,
    importedAt: at,
  };
  return {
    ...week,
    snapshots: [...week.snapshots.filter((s) => !replaced.includes(s)), snapshot],
    imports: [
      ...week.imports,
      {
        id: opts.importId,
        weekId: week.id,
        revision: 1,
        modifiedAt: at,
        modifiedBy: by,
        type: STOCK_IMPORT_SOURCE,
        sourceFilename: opts.fileName,
        sheet: opts.sheet,
        rowCount: build.lines.length,
        importedAt: at,
        status: replaced.length ? 'Replaced earlier import for the same count date' : 'New count',
      },
    ],
    events: [
      ...week.events,
      {
        recordId: opts.importId,
        oldValue: replaced.length ? `${replaced.length} earlier stock import(s) for ${build.countedAt}` : null,
        newValue: `${build.lines.length} stock lines counted ${build.countedAt} from ${opts.fileName}`,
        timestamp: at,
        reason: 'Stock count import',
      },
    ],
  };
}
