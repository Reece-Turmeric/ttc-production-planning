import { describe, expect, it } from 'vitest';
import {
  botCalculate,
  botCarryQueue,
  botCarrySchedule,
  botCloseDay,
  botDispatchReview,
  botMoveOverflow,
  botMoveRun,
  botRecalculate,
  botReturnOverflow,
  botSetShift,
  botShiftSplit,
  bottlingBalance,
} from '../src/domain/bottling';
import { blank, createWeek, record, validateBackup, workload } from '../src/domain/planner';
import type { ScheduleRun } from '../src/domain/types';
import { formatJulianBatch, julianDayCode, skuBatchPrefix } from '../src/domain/utils';

function makeBottlingDb() {
  const db = blank();
  const week = createWeek(db, '2026-06-29');
  week.bottlingSettings = {
    lines: {
      'Line 3': {
        start: '07:00',
        end: '16:30',
        change: 15,
        nonvegan: 45,
        format: 30,
        staff: 3,
        lead: 1,
        breaks: '10:00-10:15, 13:00-13:30',
      },
      'Line 4': {
        start: '07:00',
        end: '16:30',
        change: 15,
        nonvegan: 45,
        format: 30,
        staff: 3,
        lead: 1,
        breaks: '10:00-10:15',
      },
    },
    rates: {
      'Line 3|01-GIN-60': 40,
      'Line 3|01-ORI-60': 40,
      'Line 3|01-TSGS-60': 40,
      'Line 3|01-GIN-420': 20,
      'Line 4|01-GIN-60': 40,
    },
    products: {
      '01-GIN-60': { fillMl: 62, claim: 'Vegan', bbdDays: 105 },
      '01-ORI-60': { fillMl: 62, claim: 'Vegan', bbdDays: 105 },
      '01-TSGS-60': { fillMl: 62, claim: 'Bovine', bbdDays: 60 },
      '01-GIN-420': { fillMl: 440, claim: 'Vegan', bbdDays: 105 },
    },
    ibcLitres: 800,
    bbdBase: 'pressing',
    validated: true,
  };
  return { db, week };
}

