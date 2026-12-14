import { describe, expect, it } from 'vitest';
import { handoverReview } from '../src/domain/operations';
import { blank, createWeek, reconciliation, record, validateBackup, workload } from '../src/domain/planner';
import {
  prepBalance,
  prepBottlingReview,
  prepCalculate,
  prepCarryQueue,
  prepCarrySchedule,
  prepCloseDay,
  prepMoveOverflow,
  prepMoveRun,
  prepRecalculate,
  prepReturnOverflow,
  prepSetShift,
  prepShiftSplit,
} from '../src/domain/pressing';

function makePressingDb() {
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
        breaks: '10:00-10:15',
      },
    },
    rates: {
      'Line 3|01-GIN-60': 40,
      'Line 3|01-ORI-60': 40,
      'Line 3|01-TSGS-60': 40,
    },
    products: {
      '01-GIN-60': { fillMl: 62, claim: 'Vegan', bbdDays: 105 },
      '01-ORI-60': { fillMl: 62, claim: 'Vegan', bbdDays: 105 },
      '01-TSGS-60': { fillMl: 62, claim: 'Bovine', bbdDays: 60 },
    },
    ibcLitres: 800,
    bbdBase: 'pressing',
    validated: true,
  };
  week.pressingSettings = {
    lines: {
      'Cutting Line': {
        start: '05:30',
        end: '16:30',
        change: 15,
        nonvegan: 30,
        staff: 2,
        lead: 1,
        breaks: '10:00-10:15',
      },
      Press: {
        start: '06:00',
        end: '17:00',
        change: 15,
        nonvegan: 30,
        staff: 2,
        lead: 1,
        breaks: '10:00-10:15',
      },
    },
    rates: {
      'Cutting Line|01-GIN-60': 600,
      'Cutting Line|01-ORI-60': 600,
      'Press|01-GIN-60': 310, // 10,000 * 62ml = 620 L -> 120 mins
      'Press|01-ORI-60': 310,
      'Press|01-TSGS-60': 310,
    },
    ibcLitres: 800,
    validated: true,
  };
  return { db, week };
}

