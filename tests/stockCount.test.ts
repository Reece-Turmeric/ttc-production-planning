import { describe, it, expect } from 'vitest';
import { readWorkbook } from '../src/domain/ingredientSheet';
import { detectStockCount, buildStockCount, applyStockCount, resolveStockUnit, stockFallbackUnit } from '../src/domain/stockCount';
import { balances, emptyMaterials, openingSnapshot } from '../src/domain/materials';
import { blank, createWeek } from '../src/domain/planner';
import type { MaterialRecord, PlanningWeek } from '../src/domain/types';
import { stockCountXlsxBase64 } from './fixtures/sheets';

const bytes = () => Uint8Array.from(atob(stockCountXlsxBase64), (c) => c.charCodeAt(0));
const req = (w: PlanningWeek, code: string, quantity: number, unit: string, requiredDate: string): MaterialRecord => ({
  id: `${code}-${requiredDate}`, weekId: w.id, revision: 1, modifiedAt: '', modifiedBy: '', materialCode: code, quantity, unit, requiredDate,
});

async function loaded(week: PlanningWeek) {
  const [sheet] = await readWorkbook(bytes());
  const layout = detectStockCount(sheet.rows)!;
  const build = buildStockCount(sheet.rows, layout, (code) => resolveStockUnit(code, { week }).unit);
  return { sheet, layout, build };
}