describe('bottling engine, timeline, actuals, carryover, and workload', () => {
  it('calculates shift start, break skipping, changeovers, and Prep batch/BBD propagation', () => {
    const { db, week } = makeBottlingDb();

    const prep = record(week, {
      department: 'Prep' as const,
      skuCode: '01-GIN-60',
      batchRef: 'BATCH-01',
      startAt: '2026-06-29T06:00',
      finishAt: '2026-06-29T07:30', // after 07:00 line start
    });
    const r1 = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Line 3',
      runDate: '2026-06-29',
      quantityBottles: 7600, // 190 mins -> 07:00 to 10:25 (skips 10:00-10:15 break)
      sequence: 0,
      prepRunId: prep.id,
      autoSchedule: true,
    });
    const r2 = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-GIN-60', // Same SKU -> 0 changeover
      resourceId: 'Line 3',
      runDate: '2026-06-29',
      quantityBottles: 1200, // 30 mins -> 10:25 to 10:55
      sequence: 1,
      autoSchedule: true,
    });
    const r3 = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-GIN-420', // Format change -> 30 min -> 10:55 to 11:25 then +60m -> 12:25
      resourceId: 'Line 3',
      runDate: '2026-06-29',
      quantityBottles: 1200,
      sequence: 2,
      autoSchedule: true,
    });

    week.runs.push(prep, r1, r2, r3);
    const calc = botCalculate(db, week, [r1, r2, r3], '2026-06-29', 'Line 3');

    expect(calc[0].startAt).toBe('2026-06-29T07:00');
    expect(calc[0].finishAt).toBe('2026-06-29T10:25');
    expect(calc[0].batchRef).toBe('BATCH-01');
    expect(calc[0].pressingDate).toBe('2026-06-29');
    expect(calc[0].bbd).toBe('2026-10-12'); // 2026-06-29 + 105 days
    expect(calc[0].planningWarning).toContain('Juice not ready at start');

    expect(calc[1].changeover).toBe(0);
    expect(calc[1].startAt).toBe('2026-06-29T10:25');
    expect(calc[1].finishAt).toBe('2026-06-29T10:55');

    expect(calc[2].changeover).toBe(30);
    expect(calc[2].startAt).toBe('2026-06-29T11:25');
    expect(calc[2].finishAt).toBe('2026-06-29T12:25');
  });

  it('reorders runs, computes shift overflow, returns overflow, and moves overflow to another day/line', () => {
    const { db, week } = makeBottlingDb();
    const a = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Line 3',
      runDate: '2026-06-29',
      quantityBottles: 12000,
      sequence: 0,
      autoSchedule: true,
    });
    const b = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-ORI-60',
      resourceId: 'Line 3',
      runDate: '2026-06-29',
      quantityBottles: 12000, // pushes past 16:30
      sequence: 1,
      autoSchedule: true,
    });
    week.runs.push(a, b);
    botRecalculate(db, week);

    botMoveRun(db, week, b.id, '2026-06-29', 'Line 3', a.id);
    const movedB = week.runs.find((r) => r.id === b.id)!;
    const movedA = week.runs.find((r) => r.id === a.id)!;
    expect(movedB.sequence).toBe(0);
    expect(movedA.sequence).toBe(1);
    expect(movedA.planningWarning).toContain('Beyond shift');

    const split = botShiftSplit(db, week, movedA)!;
    expect(split.achievable).toBeGreaterThan(0);
    expect(split.remaining).toBeGreaterThan(0);
    expect(split.achievable + split.remaining).toBe(12000);

    const movedQty = botMoveOverflow(db, week, movedA.id, '2026-06-30', 'Line 4');
    expect(movedQty).toBe(split.remaining);
    const tuesdayRun = week.runs.find((r) => r.runDate === '2026-06-30')!;
    expect(tuesdayRun.quantityBottles).toBe(movedQty);
    expect(tuesdayRun.resourceId).toBe('Line 4');

    // Also test botReturnOverflow on a fresh overflow run
    const c = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Line 4',
      runDate: '2026-06-29',
      quantityBottles: 30000,
      sequence: 0,
      autoSchedule: true,
    });
    week.runs.push(c);
    botRecalculate(db, week);
    const returned = botReturnOverflow(db, week, c.id);
    expect(returned).toBeGreaterThan(0);
    const shrunkC = week.runs.find((r) => r.id === c.id)!;
    expect(shrunkC.quantityBottles).toBe(30000 - returned);
  });

  it('closes days with actuals, builds carryover queue, schedules carryover, and enforces shift overrides', () => {
    const { db, week } = makeBottlingDb();
    week.manufacturing.push(record(week, { skuCode: '01-GIN-60', quantityBottles: 5000 }));
    week.dispatch.push(
      record(week, { skuCode: '01-GIN-60', quantity: 4000, unit: 'bottles', dueAt: '2026-06-30' })
    );

    const r1 = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Line 3',
      runDate: '2026-06-29',
      quantityBottles: 5000,
      sequence: 0,
      autoSchedule: true,
    });
    week.runs.push(r1);
    botRecalculate(db, week);

    botCloseDay(week, '2026-06-29', [{ id: r1.id, quantity: 3500, finish: '2026-06-29T15:30' }]);
    expect(week.bottlingClosedDays).toContain('2026-06-29');

    const closedR1 = week.runs.find((r) => r.id === r1.id)!;
    expect(closedR1.quantityBottles).toBe(5000); // planned retained
    expect(closedR1.actualRecord?.actualQuantity).toBe(3500);

    const queue = botCarryQueue(week);
    expect(queue).toHaveLength(1);
    expect(queue[0].quantity).toBe(1500);

    expect(() => botCarrySchedule(db, week, r1.id, '2026-06-29', 'Line 3')).toThrow();
    const carry = botCarrySchedule(db, week, r1.id, '2026-06-30', 'Line 3');
    expect(carry.quantityBottles).toBe(1500);
    expect(carry.carryFrom).toBe(r1.id);
    expect(botCarryQueue(week)).toHaveLength(0);

    botSetShift(db, week, '2026-06-30', 'Line 3', { start: '08:00', end: '17:00', lead: 2 });
    const carriedAfterShift = week.runs.find((r) => r.id === carry.id)!;
    expect(carriedAfterShift.startAt).toBe('2026-06-30T08:00');
    expect(carriedAfterShift.leadOperators).toBe(2);

    const bal = bottlingBalance(week).find((x) => x.skuCode === '01-GIN-60')!;
    expect(bal.produced).toBe(3500);
    expect(bal.futurePlanned).toBe(1500);
    expect(bal.planned).toBe(5000);
    expect(bal.remaining).toBe(0);

    const disp = botDispatchReview(week, '01-GIN-60')[0];
    expect(disp.state).toBe('covered');
    expect(disp.covered).toBe(5000);

    // Backup validation passes with shifts, closed days, carryover, actuals, and upstreamRunId
    const hpp: ScheduleRun = record(week, {
      department: 'HPP' as const,
      skuCode: '01-GIN-60',
      upstreamRunId: r1.id,
      baskets: 10,
      basketsPerCycle: 2,
      cycleSeconds: 180,
      exchangeSeconds: 60,
      cleanMinutes: 15,
    });
    week.runs.push(hpp);
    expect(workload(hpp)).toBeCloseTo(((5 * 240) / 60 + 15) / 60, 4);
    expect(() => validateBackup(db)).not.toThrow();
  });

  it('generates Julian pressing batch codes (<SKU><YDDD>) and propagates them from Prep to Bottling', () => {
    expect(julianDayCode('2026-11-30')).toBe('6334');
    expect(julianDayCode('2026-01-01')).toBe('6001');
    expect(julianDayCode('2024-12-31')).toBe('4366');
    expect(skuBatchPrefix('01-BEE-60')).toBe('BEE');
    expect(skuBatchPrefix('01-VITC-420')).toBe('VITC');
    expect(formatJulianBatch('01-BEE-60', '2026-11-30T06:00')).toBe('BEE6334');

    const { db, week } = makeBottlingDb();
    const prep = record(week, {
      department: 'Prep' as const,
      skuCode: '01-GIN-60',
      startAt: '2026-06-29T05:30',
      finishAt: '2026-06-29T06:45',
    });
    const r = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Line 3',
      runDate: '2026-06-29',
      quantityBottles: 2000,
      sequence: 0,
      prepRunId: prep.id,
      autoSchedule: true,
    });
    week.runs.push(prep, r);
    botRecalculate(db, week);
    const updated = week.runs.find((x) => x.id === r.id)!;
    expect(updated.batchRef).toBe('GIN6180');
  });
});
