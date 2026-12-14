// Turmeric Planning workbook import (Goods-In).
//
// Pulls master data and this week's figures out of the team's planning
// workbook so they do not have to be typed in:
//   ProductsListUL  Unleashed product list -> material units and descriptions
//   Materials       material list -> min stock, MOQ, lead time (and a fallback unit)
//   BOM             quantity per bottle per SKU -> Bottling recipes
//   RMSL            weekly stock log -> latest count on or before Monday
//   WPV             weekly production volumes -> Production Requirements
// Unit cost, total cost and the Cost sheet are never read.
// Columns are found by header name so moved columns still work.

import type { ManufacturingRecord, PlanningDatabase, PlanningWeek, SnapshotLine } from './types';
import type { Material, MaterialConfig, Recipe } from './materials';
import { emptyMaterials } from './materials';
import { KNOWN_UNLEASHED_UNITS, parseSheetDate, readWorkbook, type SheetData } from './ingredientSheet';
import { applyStockCount, buildStockCount, type StockLayout } from './stockCount';
import { record } from './planner';

export const WORKBOOK_SHEETS = ['ProductsListUL', 'Materials', 'BOM', 'RMSL', 'WPV'] as const;
export const WORKBOOK_IMPORT_TYPE = 'Planning workbook';

export interface WorkbookMaterial extends Material {
  unitSource: string;
  minStock: number | null;
  moq: number | null;
  leadTimeDays: number | null;
}

export interface WorkbookExtract {
  found: string[];
  missing: string[];
  materials: WorkbookMaterial[];
  recipes: Recipe[];
  recipeWarnings: string[];
  obsoleteSkus: number;
  stock: { countedAt: string; lines: SnapshotLine[]; merged: number; expired: number } | null;
  stockNote: string;
  plan: { sku: string; quantity: number }[] | null;
  planNote: string;
}

const norm = (s: string | undefined) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');

