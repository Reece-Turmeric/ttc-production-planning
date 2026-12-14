import { describe, expect, it } from 'vitest';
import {
  capacityReview,
  handoverReview,
  materialReview,
  parseStockSnapshotInput,
  stockSnapshots,
  weekWorkloads,
} from '../src/domain/operations';
import { blank, createWeek, record } from '../src/domain/planner';
import type { SnapshotRecord } from '../src/domain/types';

describe('operations domain logic', () => {
  it('parses and validates RMSL stock snapshot rows while rejecting duplicates and invalid lines', () => {
    const parsed = parseStockSnapshotInput({
      countedAt: '2026-06-29',
      source: 'RMSL_20260629.csv',
      completenessStatus: 'Confirmed',
      stockText: [
        'Material code, Batch, Best before, Quantity, Unit, Eligibility',
        'RM-TURM, B101, 2026-08-01, 150, kg, Eligible',
        'RM-PACK, , , 500, units, ',
      ].join('\n'),
    });

    expect(parsed.countedAt).toBe('2026-06-29');
    expect(parsed.completenessStatus).toBe('Confirmed');
    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[0].eligibility).toBe('Eligible');
    expect(parsed.lines[1].eligibility).toBe('Unknown');

    const parsedTsv = parseStockSnapshotInput({
      countedAt: '2026-06-29',
      source: 'RMSL_20260629.tsv',
      completenessStatus: 'Unconfirmed',
      stockText: [
        'TTC Code\tBatch\tBest before\tQuantity\tUnit\tEligibility',
        'RM-GING\tB102\t\t40\tkg\tNot eligible',
      ].join('\n'),
    });
    expect(parsedTsv.lines).toHaveLength(1);
    expect(parsedTsv.lines[0].eligibility).toBe('Not eligible');

    expect(() =>
      parseStockSnapshotInput({
        countedAt: '2026-06-29',
        source: 'RMSL.csv',
        stockText: 'RM-TURM, B1, 2026-08-01, 10, kg, Eligible\nRM-TURM, B1, 2026-08-01, 5, kg, Eligible',
      })
    ).toThrow('Duplicate stock row');

    expect(() =>
      parseStockSnapshotInput({
        countedAt: '2026-06-29',
        source: 'RMSL.csv',
        stockText: 'RM-TURM, B1, 2026-08-01, 10, boxes, Eligible',
      })
    ).toThrow('Invalid stock row');
  });

  it('sorts snapshots newest first and compares materials without auto-converting units or counting Unknown as eligible', () => {
    const db = blank();
    const week = createWeek(db, '2026-06-29');
    week.materials.push(
      record(week, { materialCode: 'RM-TURM', quantity: 200, unit: 'kg' }),
      record(week, { materialCode: 'RM-WATER', quantity: 500, unit: 'litres' })
    );

    const oldSnap: SnapshotRecord = {
      id: 'snap-1',
      countedAt: '2026-06-27',
      source: 'Older.csv',
      completenessStatus: 'Confirmed',
      lines: [{ materialCode: 'RM-TURM', quantity: 50, unit: 'kg', eligibility: 'Eligible' }],
    };
    const newSnap: SnapshotRecord = {
      id: 'snap-2',
      countedAt: '2026-06-29',
      source: 'Latest.csv',
      completenessStatus: 'Unconfirmed',
      lines: [
        { materialCode: 'RM-TURM', quantity: 120, unit: 'kg', eligibility: 'Eligible' },
        { materialCode: 'RM-TURM', quantity: 60, unit: 'kg', eligibility: 'Unknown' },
        { materialCode: 'RM-TURM', quantity: 30, unit: 'kg', eligibility: 'Not eligible' },
        // Different unit should not match litres requirement
        { materialCode: 'RM-WATER', quantity: 500, unit: 'kg', eligibility: 'Eligible' },
      ],
    };
    week.snapshots.push(oldSnap, newSnap);

    const sorted = stockSnapshots(week);
    expect(sorted.map((s) => s.id)).toEqual(['snap-2', 'snap-1']);

    const review = materialReview(week, sorted[0]);
    const turm = review.find((r) => r.materialCode === 'RM-TURM')!;
    expect(turm.required).toBe(200);
    expect(turm.counted).toBe(210);
    expect(turm.eligible).toBe(120);
    expect(turm.unknown).toBe(60);
    expect(turm.shortfall).toBe(80);
    expect(turm.review).toBe('Count completeness unconfirmed');

    const water = review.find((r) => r.materialCode === 'RM-WATER')!;
    expect(water.counted).toBeNull();
    expect(water.review).toBe('No matching count / unit');
  });

  it('reviews upstream-to-downstream handovers respecting explicit links, actualRecord, and blocked status', () => {
    const db = blank();
    const week = createWeek(db, '2026-06-29');

    const prep1 = record(week, {
      department: 'Prep' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Press',
      unitsPlanned: 4000,
      startAt: '2026-06-29T06:00',
      finishAt: '2026-06-29T08:00',
      status: 'Planned',
    });
    const prepBlocked = record(week, {
      department: 'Prep' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Press',
      unitsPlanned: 2000,
      startAt: '2026-06-29T08:00',
      finishAt: '2026-06-29T12:00',
      status: 'Blocked',
    });
    const bot1 = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Line 3',
      quantityBottles: 4000,
      prepRunId: prep1.id,
      startAt: '2026-06-29T09:00',
      finishAt: '2026-06-29T11:30',
      actualRecord: {
        id: 'act-1',
        weekId: week.id,
        runId: 'bot-1',
        actualQuantity: 3800,
        unit: 'bottles' as const,
        actualFinish: '2026-06-29T12:00',
        source: 'Manual day closure',
      },
      status: 'Complete',
    });
    const hpp1 = record(week, {
      department: 'HPP' as const,
      skuCode: '01-GIN-60',
      resourceId: 'HPP-1',
      quantityBottles: 3800,
      upstreamRunId: bot1.id,
      startAt: '2026-06-29T11:00', // earlier than bot1 actualFinish 12:00
      finishAt: '2026-06-29T13:00',
      status: 'Planned',
    });
    const fulf1 = record(week, {
      department: 'Fulfilment' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Pack-1',
      quantityBottles: 3800,
      startAt: '2026-06-29T14:00',
      finishAt: '2026-06-29T16:00',
      status: 'Planned',
    });

    week.runs.push(prep1, prepBlocked, bot1, hpp1, fulf1);

    const botHandover = handoverReview(week, 'Bottling');
    expect(botHandover).toHaveLength(1);
    expect(botHandover[0].candidates).toBe(1);
    expect(botHandover[0].quantity).toBe(4000);
    expect(botHandover[0].review).toBe('Candidate timing only — allocation and release not verified');

    const hppHandover = handoverReview(week, 'HPP');
    expect(hppHandover[0].quantity).toBe(3800);
    expect(hppHandover[0].latest).toBe('2026-06-29T12:00');
    expect(hppHandover[0].review).toBe('All matching upstream finishes are later than start');

    const fulfHandover = handoverReview(week, 'Fulfilment');
    expect(fulfHandover[0].review).toBe('Same-SKU candidates only — no explicit allocation');
  });

  it('compares single-day department workload against entered available and downtime hours', () => {
    const db = blank();
    const week = createWeek(db, '2026-06-29');

    week.settings.push(
      record(week, {
        department: 'HPP' as const,
        resourceId: 'HPP-1',
        date: '2026-06-29',
        availableHours: 8,
        downtimeHours: 1,
      }),
      record(week, {
        department: 'HPP' as const,
        resourceId: 'HPP-1',
        date: '2026-06-30',
        availableHours: 6,
        downtimeHours: 0,
      })
    );

    // 10 baskets, 2/cycle -> 5 cycles * (300s + 60s)/60 = 30m + 30m clean = 1.0h
    const okRun = record(week, {
      department: 'HPP' as const,
      skuCode: '01-GIN-60',
      resourceId: 'HPP-1',
      baskets: 10,
      basketsPerCycle: 2,
      cycleSeconds: 300,
      exchangeSeconds: 60,
      cleanMinutes: 30,
      startAt: '2026-06-29T08:00',
      finishAt: '2026-06-29T09:00',
    });
    // Cross-day run should be treated as unresolved
    const crossDayRun = record(week, {
      department: 'HPP' as const,
      skuCode: '01-ORI-60',
      resourceId: 'HPP-1',
      baskets: 10,
      basketsPerCycle: 2,
      cycleSeconds: 300,
      exchangeSeconds: 60,
      cleanMinutes: 30,
      startAt: '2026-06-30T23:00',
      finishAt: '2026-07-01T00:30',
    });
    // Over-capacity run on Fulfilment
    week.settings.push(
      record(week, {
        department: 'Fulfilment' as const,
        resourceId: 'Pack-1',
        date: '2026-06-29',
        availableHours: 4,
        downtimeHours: 0,
      })
    );
    const overRun = record(week, {
      department: 'Fulfilment' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Pack-1',
      quantityBottles: 5000,
      packRate: 1000,
      startAt: '2026-06-29T08:00',
      finishAt: '2026-06-29T13:00',
    });

    week.runs.push(okRun, crossDayRun, overRun);
    const workloads = weekWorkloads(week);

    const hppCap = capacityReview(week, workloads, 'HPP');
    expect(hppCap[0].net).toBe(7);
    expect(hppCap[0].knownHours).toBeCloseTo(1, 4);
    expect(hppCap[0].variance).toBeCloseTo(6, 4);
    expect(hppCap[0].review).toBe('Within entered hours — review sequence and staffing');
    expect(hppCap[1].unknownRuns).toBe(1);
    expect(hppCap[1].review).toBe('Incomplete or cross-day workload');

    const fulfCap = capacityReview(week, workloads, 'Fulfilment');
    expect(fulfCap[0].variance).toBeCloseTo(-1, 4);
    expect(fulfCap[0].review).toBe('Workload exceeds entered hours');
  });
});