describe('pressing engine, cutting line, downstream sync, carryover, and reconciliation', () => {
  it('calculates Cutting Line and Press timings, Julian batch codes, warnings, and syncs Bottling', () => {
    const { db, week } = makePressingDb();

    const cut1 = record(week, {
      department: 'Prep' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Cutting Line',
      runDate: '2026-06-29',
      unitsPlanned: 10000, // 620L @ 600 L/h = 62 mins -> 05:30 to 06:32 (after Press 06:00 start!)
      sequence: 0,
      autoSchedule: true,
    });
    const press1 = record(week, {
      department: 'Prep' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Press',
      runDate: '2026-06-29',
      unitsPlanned: 10000, // 620L @ 310 L/h = 120 mins -> 06:00 to 08:00
      sequence: 0,
      autoSchedule: true,
    });
    const press2 = record(week, {
      department: 'Prep' as const,
      skuCode: '01-ORI-60',
      resourceId: 'Press',
      runDate: '2026-06-29',
      unitsPlanned: 15000, // 930L @ 310 L/h = 180 mins; +15m changeover 08:00->08:15; crosses 10:00-10:15 break -> 11:30
      sequence: 1,
      autoSchedule: true,
    });
    const bot1 = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Line 3',
      runDate: '2026-06-29',
      quantityBottles: 10000,
      sequence: 0,
      prepRunId: press1.id,
      autoSchedule: true,
    });

    week.runs.push(cut1, press1, press2, bot1);
    prepRecalculate(db, week);

    const calcCut = week.runs.find((r) => r.id === cut1.id)!;
    const calcPress1 = week.runs.find((r) => r.id === press1.id)!;
    const calcPress2 = week.runs.find((r) => r.id === press2.id)!;
    const calcBot1 = week.runs.find((r) => r.id === bot1.id)!;

    expect(calcCut.startAt).toBe('2026-06-29T05:30');
    expect(calcCut.finishAt).toBe('2026-06-29T06:32');
    expect(calcCut.bbd).toBeNull(); // Cutting Line does not generate BBD
    expect(calcCut.batchRef).toBe('GIN6180');

    expect(calcPress1.startAt).toBe('2026-06-29T06:00');
    expect(calcPress1.finishAt).toBe('2026-06-29T08:00');
    expect(calcPress1.juiceLitres).toBe(620);
    expect(calcPress1.ibcs).toBe(0.78);
    expect(calcPress1.batchRef).toBe('GIN6180');
    expect(calcPress1.bbd).toBe('2026-10-12');
    expect(calcPress1.planningWarning).toContain('Overlapping cutting: confirm sufficient tote bins available at press start');

    expect(calcPress2.changeover).toBe(15);
    expect(calcPress2.startAt).toBe('2026-06-29T08:15');
    expect(calcPress2.finishAt).toBe('2026-06-29T11:30'); // includes 10:00-10:15 break
    expect(calcPress2.batchRef).toBe('ORI6180');

    // Downstream Bottling batch/BBD & workload match
    expect(calcBot1.batchRef).toBe('GIN6180');
    expect(calcBot1.bbd).toBe('2026-10-12');
    expect(workload(calcPress1)).toBeCloseTo(620 / 310, 4);

    // Reconciliation and handover only count Press runs (not Cutting Line)
    expect(reconciliation(week, '01-GIN-60', 'Prep')).toBe(10000);
    const botHandover = handoverReview(week, 'Bottling').find((h) => h.skuCode === '01-GIN-60');
    expect(botHandover?.candidates).toBe(1);
    expect(botHandover?.quantity).toBe(10000);

    // Bottling readiness review marks 01-GIN-60 late because Press finishes 08:00 after Bottling starts 07:00
    expect(prepBottlingReview(week, '01-GIN-60').state).toBe('late');

    // Standalone prepCalculate returns non-vegan clean warning on Bovine SKU
    const bovine = record(week, {
      department: 'Prep' as const,
      skuCode: '01-TSGS-60',
      resourceId: 'Press',
      runDate: '2026-06-29',
      unitsPlanned: 5000,
      sequence: 2,
      autoSchedule: true,
    });
    const standalone = prepCalculate(
      db,
      week,
      [bovine, { ...calcPress2, sequence: 1 }],
      '2026-06-29',
      'Press'
    );
    expect(standalone[0].planningWarning).toContain('Non-vegan clean-down');
    expect(standalone[1].changeover).toBe(30);
  });

  it('reorders runs, computes shift overflow, returns overflow, and moves overflow to another day', () => {
    const { db, week } = makePressingDb();
    const a = record(week, {
      department: 'Prep' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Press',
      runDate: '2026-06-29',
      unitsPlanned: 25000, // 1550L -> 300m
      sequence: 0,
      autoSchedule: true,
    });
    const b = record(week, {
      department: 'Prep' as const,
      skuCode: '01-ORI-60',
      resourceId: 'Press',
      runDate: '2026-06-29',
      unitsPlanned: 35000, // pushes past 17:00
      sequence: 1,
      autoSchedule: true,
    });
    week.runs.push(a, b);
    prepRecalculate(db, week);

    prepMoveRun(db, week, b.id, '2026-06-29', 'Press', a.id);
    const movedB = week.runs.find((r) => r.id === b.id)!;
    const movedA = week.runs.find((r) => r.id === a.id)!;
    expect(movedB.sequence).toBe(0);
    expect(movedA.sequence).toBe(1);
    expect(movedA.planningWarning).toContain('Beyond shift');

    const split = prepShiftSplit(db, week, movedA)!;
    expect(split.achievable).toBeGreaterThan(0);
    expect(split.remaining).toBeGreaterThan(0);
    expect(split.achievable + split.remaining).toBe(25000);

    const movedQty = prepMoveOverflow(db, week, movedA.id, '2026-06-30', 'Press');
    expect(movedQty).toBe(split.remaining);
    const tuesdayRun = week.runs.find((r) => r.runDate === '2026-06-30')!;
    expect(tuesdayRun.unitsPlanned).toBe(movedQty);
    expect(tuesdayRun.resourceId).toBe('Press');
    expect(tuesdayRun.batchRef).toBe('GIN6181');

    // Return overflow trims run back to shift capacity
    const bigCut = record(week, {
      department: 'Prep' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Cutting Line',
      runDate: '2026-06-29',
      unitsPlanned: 120000,
      sequence: 0,
      autoSchedule: true,
    });
    week.runs.push(bigCut);
    prepRecalculate(db, week);
    const returned = prepReturnOverflow(db, week, bigCut.id);
    expect(returned).toBeGreaterThan(0);
    const shrunkCut = week.runs.find((r) => r.id === bigCut.id)!;
    expect(shrunkCut.unitsPlanned).toBe(120000 - returned);
  });

  it('closes days, schedules carryover, updates balance for Press & Cutting Line, and enforces shift overrides', () => {
    const { db, week } = makePressingDb();
    week.manufacturing.push(record(week, { skuCode: '01-GIN-60', quantityBottles: 8000 }));

    const cut = record(week, {
      department: 'Prep' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Cutting Line',
      runDate: '2026-06-29',
      unitsPlanned: 8000,
      sequence: 0,
      autoSchedule: true,
    });
    const press = record(week, {
      department: 'Prep' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Press',
      runDate: '2026-06-29',
      unitsPlanned: 8000,
      sequence: 0,
      autoSchedule: true,
    });
    week.runs.push(cut, press);
    prepRecalculate(db, week);

    prepCloseDay(week, '2026-06-29', [
      { id: cut.id, quantity: 8000, finish: '2026-06-29T06:20' },
      { id: press.id, quantity: 5500, finish: '2026-06-29T08:10' },
    ]);
    expect(week.pressingClosedDays).toContain('2026-06-29');

    const queue = prepCarryQueue(week);
    expect(queue).toHaveLength(1);
    expect(queue[0].run.id).toBe(press.id);
    expect(queue[0].quantity).toBe(2500);

    expect(() => prepCarrySchedule(db, week, press.id, '2026-06-29', 'Press')).toThrow();
    const carry = prepCarrySchedule(db, week, press.id, '2026-06-30', 'Press');
    expect(carry.unitsPlanned).toBe(2500);
    expect(carry.carryFrom).toBe(press.id);
    expect(prepCarryQueue(week)).toHaveLength(0);

    prepSetShift(db, week, '2026-06-30', 'Press', { start: '07:30', end: '17:00', lead: 2 });
    const carriedAfterShift = week.runs.find((r) => r.id === carry.id)!;
    expect(carriedAfterShift.startAt).toBe('2026-06-30T07:30');
    expect(carriedAfterShift.leadOperators).toBe(2);
    expect(carriedAfterShift.batchRef).toBe('GIN6181');

    const bal = prepBalance(db, week).find((b) => b.skuCode === '01-GIN-60')!;
    expect(bal.pressProduced).toBe(5500);
    expect(bal.pressFuturePlanned).toBe(2500);
    expect(bal.pressPlanned).toBe(8000);
    expect(bal.pressRemaining).toBe(0);
    expect(bal.cutProduced).toBe(8000);
    expect(bal.cutRemaining).toBe(0);

    expect(() => validateBackup(db)).not.toThrow();
  });
});