function num(s: string | undefined): number | null {
  const t = (s || '').trim().replace(/,/g, '');
  if (!t || !/^-?\d*\.?\d+(e-?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Header row index and column lookup for a sheet whose headers include `required`. */
function headed(rows: string[][], required: string[], scan = 10) {
  for (let h = 0; h < Math.min(rows.length, scan); h++) {
    const hdr = (rows[h] ?? []).map(norm);
    if (required.every((r) => hdr.includes(r))) {
      const col = (...names: string[]) => {
        for (const n of names) {
          const i = hdr.indexOf(n);
          if (i >= 0) return i;
        }
        return -1;
      };
      return { h, col };
    }
  }
  return null;
}

/** Unleashed / workbook unit names -> the short units used in the app. */
export function normaliseUnit(u: string | undefined): string | null {
  const t = norm(u);
  if (!t || t === '?') return null;
  if (/^(kilograms?|kgs?|kilo)$/.test(t)) return 'kg';
  if (/^(grams?|g|gms?)$/.test(t)) return 'g';
  if (/^(litres?|liters?|l|ltrs?)$/.test(t)) return 'L';
  if (/^(millilitres?|milliliters?|ml)$/.test(t)) return 'mL';
  if (/^(each|ea|units?|pcs?|pieces?)$/.test(t)) return 'each';
  return (u || '').trim();
}

const FACTOR: Record<string, [string, number]> = { kg: ['mass', 1000], g: ['mass', 1], L: ['vol', 1000], mL: ['vol', 1] };
/** Converts between kg/g and L/mL; null if the units are not comparable. */
export function convertQuantity(q: number, from: string, to: string): number | null {
  if (from === to) return q;
  const a = FACTOR[from];
  const b = FACTOR[to];
  if (!a || !b || a[0] !== b[0]) return null;
  return (q * a[1]) / b[1];
}

export function extractPlanningWorkbook(sheets: SheetData[], mondayDate: string): WorkbookExtract {
  const byName = new Map(sheets.map((s) => [s.name, s.rows]));
  const found = WORKBOOK_SHEETS.filter((n) => byName.has(n));
  const missing = WORKBOOK_SHEETS.filter((n) => !byName.has(n));

  // --- Unleashed product list: code -> base unit, description, group
  const products = new Map<string, { description: string; group: string; unit: string | null }>();
  const pl = byName.get('ProductsListUL');
  const plh = pl && headed(pl, ['product code']);
  if (pl && plh) {
    const [cCode, cDesc, cGroup, cUnit] = [plh.col('product code'), plh.col('product description'), plh.col('product group'), plh.col('base unit')];
    for (const r of pl.slice(plh.h + 1)) {
      const code = (r[cCode] ?? '').trim();
      if (code) products.set(code, { description: (r[cDesc] ?? '').trim(), group: (r[cGroup] ?? '').trim(), unit: normaliseUnit(r[cUnit]) });
    }
  }

  // --- Materials sheet: unit fallback, min stock, MOQ, lead time
  const matSheet = new Map<string, { description: string; unit: string | null; minStock: number | null; moq: number | null; lead: number | null }>();
  const ms = byName.get('Materials');
  const msh = ms && headed(ms, ['code', 'unit']);
  if (ms && msh) {
    const c = { code: msh.col('code'), desc: msh.col('description'), unit: msh.col('unit'), min: msh.col('min stock'), moq: msh.col('moq'), lead: msh.col('lead time (days)', 'lead time') };
    for (const r of ms.slice(msh.h + 1)) {
      const code = (r[c.code] ?? '').trim();
      if (!code) continue;
      const desc = (r[c.desc] ?? '').trim();
      matSheet.set(code, {
        description: /^not in product list$/i.test(desc) ? '' : desc,
        unit: normaliseUnit(r[c.unit]),
        minStock: c.min >= 0 ? num(r[c.min]) : null,
        moq: c.moq >= 0 ? num(r[c.moq]) : null,
        lead: c.lead >= 0 ? num(r[c.lead]) : null,
      });
    }
  }

  // --- BOM rows (recipes), skipping SKUs flagged obsolete in Unleashed
  type BomLine = { sku: string; code: string; description: string; unit: string | null; qty: number };
  const bomLines: BomLine[] = [];
  const obsolete = new Set<string>();
  const bom = byName.get('BOM');
  const bh = bom && headed(bom, ['sku', 'material code']);
  if (bom && bh) {
    const c = { sku: bh.col('sku'), code: bh.col('material code'), desc: bh.col('material description'), unit: bh.col('unit'), per: bh.col('qty per bottle'), uplift: bh.col('uplift'), plan: bh.col('plan qty'), obs: bh.col('sku obsolete in unleashed') };
    for (const r of bom.slice(bh.h + 1)) {
      const sku = (r[c.sku] ?? '').trim();
      const code = (r[c.code] ?? '').trim();
      if (!sku || !code) continue;
      if (c.obs >= 0 && /^y/i.test((r[c.obs] ?? '').trim())) {
        obsolete.add(sku);
        continue;
      }
      const plan = c.plan >= 0 ? num(r[c.plan]) : null;
      const per = c.per >= 0 ? num(r[c.per]) : null;
      const uplift = c.uplift >= 0 ? (num(r[c.uplift]) ?? 1) : 1;
      const qty = plan ?? (per !== null ? per * uplift : null);
      if (qty === null || qty <= 0) continue;
      bomLines.push({ sku, code, description: c.desc >= 0 ? (r[c.desc] ?? '').trim() : '', unit: c.unit >= 0 ? normaliseUnit(r[c.unit]) : null, qty });
    }
  }

  // --- RMSL: rows for the latest count date on or before Monday
  let stock: WorkbookExtract['stock'] = null;
  let stockNote = '';
  let rmslRows: string[][] | null = null;
  const rmsl = byName.get('RMSL');
  const rh = rmsl && headed(rmsl, ['date', 'ttc code']);
  if (rmsl && rh) {
    const cDate = rh.col('date');
    const dates = new Set<string>();
    for (const r of rmsl.slice(rh.h + 1)) {
      const d = parseSheetDate(r[cDate] ?? '');
      if (d && d <= mondayDate && (r[rh.col('ttc code')] ?? '').trim()) dates.add(d);
    }
    const latest = [...dates].sort().pop();
    if (latest) {
      rmslRows = [rmsl[rh.h], ...rmsl.slice(rh.h + 1).filter((r) => parseSheetDate(r[cDate] ?? '') === latest)];
      stockNote = `RMSL count dated ${latest}`;
    } else stockNote = 'RMSL has no stock count on or before this Monday';
  } else if (rmsl) stockNote = 'RMSL header row not recognised';

  // --- Materials to keep: everything in a current BOM, the stock count or the Materials sheet
  const codes = new Set<string>([...bomLines.map((l) => l.code), ...matSheet.keys()]);
  if (rmslRows) {
    const c = headed(rmslRows, ['ttc code'])!.col('ttc code');
    for (const r of rmslRows.slice(1)) if ((r[c] ?? '').trim()) codes.add(r[c].trim());
  }
  const materials: WorkbookMaterial[] = [];
  for (const code of [...codes].sort()) {
    if (/^01-/.test(code)) continue; // finished products are SKUs, not materials
    const p = products.get(code);
    const m = matSheet.get(code);
    const b = bomLines.find((l) => l.code === code);
    let unit: string | null = null;
    let unitSource = '';
    if (p?.unit) [unit, unitSource] = [p.unit, 'Unleashed product list'];
    else if (KNOWN_UNLEASHED_UNITS[code]) [unit, unitSource] = [KNOWN_UNLEASHED_UNITS[code], 'Confirmed list'];
    else if (m?.unit) [unit, unitSource] = [m.unit, 'Materials sheet'];
    else if (b?.unit) [unit, unitSource] = [b.unit, 'BOM'];
    if (!unit) continue;
    const group = p?.group ?? '';
    materials.push({
      code,
      description: p?.description || m?.description || b?.description || '',
      unit,
      unitSource,
      category: /^0[456]/.test(group) || /^0[456]-/.test(code) ? 'Packaging' : 'Ingredient',
      route: [],
      minStock: m?.minStock ?? null,
      moq: m?.moq ?? null,
      leadTimeDays: m?.lead ?? null,
    });
  }
  const unitOf = new Map(materials.map((m) => [m.code, m.unit]));

  // --- Recipes: one Bottling recipe per SKU, quantities per bottle in the material's unit
  const recipeWarnings: string[] = [];
  const bySku = new Map<string, Map<string, number>>();
  for (const l of bomLines) {
    const unit = unitOf.get(l.code);
    if (!unit) {
      recipeWarnings.push(`${l.sku}: ${l.code} has no unit, line left out`);
      continue;
    }
    const q = l.unit ? convertQuantity(l.qty, l.unit, unit) : l.qty;
    if (q === null) {
      recipeWarnings.push(`${l.sku}: ${l.code} is in ${l.unit} in the BOM but ${unit} in Unleashed, line left out`);
      continue;
    }
    const lines = bySku.get(l.sku) ?? new Map<string, number>();
    lines.set(l.code, (lines.get(l.code) ?? 0) + q);
    bySku.set(l.sku, lines);
  }
  const recipes: Recipe[] = [...bySku.entries()]
    .filter(([, lines]) => lines.size > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([sku, lines]) => ({ sku, stage: 'Bottling', basis: 1, lines: [...lines.entries()].map(([code, quantity]) => ({ code, quantity: Math.round(quantity * 1e9) / 1e9 })) }));

  // --- Stock lines
  if (rmslRows) {
    const hdr = rmslRows[0].map(norm);
    const idx = (re: RegExp) => {
      const i = hdr.findIndex((x) => re.test(x));
      return i < 0 ? null : i;
    };
    const layout: StockLayout = {
      headerRow: 0,
      columns: { countDate: idx(/^date$/), code: idx(/^ttc code$/)!, batch: idx(/^batch/), expiry: idx(/^best before/), quantity: idx(/^stock level$/) ?? -1, unit: null, description: null },
    };
    if (layout.columns.quantity < 0) stockNote = 'RMSL has no Stock Level column';
    else {
      const built = buildStockCount(rmslRows, layout, (code) => unitOf.get(code) ?? (/^0[456]-/.test(code) ? 'each' : 'kg'));
      if (built.countedAt) stock = { countedAt: built.countedAt, lines: built.lines, merged: built.merged, expired: built.expired.length };
    }
  }

  // --- WPV column for this Monday
  let plan: WorkbookExtract['plan'] = null;
  let planNote = '';
  const wpv = byName.get('WPV');
  const wh = wpv && headed(wpv, ['code'], 12);
  if (wpv && wh) {
    let col = -1;
    for (const r of [wpv[wh.h], ...wpv.slice(0, wh.h)]) {
      const i = r.findIndex((c) => parseSheetDate(c) === mondayDate);
      if (i >= 0) {
        col = i;
        break;
      }
    }
    if (col < 0) planNote = `WPV has no column for week commencing ${mondayDate}`;
    else {
      const cCode = wh.col('code');
      plan = [];
      for (const r of wpv.slice(wh.h + 1)) {
        const sku = (r[cCode] ?? '').trim();
        const q = num(r[col]);
        if (!sku || /^total/i.test(sku) || q === null || q <= 0) continue;
        plan.push({ sku, quantity: Math.round(q) });
      }
      planNote = `WPV week commencing ${mondayDate}`;
    }
  } else if (wpv) planNote = 'WPV header row (Code, Min Prod…) not recognised';

  return { found, missing, materials, recipes, recipeWarnings: [...new Set(recipeWarnings)], obsoleteSkus: obsolete.size, stock, stockNote, plan, planNote };
}

export async function readPlanningWorkbook(bytes: Uint8Array, mondayDate: string): Promise<WorkbookExtract> {
  const want = new Set<string>(WORKBOOK_SHEETS);
  const sheets = await readWorkbook(bytes, (n) => want.has(n));
  return extractPlanningWorkbook(sheets, mondayDate);
}

/** Merges workbook materials and recipes into a material configuration, keeping prep routes. */
export function mergeMaterialConfig(base: MaterialConfig | undefined, x: Pick<WorkbookExtract, 'materials' | 'recipes'>, parts: { materials: boolean; recipes: boolean }): MaterialConfig {
  const c = base ?? emptyMaterials();
  let materials = c.materials;
  if (parts.materials || parts.recipes) {
    const byCode = new Map(materials.map((m) => [m.code, m]));
    const needed = parts.materials ? x.materials : x.materials.filter((m) => x.recipes.some((r) => r.lines.some((l) => l.code === m.code)) && !byCode.has(m.code));
    for (const m of needed) {
      const old = byCode.get(m.code);
      const { unitSource: _u, ...plain } = m;
      byCode.set(m.code, { ...plain, category: old?.category ?? m.category, route: old?.route ?? [] });
    }
    materials = [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
  }
  let recipes = c.recipes;
  if (parts.recipes) {
    const skus = new Set(x.recipes.map((r) => r.sku));
    recipes = [...c.recipes.filter((r) => !(r.stage === 'Bottling' && skus.has(r.sku))), ...x.recipes];
  }
  return { materials, recipes };
}

export interface WorkbookApplyOptions {
  materials: boolean;
  recipes: boolean;
  stock: boolean;
  plan: boolean;
  importId: string;
  fileName: string;
  at?: string;
  by?: string;
}

/** Applies the chosen parts. Returns the new database with the week stored in it. */
export function applyPlanningWorkbook(db: PlanningDatabase, week: PlanningWeek, x: WorkbookExtract, o: WorkbookApplyOptions): { db: PlanningDatabase; week: PlanningWeek } {
  const at = o.at ?? new Date().toISOString();
  const by = o.by ?? 'Local planner';
  const parts = { materials: o.materials, recipes: o.recipes };
  let w: PlanningWeek = { ...week, materialConfig: mergeMaterialConfig(week.materialConfig ?? db.materialConfig, x, parts) };
  const master = mergeMaterialConfig(db.materialConfig, x, parts);
  const done: string[] = [];
  if (o.materials) done.push(`${x.materials.length} materials`);
  if (o.recipes) done.push(`${x.recipes.length} recipes`);
  if (o.stock && x.stock) {
    w = applyStockCount(w, { lines: x.stock.lines, countedAt: x.stock.countedAt }, { importId: `${o.importId}:stock`, fileName: `${o.fileName} (RMSL)`, sheet: 'RMSL', complete: true, at, by });
    done.push(`stock count ${x.stock.countedAt}`);
  }
  if (o.plan && x.plan) {
    const manufacturing = [...w.manufacturing];
    for (const p of x.plan) {
      const i = manufacturing.findIndex((m) => m.skuCode === p.sku);
      const prior = i >= 0 ? manufacturing[i] : undefined;
      if (prior && prior.quantityBottles === p.quantity) continue;
      const data: ManufacturingRecord = {
        ...(prior ?? ({} as ManufacturingRecord)),
        skuCode: p.sku,
        quantityBottles: p.quantity,
        confirmationStatus: prior?.confirmationStatus ?? 'Provisional',
        importId: o.importId,
        demoSample: false,
      };
      const saved = { ...record(w, data, prior), modifiedAt: at, modifiedBy: by };
      if (i >= 0) manufacturing[i] = saved;
      else manufacturing.push(saved);
      w.events = [...w.events, { recordId: saved.id, oldValue: prior ?? null, newValue: saved, timestamp: at, reason: 'Planning workbook WPV import' }];
    }
    w = { ...w, manufacturing };
    done.push(`${x.plan.length} SKU volumes`);
  }
  w = {
    ...w,
    imports: [
      ...w.imports,
      { id: o.importId, weekId: w.id, revision: 1, modifiedAt: at, modifiedBy: by, type: WORKBOOK_IMPORT_TYPE, sourceFilename: o.fileName, sheet: x.found.join(', '), rowCount: x.materials.length, importedAt: at, status: done.join(' · ') },
    ],
  };
  const weeks = [...db.weeks];
  const idx = weeks.findIndex((y) => y.mondayDate === w.mondayDate);
  if (idx >= 0) weeks[idx] = w;
  else weeks.push(w);
  return { db: { ...db, materialConfig: master, weeks, active: w.id }, week: w };
}
