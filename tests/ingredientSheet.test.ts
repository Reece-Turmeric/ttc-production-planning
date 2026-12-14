import { describe, it, expect } from 'vitest';
import {
  readWorkbook,
  guessHeaderRow,
  guessMapping,
  buildIngredientLines,
  applyIngredientSheet,
  removeIngredientSheetLines,
  parseSheetDate,
  detectUnleashedProduction,
  buildUnleashedLines,
  unleashedUnit,
} from '../src/domain/ingredientSheet';
import { parseGrid } from '../src/domain/utils';
import { ingredientSheetXlsxBase64, productionEnquiryCsv } from './fixtures/sheets';
import { blank, createWeek } from '../src/domain/planner';
import { balances, requirements, emptyMaterials } from '../src/domain/materials';

const fixture = () => Uint8Array.from(atob(ingredientSheetXlsxBase64), (c) => c.charCodeAt(0));

describe('ingredient sheet import', () => {
  it('reads every sheet of a real xlsx, including dates', async () => {
    const sheets = await readWorkbook(fixture());
    expect(sheets.map((s) => s.name)).toEqual(['Notes', 'Ingredients']);
    const s = sheets[1];
    const h = guessHeaderRow(s.rows);
    expect(s.rows[h]).toEqual(['Item Code', 'Description', 'Qty Required', 'UOM', 'Required Date']);
    expect(s.rows[h + 1]).toEqual(['ING-GINGER', 'Fresh ginger root', '120.5', 'kg', '2026-12-15']);
  });

  it('guesses columns, merges duplicates and reports skipped rows', async () => {
    const s = (await readWorkbook(fixture()))[1];
    const h = guessHeaderRow(s.rows);
    const map = guessMapping(s.rows[h]);
    expect(map).toEqual({ code: 0, description: 1, quantity: 2, unit: 3, date: 4 });
    const week = createWeek(blank(), '2026-12-14');
    const b = buildIngredientLines(s.rows, h, map, { unit: 'kg', date: null }, week);
    expect(b.lines).toHaveLength(3);
    expect(b.lines[0]).toMatchObject({ materialCode: 'ING-GINGER', quantity: 150.5, unit: 'kg', requiredDate: '2026-12-15', sourceRows: [4, 6] });
    expect(b.skipped).toEqual([{ row: 9, reason: 'Quantity "tbc" is not a number' }]);
    expect(b.warnings.join(' ')).toMatch(/added together/);
  });

  it('feeds Goods-In requirements and replaces only previous sheet lines', async () => {
    const s = (await readWorkbook(fixture()))[1];
    const h = guessHeaderRow(s.rows);
    const b = buildIngredientLines(s.rows, h, guessMapping(s.rows[h]), { unit: 'kg', date: null });
    let week = createWeek(blank(), '2026-12-14');
    week.materials = [{ id: 'hand', weekId: week.id, revision: 1, modifiedAt: '', modifiedBy: '', materialCode: 'ING-SALT', quantity: 5, unit: 'kg', requiredDate: '2026-12-17' }];
    week = applyIngredientSheet(week, b.lines, { importId: 'imp1', fileName: 'a.xlsx', sheet: 'Ingredients', mode: 'replace' });
    expect(week.materials).toHaveLength(4);
    expect(requirements(week, emptyMaterials()).rows.find((r) => r.code === 'ING-GINGER')?.quantity).toBe(150.5);
    const ginger = balances(week, emptyMaterials()).find((x) => x.code === 'ING-GINGER')!;
    expect(ginger.days[1].demand).toBe(150.5);
    week = applyIngredientSheet(week, b.lines.slice(0, 1), { importId: 'imp2', fileName: 'b.xlsx', sheet: 'Ingredients', mode: 'replace' });
    expect(week.materials.map((m) => m.materialCode).sort()).toEqual(['ING-GINGER', 'ING-SALT']);
    expect(week.imports.at(-1)).toMatchObject({ type: 'Ingredient sheet', sourceFilename: 'b.xlsx', rowCount: 1 });
    expect(removeIngredientSheetLines(week).materials.map((m) => m.id)).toEqual(['hand']);
  });

  it('parses common date formats', () => {
    expect(parseSheetDate('15/12/2026')).toBe('2026-12-15');
    expect(parseSheetDate('15-12-26')).toBe('2026-12-15');
    expect(parseSheetDate('46371')).toBe('2026-12-15');
    expect(parseSheetDate('31/02/2026')).toBeNull();
  });

  it('recognises the Unleashed Production Enquiry export', () => {
    const rows = parseGrid(productionEnquiryCsv);
    const info = detectUnleashedProduction(rows)!;
    expect(info.headerRow).toBe(1);
    expect(info.assemblies).toHaveLength(2);
    expect(info.assemblies[0]).toMatchObject({ assembly: 'ASM-T001', sku: '01-AAA-60', quantity: 5000, date: '2026-12-15' });
    expect(info.groups.map((g) => [g.code, g.rows])).toEqual([['02', 1], ['03', 6], ['033', 1], ['04', 2]]);
  });

  it('turns component rows into dated material lines, one per assembly', () => {
    const rows = parseGrid(productionEnquiryCsv);
    const info = detectUnleashedProduction(rows)!;
    const week = createWeek(blank(), '2026-12-14');
    const b = buildUnleashedLines(rows, info, { groups: ['02', '03', '033', '04'], units: { '03-SALT-T': 'g' } }, week);
    expect(b.lines).toHaveLength(10);
    expect(b.skipped).toEqual([]);
    expect(b.warnings).toEqual(['No finished product row found for ASM-T003.']);
    const root = b.lines.filter((l) => l.materialCode === '03-ROOT-T');
    expect(root).toHaveLength(4);
    expect(root[0]).toMatchObject({ quantity: 40, unit: 'kg', requiredDate: '2026-12-15', reference: 'ASM-T001 · 01-AAA-60' });
    expect(b.lines.find((l) => l.materialCode === '02-MIX-T')!.unit).toBe('g');
    expect(b.lines.find((l) => l.materialCode === '03-POWD-T')!).toMatchObject({ unit: 'g', quantity: 2500 });
    expect(b.lines.find((l) => l.materialCode === '04-CAP-T')!.unit).toBe('each');
    expect(b.lines.find((l) => l.materialCode === '03-SALT-T')!.unit).toBe('g');
    expect(buildUnleashedLines(rows, info, { groups: ['03'] }).lines).toHaveLength(6);
    const w = applyIngredientSheet(week, b.lines, { importId: 'u', fileName: 'pe.csv', sheet: 'pe', mode: 'replace' });
    const g = balances(w, emptyMaterials()).find((x) => x.code === '03-ROOT-T')!;
    expect(g.days.map((d) => d.demand)).toEqual([0, 40, 5, 70, 0, 0, 0]);
    expect(w.materials[0].source).toBe('pe.csv · ASM-T001 · 01-AAA-60');
  });

  it('applies the agreed unit rule', () => {
    expect(unleashedUnit('Collagen Powder - Gram', '03 Raw Material Ingredients')).toBe('g');
    expect(unleashedUnit('Blue Spirulina Powder - Grams', '03 Raw Material Ingredients')).toBe('g');
    expect(unleashedUnit('3-Start White 38mm Cap', '04 Raw Material Primary Packaging Food Contact')).toBe('each');
    expect(unleashedUnit('Ginger Root', '03 Raw Material Ingredients')).toBe('kg');
    expect(unleashedUnit('Ascorbic Acid + Vitamin D3 + Vitamin E + Sunflower Lecithin + Watermelon Juice', '02 Pre-HPP Semi-Finished Product/WIP', '02-VITA-MIX')).toBe('kg');
    expect(unleashedUnit('Himalayan Pink Sea Salt', '03 Raw Material Ingredients', '03-HIM-SALT')).toBe('g');
  });
});