describe('stock count import', () => {
  it('recognises the stock count layout, including the "Expiery" header', async () => {
    const [sheet] = await readWorkbook(bytes());
    const layout = detectStockCount(sheet.rows)!;
    expect(layout).toMatchObject({ headerRow: 0, columns: { countDate: 0, code: 1, batch: 2, expiry: 3, quantity: 4, unit: null } });
    expect(sheet.rows[1]).toEqual(['2026-12-14', '03-ROOT-T', '03-ROOT-T-6300A', '2027-01-10', '100']);
  });

  it('merges repeated batches, marks expired batches and reads the count date', async () => {
    const week = createWeek(blank(), '2026-12-14');
    week.materials = [req(week, '03-POWD-T', 1000, 'g', '2026-12-15')];
    const { build } = await loaded(week);
    expect(build.countedAt).toBe('2026-12-14');
    expect(build.lines).toHaveLength(7);
    expect(build.merged).toBe(1);
    expect(build.lines.find((l) => l.batch === '03-ROOT-T-6300A')).toMatchObject({ quantity: 150, eligibility: 'Eligible', unit: 'kg' });
    expect(build.expired.map((l) => l.batch)).toEqual(['03-FRUIT-T-6280A']);
    expect(build.lines.find((l) => l.materialCode === '03-POWD-T')!.unit).toBe('g');
    expect(build.lines.find((l) => l.materialCode === '04-CAP-T')!.unit).toBe('each');
    expect(build.lines.find((l) => l.materialCode === '06-BOX-T')!.unit).toBe('each');
    expect(build.skipped).toEqual([]);
  });

  it('gives Goods-In a real opening balance, using soonest-expiry stock first', async () => {
    let week = createWeek(blank(), '2026-12-14');
    week.materials = [
      req(week, '03-ROOT-T', 20, 'kg', '2026-12-14'),
      req(week, '03-ROOT-T', 100, 'kg', '2026-12-17'),
      req(week, '03-FRUIT-T', 30, 'kg', '2026-12-16'),
      req(week, '03-MISSING-T', 5, 'kg', '2026-12-15'),
    ];
    const { build } = await loaded(week);
    week = applyStockCount(week, { lines: build.lines, countedAt: build.countedAt! }, { importId: 's1', fileName: 'Stock_Count.xlsx', sheet: 'Sheet1', complete: true });
    const rows = balances(week, emptyMaterials());
    const root = rows.find((r) => r.code === '03-ROOT-T')!;
    expect(root.opening).toBe(180);
    // Mon uses 20 of the batch expiring Tue; the other 10 of it expires on Wed.
    expect(root.days.map((d) => d.balance)).toEqual([160, 160, 150, 50, 50, 50, 50]);
    expect(root.days[2].expired).toBe(10);
    const fruit = rows.find((r) => r.code === '03-FRUIT-T')!;
    expect(fruit.opening).toBe(25.5);
    expect(fruit.notEligible).toBe(40);
    expect(fruit.days[2].balance).toBe(-4.5);
    const missing = rows.find((r) => r.code === '03-MISSING-T')!;
    expect(missing.opening).toBe(0);
    expect(missing.stockNote).toBe('Not in count (none on site)');
    expect(missing.days[1].balance).toBe(-5);
  });

  it('keeps opening stock Unknown for unconfirmed counts and unit mismatches', async () => {
    let week = createWeek(blank(), '2026-12-14');
    week.materials = [req(week, '03-ROOT-T', 1000, 'g', '2026-12-15')];
    const { build } = await loaded(createWeek(blank(), '2026-12-14'));
    const partial = applyStockCount(week, { lines: build.lines, countedAt: '2026-12-14' }, { importId: 'p', fileName: 'x', sheet: 's', complete: false });
    expect(balances(partial, emptyMaterials()).find((r) => r.code === '03-ROOT-T' && r.unit === 'g')!.stockNote).toBe('Count not confirmed as complete');
    week = applyStockCount(week, { lines: build.lines, countedAt: '2026-12-14' }, { importId: 'c', fileName: 'x', sheet: 's', complete: true });
    const g = balances(week, emptyMaterials()).find((r) => r.code === '03-ROOT-T' && r.unit === 'g')!;
    expect(g.opening).toBeNull();
    expect(g.stockNote).toBe('Counted in kg, not g');
  });

  it('accepts a Friday count, and a re-import replaces the same count date only', async () => {
    let week = createWeek(blank(), '2026-12-14');
    const { build } = await loaded(week);
    week = applyStockCount(week, { lines: build.lines, countedAt: '2026-12-11' }, { importId: 'fri', fileName: 'a', sheet: 's', complete: true });
    expect(openingSnapshot(week)!.countedAt).toBe('2026-12-11');
    week = applyStockCount(week, { lines: build.lines.slice(0, 2), countedAt: '2026-12-11' }, { importId: 'fri2', fileName: 'b', sheet: 's', complete: true });
    expect(week.snapshots).toHaveLength(1);
    expect(week.snapshots[0]).toMatchObject({ id: 'fri2', source: 'b', importType: 'Stock count import', completenessStatus: 'Confirmed' });
    week = applyStockCount(week, { lines: build.lines, countedAt: '2026-12-16' }, { importId: 'wed', fileName: 'c', sheet: 's', complete: true });
    expect(openingSnapshot(week)!.id).toBe('fri2');
  });

  it('resolves units in priority order', () => {
    const week = createWeek(blank(), '2026-12-14');
    week.materials = [req(week, 'X', 1, 'g', '2026-12-15')];
    expect(resolveStockUnit('X', { week }).unit).toBe('g');
    expect(resolveStockUnit('X', { week, saved: { X: 'kg' } })).toEqual({ unit: 'kg', source: 'Saved choice' });
    expect(resolveStockUnit('03-HIM-SALT', {}).unit).toBe('g');
    expect(stockFallbackUnit('05-LBL-T')).toBe('each');
    expect(stockFallbackUnit('00-COC-T')).toBe('kg');
  });
  it('restarts the daily balance from a confirmed mid-week count', async () => {
    let week = createWeek(blank(), '2026-12-14');
    week.materials = [req(week, '03-ROOT-T', 20, 'kg', '2026-12-14'), req(week, '03-ROOT-T', 30, 'kg', '2026-12-16'), req(week, '03-ROOT-T', 10, 'kg', '2026-12-17')];
    const { build } = await loaded(week);
    week = applyStockCount(week, { lines: build.lines, countedAt: '2026-12-14' }, { importId: 'mon', fileName: 'a', sheet: 's', complete: true });
    const line = (batch: string, quantity: number, bestBefore = '2027-02-01') => ({ id: batch, materialCode: '03-ROOT-T', batch, bestBefore, quantity, unit: 'kg', eligibility: 'Eligible' as const });
    // Wednesday recount finds only 40 kg (e.g. waste); balance restarts from it before Wednesday's demand.
    week = applyStockCount(week, { lines: [line('W-1', 40)], countedAt: '2026-12-16' }, { importId: 'wed', fileName: 'b', sheet: 's', complete: true });
    let root = balances(week, emptyMaterials()).find((r) => r.code === '03-ROOT-T')!;
    expect(root.opening).toBe(180);
    expect(root.days.map((d) => d.balance)).toEqual([160, 160, 10, 0, 0, 0, 0]);
    expect(root.days[2].recounted).toBe(true);
    expect(root.stockNote).toBe('Recounted 2026-12-16');
    // An unconfirmed recount is ignored.
    week = applyStockCount(week, { lines: [line('T-1', 999)], countedAt: '2026-12-17' }, { importId: 'thu', fileName: 'c', sheet: 's', complete: false });
    root = balances(week, emptyMaterials()).find((r) => r.code === '03-ROOT-T')!;
    expect(root.days[3].balance).toBe(0);
    // A recount that leaves a material out means none on site from that day.
    week = applyStockCount(week, { lines: [{ ...line('X', 5), materialCode: '03-OTHER-T' }], countedAt: '2026-12-18' }, { importId: 'fri', fileName: 'd', sheet: 's', complete: true });
    root = balances(week, emptyMaterials()).find((r) => r.code === '03-ROOT-T')!;
    expect(root.days.map((d) => d.balance)).toEqual([160, 160, 10, 0, 0, 0, 0]);
    expect(root.stockNote).toBe('Not in count (none on site)');
  });
});
