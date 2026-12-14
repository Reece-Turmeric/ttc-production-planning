import { describe, it, expect } from 'vitest';
import { readPlanningWorkbook, applyPlanningWorkbook, normaliseUnit, convertQuantity } from '../src/domain/planningWorkbook';
import { balances, materialConfig, requirements, validateMaterials } from '../src/domain/materials';
import { blank, createWeek, record } from '../src/domain/planner';
import type { ScheduleRun } from '../src/domain/types';
import { planningWorkbookXlsxBase64 } from './fixtures/sheets';

const bytes = () => Uint8Array.from(atob(planningWorkbookXlsxBase64), (c) => c.charCodeAt(0));

describe('planning workbook import', () => {
  it('extracts units, reorder info, recipes, stock and this week’s WPV', async () => {
    const x = await readPlanningWorkbook(bytes(), '2026-12-14');
    expect(x.found).toEqual(['ProductsListUL', 'Materials', 'BOM', 'RMSL', 'WPV']);
    const m = (c: string) => x.materials.find((y) => y.code === c)!;
    expect(x.materials.map((y) => y.code)).toEqual(['03-JUICE-T', '03-POWD-T', '03-ROOT-T', '03-SALT-T', '04-CAP-T']);
    expect(m('03-ROOT-T')).toMatchObject({ unit: 'kg', unitSource: 'Unleashed product list', minStock: 50, moq: 100, leadTimeDays: 3, category: 'Ingredient' });
    expect(m('03-SALT-T')).toMatchObject({ unit: 'g', unitSource: 'Materials sheet' });
    expect(m('03-JUICE-T').unit).toBe('L');
    expect(m('04-CAP-T')).toMatchObject({ unit: 'each', category: 'Packaging' });
    expect(JSON.stringify(x)).not.toContain('9.99');
    expect(x.obsoleteSkus).toBe(1);
    expect(x.recipes).toEqual([
      { sku: '01-AAA-60', stage: 'Bottling', basis: 1, lines: [{ code: '04-CAP-T', quantity: 1 }, { code: '03-ROOT-T', quantity: 0.01 }, { code: '03-POWD-T', quantity: 0.02 }, { code: '03-SALT-T', quantity: 0.6 }] },
      { sku: '01-BBB-420', stage: 'Bottling', basis: 1, lines: [{ code: '03-ROOT-T', quantity: 0.05 }, { code: '03-JUICE-T', quantity: 0.1 }] },
    ]);
    expect(x.stock!.countedAt).toBe('2026-12-14');
    expect(x.stock!.lines.map((l) => [l.materialCode, l.batch, l.quantity, l.unit, l.eligibility])).toEqual([
      ['03-ROOT-T', 'R-1', 120, 'kg', 'Eligible'],
      ['03-ROOT-T', 'R-0', 5, 'kg', 'Not eligible'],
      ['03-SALT-T', 'S-1', 4000, 'g', 'Eligible'],
      ['04-CAP-T', 'C-1', 9000, 'each', 'Eligible'],
    ]);
    expect(x.plan).toEqual([{ sku: '01-AAA-60', quantity: 8000 }, { sku: '01-BBB-420', quantity: 1200 }]);
  });

  it('applies to settings, this week, stock and Production Requirements', async () => {
    const x = await readPlanningWorkbook(bytes(), '2026-12-14');
    const db = blank();
    db.materialConfig = { materials: [{ code: '03-ROOT-T', description: 'old', unit: 'g', category: 'Ingredient', route: [{ activity: 'Root washing', leadDays: 1, rate: 50 }] }], recipes: [{ sku: '01-AAA-60', stage: 'Press', basis: 1, lines: [{ code: '03-ROOT-T', quantity: 1 }] }] };
    let week = createWeek(db, '2026-12-14');
    week.materialConfig = structuredClone(db.materialConfig);
    week.manufacturing = [record(week, { skuCode: '01-AAA-60', quantityBottles: 5000, confirmationStatus: 'Confirmed' } as never), record(week, { skuCode: '01-ZZZ-60', quantityBottles: 10, confirmationStatus: 'Provisional' } as never)];
    const out = applyPlanningWorkbook(db, week, x, { materials: true, recipes: true, stock: true, plan: true, importId: 'wb1', fileName: 'Turmeric Planning.xlsx' });
    expect(() => validateMaterials(out.db)).not.toThrow();
    week = out.week;
    expect(out.db.weeks.find((w) => w.id === week.id)).toBe(week);
    for (const c of [out.db.materialConfig!, week.materialConfig!]) {
      const root = c.materials.find((m) => m.code === '03-ROOT-T')!;
      expect(root).toMatchObject({ unit: 'kg', description: 'Test Root', leadTimeDays: 3, route: [{ activity: 'Root washing', leadDays: 1, rate: 50 }] });
      expect(c.recipes.map((r) => `${r.sku}/${r.stage}`).sort()).toEqual(['01-AAA-60/Bottling', '01-AAA-60/Press', '01-BBB-420/Bottling']);
    }
    expect(week.manufacturing.map((m) => [m.skuCode, m.quantityBottles, m.confirmationStatus])).toEqual([
      ['01-AAA-60', 8000, 'Confirmed'],
      ['01-ZZZ-60', 10, 'Provisional'],
      ['01-BBB-420', 1200, 'Provisional'],
    ]);
    expect(week.snapshots).toHaveLength(1);
    const run = { id: 'r1', weekId: week.id, revision: 1, modifiedAt: '', modifiedBy: '', department: 'Bottling', skuCode: '01-AAA-60', quantityBottles: 1000, runDate: '2026-12-16', status: 'Planned' } as unknown as ScheduleRun;
    week = { ...week, runs: [run] };
    const c = materialConfig(out.db, week);
    expect(requirements(week, c).rows.find((r) => r.code === '03-SALT-T')).toMatchObject({ quantity: 600, unit: 'g', date: '2026-12-16' });
    const root = balances(week, c).find((b) => b.code === '03-ROOT-T')!;
    expect(root.opening).toBe(120);
    expect(root.days[2].balance).toBe(110);
    expect(week.imports.at(-1)).toMatchObject({ type: 'Planning workbook', sourceFilename: 'Turmeric Planning.xlsx' });
  });

  it('can apply parts on their own', async () => {
    const x = await readPlanningWorkbook(bytes(), '2026-12-14');
    const db = blank();
    const week = createWeek(db, '2026-12-14');
    const out = applyPlanningWorkbook(db, week, x, { materials: false, recipes: true, stock: false, plan: false, importId: 'r', fileName: 'f' });
    expect(() => validateMaterials(out.db)).not.toThrow();
    expect(out.week.materialConfig!.materials.map((m) => m.code).sort()).toEqual(['03-JUICE-T', '03-POWD-T', '03-ROOT-T', '03-SALT-T', '04-CAP-T']);
    expect(out.week.snapshots).toHaveLength(0);
    expect(out.week.manufacturing).toHaveLength(0);
  });

  it('reports a missing WPV week and no stock before Monday', async () => {
    const x = await readPlanningWorkbook(bytes(), '2026-11-30');
    expect(x.plan).toBeNull();
    expect(x.planNote).toBe('WPV has no column for week commencing 2026-11-30');
    expect(x.stock).toBeNull();
  });

  it('normalises units and converts kg/g and L/mL only', () => {
    expect(['Kilograms', 'Kg', 'Grams', 'Litres', 'EACH', '?', 'Pack of 100'].map(normaliseUnit)).toEqual(['kg', 'kg', 'g', 'L', 'each', null, 'Pack of 100']);
    expect(convertQuantity(2, 'kg', 'g')).toBe(2000);
    expect(convertQuantity(500, 'mL', 'L')).toBe(0.5);
    expect(convertQuantity(1, 'kg', 'L')).toBeNull();
  });
});
