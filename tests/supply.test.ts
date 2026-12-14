import { describe, expect, it } from 'vitest';
import { WORKBOOK_REFERENCE } from '../src/data/references';
import { makeLocalRepository, type StorageLike } from '../src/data/repository';
import { applyConfig } from '../src/domain/configuration';
import { blank, createWeek, record } from '../src/domain/planner';
import { applyDemandGrid, applySimpleDemand, demandProducts, wholeQty } from '../src/domain/supply';
import { parseWPV } from '../src/domain/utils';

describe('supply chain and repository workflows', () => {
  it('saves and loads validated database state through local repository', () => {
    const store = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => {
        store.set(k, v);
      },
    };
    const repo = makeLocalRepository(storage, 'test-key');
    const db = blank();
    applyConfig(db, WORKBOOK_REFERENCE, 'Init', 'Test');
    const week = createWeek(db, '2026-06-29');
    repo.save(db);

    const loaded = repo.load();
    expect(loaded.weeks).toHaveLength(1);
    expect(loaded.weeks[0].id).toBe(week.id);
    expect(loaded.configuration.activeId).toBe(db.configuration.activeId);

    store.set('test-key', JSON.stringify({ version: 999 }));
    expect(() => repo.load()).toThrow('Unsupported backup');
  });

  it('parses keyed, configured, and native dated WPV formats', () => {
    const simple = parseWPV(
      ['SKU,Quantity', '01-GIN-60,12,000', 'Total,12000', '01-ORI-60,'].join('\n').replace('12,000', '"12,000"'),
      '2026-06-29'
    );
    expect(simple.out).toEqual([{ skuCode: '01-GIN-60', quantityBottles: 12000 }]);
    expect(simple.warnings).toHaveLength(2);

    const nativeWpv = [
      'Sheet,29/06/2026,06/07/2026',
      'Row2,,',
      'Row3,,',
      'Code,Min Prod,Notes',
      '01-ASH-60,5000,8000',
    ].join('\n');
    const nativeParsed = parseWPV(nativeWpv, '2026-06-29');
    expect(nativeParsed.out).toEqual([{ skuCode: '01-ASH-60', quantityBottles: 5000 }]);

    const mapped = parseWPV('Product\tForecast\n01-BEE-60\t3500', '2026-06-29', {
      sourceType: 'WPV extract',
      skuHeader: 'Product',
      quantityHeader: 'Forecast',
    });
    expect(mapped.out).toEqual([{ skuCode: '01-BEE-60', quantityBottles: 3500 }]);

    expect(() => parseWPV('SKU,Quantity\n01-GIN-60,10\n01-GIN-60,20', '2026-06-29')).toThrow(
      'Invalid or duplicate SKU'
    );
  });

  it('applies simple demand and preserves detailed dispatch commitments when flagged', () => {
    const db = blank();
    const week = createWeek(db, '2026-06-29');

    const withGrid = applyDemandGrid(week, [
      {
        skuCode: '01-GIN-60',
        quantityBottles: 10000,
        dispatchQuantity: 4000,
        dueAt: '2026-07-02T14:00',
        priority: true,
        channel: 'Retail',
        confirmationStatus: 'Confirmed',
        comments: 'Promo order',
      },
    ]);
    expect(withGrid.manufacturing).toHaveLength(1);
    expect(withGrid.dispatch).toHaveLength(1);
    expect(withGrid.dispatch[0].priority).toBe('High');

    const updated = applySimpleDemand(withGrid, [
      {
        skuCode: '01-GIN-60',
        quantityBottles: 12000,
        day: '2026-07-02',
        preserveDispatch: true,
        confirmationStatus: 'Confirmed',
        comments: 'Updated promo',
      },
      {
        skuCode: '01-ORI-60',
        quantityBottles: 6000,
        day: '2026-07-10',
        preserveDispatch: false,
        confirmationStatus: 'Provisional',
        comments: '',
      },
    ]);

    expect(updated.manufacturing).toHaveLength(2);
    const ginDisp = updated.dispatch.find((d) => d.skuCode === '01-GIN-60')!;
    expect(ginDisp.quantity).toBe(4000);
    expect(ginDisp.dueAt).toBe('2026-07-02T14:00');
    expect(ginDisp.priority).toBe('High');

    const oriDisp = updated.dispatch.find((d) => d.skuCode === '01-ORI-60')!;
    expect(oriDisp.quantity).toBe(6000);
    expect(oriDisp.dueAt).toBe('2026-07-10');

    expect(() =>
      applySimpleDemand(updated, [
        {
          skuCode: '01-ORI-60',
          quantityBottles: 6000,
          day: '2026-08-15',
          preserveDispatch: false,
          confirmationStatus: 'Provisional',
          comments: '',
        },
      ])
    ).toThrow('Dispatch day must be in the selected week or following two weeks');
  });

  it('validates whole quantities and keeps retired products when referenced in week demand', () => {
    expect(wholeQty('')).toBeNull();
    expect(wholeQty('2500')).toBe(2500);
    expect(() => wholeQty('12.5')).toThrow('Use non-negative whole bottle quantities.');

    const db = blank();
    applyConfig(
      db,
      {
        products: [
          { skuCode: '01-RET-60', description: 'Retired SKU', nominalMl: 60, active: false },
          { skuCode: '01-ACT-60', description: 'Active SKU', nominalMl: 60, active: true },
        ],
        resources: [],
        values: [],
        mappings: [],
      },
      'Setup',
      'Test'
    );
    const week = createWeek(db, '2026-06-29');
    week.manufacturing.push(record(week, { skuCode: '01-RET-60', quantityBottles: 500 }));

    const list = demandProducts(db, week);
    expect(list.map((p) => p.skuCode)).toEqual(['01-ACT-60', '01-RET-60']);
  });
});
