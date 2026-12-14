import { describe, expect, it } from 'vitest';
import { WORKBOOK_REFERENCE } from '../src/data/references';
import {
  applyConfig,
  configForWeek,
  defaultsForRun,
  migrate,
  restoreConfig,
  validateConfig,
} from '../src/domain/configuration';
import { blank, createWeek, record } from '../src/domain/planner';
import type { ConfigData } from '../src/domain/types';
import { clone } from '../src/domain/utils';

describe('configuration governance and run defaults', () => {
  it('validates configuration schema constraints and rejects retire violations', () => {
    expect(() => validateConfig(WORKBOOK_REFERENCE)).not.toThrow();

    const invalid: ConfigData = clone(WORKBOOK_REFERENCE);
    invalid.values.push({
      settingKey: 'basketsPerCycle',
      resourceId: 'Line 3', // wrong department (Bottling instead of HPP)
      typedValue: 4,
      unit: 'baskets/cycle',
      validationStatus: 'Validated',
      provenance: 'Test',
    });
    expect(() => validateConfig(invalid)).toThrow('Invalid setting basketsPerCycle');

    const db = blank();
    applyConfig(db, WORKBOOK_REFERENCE, 'Initial', 'Admin');

    const deletedProduct: ConfigData = clone(WORKBOOK_REFERENCE);
    deletedProduct.products.pop();
    expect(() => applyConfig(db, deletedProduct, 'Delete SKU', 'Admin')).toThrow(
      'Retire products instead of deleting'
    );
  });

  it('restores historical revisions safely without deleting newer SKUs/resources and preserves week revision snapshots', () => {
    const db = blank();
    const rev1 = applyConfig(db, WORKBOOK_REFERENCE, 'Rev 1', 'Admin');
    const week1 = createWeek(db, '2026-06-29');

    const rev2Data = clone(WORKBOOK_REFERENCE);
    rev2Data.products.push({
      skuCode: '01-NEW-60',
      description: 'New SKU',
      nominalMl: 60,
      active: true,
      validationStatus: 'Validated',
      provenance: 'Test',
    });
    const rev2 = applyConfig(db, rev2Data, 'Added new SKU', 'Admin');
    expect(db.configuration.activeId).toBe(rev2.id);

    // Week 1 remains tied to rev1
    expect(configForWeek(db, week1).products.some((p) => p.skuCode === '01-NEW-60')).toBe(false);

    const restored = restoreConfig(db, rev1.id, 'Rollback new SKU', 'Admin');
    expect(restored.restoreId).toBe(rev1.id);
    const retiredNew = restored.data.products.find((p) => p.skuCode === '01-NEW-60');
    expect(retiredNew?.active).toBe(false);
  });

  it('applies only Validated defaults to blank fields and ignores retired items', () => {
    const db = blank();
    const cfg: ConfigData = {
      products: [
        { skuCode: '01-GIN-60', description: 'Ginger', nominalMl: 60, active: true },
        { skuCode: '01-OLD-60', description: 'Old', nominalMl: 60, active: false },
      ],
      resources: [
        { id: 'HPP-1', name: 'HPP 1', department: 'HPP', active: true },
        { id: 'HPP-OLD', name: 'HPP Old', department: 'HPP', active: false },
      ],
      values: [
        {
          settingKey: 'basketsPerCycle',
          resourceId: 'HPP-1',
          typedValue: 4,
          unit: 'baskets/cycle',
          validationStatus: 'Validated',
          provenance: 'Spec',
        },
        {
          settingKey: 'cycleSeconds',
          resourceId: 'HPP-1',
          typedValue: 180,
          unit: 's',
          validationStatus: 'Validated',
          provenance: 'Spec',
        },
        {
          settingKey: 'cycleSeconds',
          resourceId: 'HPP-1',
          skuCode: '01-GIN-60',
          typedValue: 210,
          unit: 's',
          validationStatus: 'Validated',
          provenance: 'SKU override',
        },
        {
          settingKey: 'cleanMinutes',
          resourceId: 'HPP-1',
          typedValue: 30,
          unit: 'min',
          validationStatus: 'Unvalidated',
          provenance: 'Estimate',
        },
      ],
      mappings: [],
    };
    applyConfig(db, cfg, 'Seed HPP', 'Admin');
    const week = createWeek(db, '2026-06-29');

    const run = record(week, {
      department: 'HPP' as const,
      skuCode: '01-GIN-60',
      resourceId: 'HPP-1',
      basketsPerCycle: 6, // explicit entry must NOT be overwritten
    });

    const applied = defaultsForRun(db, week, run);
    expect(applied.basketsPerCycle).toBe(6);
    expect(applied.cycleSeconds).toBe(210); // SKU-specific validated override wins
    expect(applied.cleanMinutes).toBeUndefined(); // Unvalidated skipped

    const retiredProductRun = defaultsForRun(
      db,
      week,
      record(week, { department: 'HPP' as const, skuCode: '01-OLD-60', resourceId: 'HPP-1' })
    );
    expect(retiredProductRun.cycleSeconds).toBeUndefined();
  });

  it('migrates v1 databases to v2 configuration store cleanly', () => {
    const v1 = {
      version: 1,
      weeks: [{ mondayDate: '2026-06-29' }],
      active: null,
      settings: [],
    } as unknown as ReturnType<typeof blank>;

    const migrated = migrate(v1);
    expect(migrated.version).toBe(2);
    expect(migrated.configuration).toEqual({ activeId: null, revisions: [] });
    expect(migrated.weeks[0].configurationRevisionId).toBeNull();
  });
});
