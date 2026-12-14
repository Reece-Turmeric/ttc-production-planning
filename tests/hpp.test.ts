import { describe, expect, it } from 'vitest';
import {
  HPP_MIN,
  HPP_SCADA_SEED,
  buildHppModel,
  buildHppReport,
  buildSharedHppRuns,
  defaultHppSettings,
  defaultHppWeekState,
  hppCarryoverFor,
  hppDayOf,
  hppDolavCompletions,
  hppMachineMinutes,
  hppResolvedShift,
  hppStagingQueue,
  readHppPastePlan,
  readHppSharedBottlingPlan,
  scheduleHpp,
  type HppRuntimeConfig,
} from '../src/domain/hpp';
import { buildHppWorkbookSheets, buildHppXlsxBytes, buildSafeCsv } from '../src/domain/hppExport';
import { blank, createWeek, record, validateBackup } from '../src/domain/planner';

describe('HPP Workboard engine', () => {
  it('parses the 14 Dec Excel paste into expected daily volumes and claims', () => {
    const parsed = readHppPastePlan(HPP_SCADA_SEED.examplePaste);
    expect(parsed.omitted).toHaveLength(0);
    expect(parsed.runs).toHaveLength(24);

    const totalQty = parsed.runs.reduce((sum, r) => sum + r.qty, 0);
    expect(totalQty).toBe(172500);

    const mon = Date.UTC(2026, 11, 14);
    const monQty = parsed.runs.filter((r) => r.day === mon).reduce((s, r) => s + r.qty, 0);
    expect(monQty).toBe(32000);

    const bovine = parsed.runs.find((r) => r.sku === '01-JSCD-420')!;
    expect(bovine.kind).toBe('nonvegan');

    const zeroClaim = parsed.runs.find((r) => r.sku === '01-JSID-420')!;
    expect(zeroClaim.kind).toBe('vegan');
  });

  it('bridges shared Bottling runs, closed-day actuals, and missing BPM overrides', () => {
    const db = blank();
    const week = createWeek(db, '2026-12-14');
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
          breaks: '',
        },
      },
      rates: { 'Line 3|01-GIN-60': 40 },
      products: {
        '01-GIN-60': { fillMl: 62, claim: 'Vegan', bbdDays: 105 },
        '01-TSGS-60': { fillMl: 62, claim: 'Bovine', bbdDays: 60 },
      },
      ibcLitres: 800,
      bbdBase: 'pressing',
      validated: true,
    };

    const r1 = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-GIN-60',
      resourceId: 'Line 3',
      runDate: '2026-12-14',
      startAt: '2026-12-14T08:00',
      finishAt: '2026-12-14T10:05',
      quantityBottles: 5000,
      actualRecord: {
        id: 'act-r1',
        weekId: week.id,
        runId: 'r1',
        unit: 'bottles' as const,
        source: 'Closed',
        actualQuantity: 4200,
        actualFinish: '2026-12-14T09:45',
      },
    });
    const r2 = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-TSGS-60',
      resourceId: 'Line 3',
      runDate: '2026-12-14',
      startAt: '2026-12-14T11:00',
      finishAt: '2026-12-14T12:00',
      quantityBottles: 2400,
      bpm: null, // missing BPM -> omitted unless overridden
    });
    const rBlocked = record(week, {
      department: 'Bottling' as const,
      skuCode: '01-ORI-60',
      resourceId: 'Line 3',
      runDate: '2026-12-14',
      startAt: '2026-12-14T13:00',
      quantityBottles: 3000,
      status: 'Blocked' as const,
    });
    week.runs.push(r1, r2, rBlocked);

    const initial = readHppSharedBottlingPlan(db, week);
    expect(initial.runs).toHaveLength(1);
    expect(initial.runs[0].qty).toBe(4200);
    expect(initial.runs[0].sourceRunId).toBe(r1.id);
    expect(initial.omitted).toHaveLength(1);
    expect(initial.omitted[0].missingBpm).toBe(true);

    const resolved = readHppSharedBottlingPlan(
      db,
      week,
      new Map([[initial.omitted[0].row, { bpm: 38 }]])
    );
    expect(resolved.omitted).toHaveLength(0);
    expect(resolved.runs).toHaveLength(2);
    expect(resolved.runs[1].kind).toBe('nonvegan');
  });

  it('enforces 1h start-up, 2h end clean, per-day shift overrides, and non-carryover 2h CIP blocks', () => {
    const mon = Date.UTC(2026, 11, 14);
    const tue = Date.UTC(2026, 11, 15);
    const base = defaultHppSettings();
    expect(base.startupMin).toBe(60);
    expect(base.endCleanMin).toBe(120);
    expect(base.clean).toBe(120);

    const cfg: HppRuntimeConfig = {
      ...base,
      order: 'sku',
      shifts: new Map([
        [mon, { start: 7 * 60, end: 17 * 60 }], // default 60m start-up (08:00), 120m end clean (15:00) -> 420m net
        [tue, { start: 6 * 60, end: 16 * 60, startupMin: 30, endCleanMin: 60 }], // custom per-day override -> 510m net
      ]),
      blocks: [],
      prioritySkus: [],
    };

    const resolvedMon = hppResolvedShift(mon, cfg)!;
    expect(resolvedMon.prodStart).toBe(8 * 60);
    expect(resolvedMon.prodEnd).toBe(15 * 60);
    expect(hppMachineMinutes(mon, cfg)).toBe(420);

    const resolvedTue = hppResolvedShift(tue, cfg)!;
    expect(resolvedTue.prodStart).toBe(6 * 60 + 30);
    expect(resolvedTue.prodEnd).toBe(15 * 60);
    expect(hppMachineMinutes(tue, cfg)).toBe(510);

    const runs = [
      {
        row: 1,
        day: mon,
        line: 'Line 3',
        sku: '01-GIN-420',
        qty: 1600,
        bpm: 20,
        size: 420 as const,
        startAt: mon + 7 * 60 * HPP_MIN,
        finishAt: null,
        claim: 'Vegan',
        kind: 'vegan' as const,
        batch: 'B1',
        pressing: null,
        priority: 9999,
      },
      {
        row: 2,
        day: mon,
        line: 'Line 4',
        sku: '01-TSGS-60',
        qty: 3000,
        bpm: 40,
        size: 60 as const,
        startAt: mon + 7 * 60 * HPP_MIN,
        finishAt: null,
        claim: 'Bovine',
        kind: 'nonvegan' as const,
        batch: 'B2',
        pressing: null,
        priority: 9999,
      },
    ];

    const model = buildHppModel(runs, cfg);
    expect(model.dolavs.length).toBeGreaterThan(2);

    const timed = scheduleHpp(model, cfg);
    expect(timed.cleanOutstanding).toBe(false);
    expect(timed.scheduled.length).toBe(model.jobs.length);
    // All Monday production begins at or after 08:00 (after 1h start-up) and finishes by 15:00 (before 2h end clean)
    for (const job of timed.scheduled) {
      expect(job.start!).toBeGreaterThanOrEqual(mon + 8 * 60 * HPP_MIN);
      expect(job.end!).toBeLessThanOrEqual(mon + 15 * 60 * HPP_MIN);
    }

    // Vegan cycles precede non-vegan cycles on Monday
    const firstNonVeganIdx = timed.scheduled.findIndex((j) => j.run.kind === 'nonvegan');
    const lastVeganIdx = [...timed.scheduled].reverse().findIndex((j) => j.run.kind === 'vegan');
    expect(lastVeganIdx).toBeGreaterThanOrEqual(0);
    expect(firstNonVeganIdx).toBeGreaterThan(timed.scheduled.length - 1 - lastVeganIdx);

    // Non-vegan CIP block is 120 minutes, same day, never carried over
    expect(timed.cleans).toHaveLength(1);
    expect(timed.cleans[0].carriedOver).toBe(false);
    expect(timed.cleans[0].insideProd).toBe(false);
    expect(timed.cleans[0].end - timed.cleans[0].start).toBe(120 * HPP_MIN);
    expect(timed.cleans[0].start).toBe(mon + 15 * 60 * HPP_MIN);
    expect(timed.cleans[0].end).toBe(mon + 17 * 60 * HPP_MIN);

    // Even if endCleanMin on Tuesday is edited to 0, non-vegan CIP still completes 2h same-shift before shift close
    const tueRuns = runs.map((r) => ({ ...r, day: tue, startAt: tue + 7 * 60 * HPP_MIN }));
    const tueCfg: HppRuntimeConfig = {
      ...cfg,
      shifts: new Map([[tue, { start: 7 * 60, end: 17 * 60, startupMin: 60, endCleanMin: 0 }]]),
    };
    const tueScheduled = scheduleHpp(buildHppModel(tueRuns, tueCfg), tueCfg);
    expect(tueScheduled.cleans).toHaveLength(1);
    expect(tueScheduled.cleans[0].insideProd).toBe(true);
    expect(tueScheduled.cleans[0].end).toBeLessThanOrEqual(tue + 17 * 60 * HPP_MIN);
    const nonVeganTue = tueScheduled.scheduled.filter((j) => j.run.kind === 'nonvegan');
    expect(Math.max(...nonVeganTue.map((j) => j.end!))).toBeLessThanOrEqual(tue + 15 * 60 * HPP_MIN);

    const queue = hppStagingQueue(model.dolavs, timed.scheduled, mon, 60);
    expect(queue.peak).toBeGreaterThan(0);

    const completed = hppDolavCompletions(timed.scheduled);
    const carry = hppCarryoverFor(mon, model.dolavs, completed);
    expect(carry.incoming).toHaveLength(0);
  });

  it('builds shared HPP runs and exports valid CSV/XLSX workbooks', () => {
    const db = blank();
    const week = createWeek(db, '2026-12-14');
    week.hppPlan = {
      ...defaultHppWeekState(),
      sourceMode: 'paste',
      paste: HPP_SCADA_SEED.examplePaste,
      settings: { ...defaultHppWeekState().settings, order: 'fifo' },
    };
    const report = buildHppReport(db, week, week.hppPlan);
    expect(report.runs.length).toBe(24);
    expect(report.cleanOutstanding).toBe(false);
    expect(report.cleans.every((c) => !c.carriedOver && c.end - c.start === 120 * HPP_MIN)).toBe(true);

    const hppRuns = buildSharedHppRuns(week, report);
    expect(hppRuns.length).toBeGreaterThan(0);
    expect(hppRuns.every((r) => r.department === 'HPP')).toBe(true);
    week.runs.push(...hppRuns);
    expect(() => validateBackup(db)).not.toThrow();

    const sheets = buildHppWorkbookSheets(report, 30);
    expect(sheets.map((s) => s.name)).toEqual([
      'Start Here',
      'Operator Plan',
      'HPP Weekly Plan',
      'Dolav Arrivals',
      'Arrival Intervals',
      'HPP Hours',
      'Cycle Detail',
      'Cycle Loads',
      'Open Workload',
      'SCADA Settings',
    ]);

    const zipParts = buildHppXlsxBytes(report, 30);
    expect(zipParts[0][0]).toBe(0x50);
    expect(zipParts[0][1]).toBe(0x4b);
    expect(zipParts[0][2]).toBe(0x03);
    expect(zipParts[0][3]).toBe(0x04);

    const csv = buildSafeCsv(['Formula', 'Num'], [['=SUM(A1:B1)', 42]]);
    expect(csv).toContain("\"'=SUM(A1:B1)\"");
    expect(hppDayOf(Date.UTC(2026, 11, 14, 15, 30))).toBe(Date.UTC(2026, 11, 14));
  });
});
