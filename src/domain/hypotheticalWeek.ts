import { WORKBOOK_REFERENCE } from '../data/references';
import { botDefaults, botSettings } from './bottling';
import { applyConfig } from './configuration';
import {
  HPP_DAY,
  HPP_SCADA_SEED,
  buildHppReport,
  buildSharedHppRuns,
  defaultHppWeekState,
} from './hpp';
import { createWeek, record, validateBackup } from './planner';
import { prepDefaults, prepRecalculate } from './pressing';
import type {
  BottlingShiftOverride,
  DispatchRecord,
  EligibilityStatus,
  HppShiftWindow,
  HppWeekPlanState,
  PlanningDatabase,
  PlanningWeek,
  ScheduleRun,
} from './types';
import { clone, formatJulianBatch, uid } from './utils';

function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(isoDate + 'T00:00:00Z') + days * 86400000)
    .toISOString()
    .slice(0, 10);
}

function utcDay(isoDate: string, days: number): number {
  return Date.parse(isoDate + 'T00:00:00Z') + days * HPP_DAY;
}

interface HypotheticalDemandItem {
  skuCode: string;
  qty: number;
  status: 'Confirmed' | 'Provisional';
  comments: string;
  asm: string;
  prepDayOffset: number;
  prepStart: string;
  prepFinish: string;
}

const HYPOTHETICAL_DEMAND: HypotheticalDemandItem[] = [
  {
    skuCode: '01-BEE-60',
    qty: 10000,
    status: 'Confirmed',
    comments: 'Monday dual-line split across L3 & L4',
    asm: 'ASM-2401',
    prepDayOffset: 0,
    prepStart: '05:15',
    prepFinish: '06:45',
  },
  {
    skuCode: '01-GIN-60',
    qty: 20000,
    status: 'Confirmed',
    comments: 'Core weekly shot volume + Retail Tuesday cutoff',
    asm: 'ASM-2402',
    prepDayOffset: 0,
    prepStart: '06:45',
    prepFinish: '09:05',
  },
  {
    skuCode: '01-TSIS-60',
    qty: 15000,
    status: 'Confirmed',
    comments: 'Tesco priority dispatch Wednesday PM',
    asm: 'ASM-2403',
    prepDayOffset: 0,
    prepStart: '11:30',
    prepFinish: '14:30',
  },
  {
    skuCode: '01-TSGS-60',
    qty: 4000,
    status: 'Confirmed',
    comments: 'Bovine Collagen shot — schedule non-vegan HPP clean after',
    asm: 'ASM-2404',
    prepDayOffset: 1,
    prepStart: '11:00',
    prepFinish: '12:30',
  },
  {
    skuCode: '01-ORI-60',
    qty: 18000,
    status: 'Confirmed',
    comments: 'Wednesday L4 main run + Thursday top-up',
    asm: 'ASM-2405',
    prepDayOffset: 1,
    prepStart: '13:00',
    prepFinish: '15:15',
  },
  {
    skuCode: '01-VITC-60',
    qty: 15000,
    status: 'Confirmed',
    comments: 'Immunity 60mL split Wed/Thu on L4',
    asm: 'ASM-2406',
    prepDayOffset: 2,
    prepStart: '10:30',
    prepFinish: '12:45',
  },
  {
    skuCode: '01-RHP-250',
    qty: 20000,
    status: 'Confirmed',
    comments: 'Hydrate Pineapple 250mL across Tue/Wed on L3',
    asm: 'ASM-2407',
    prepDayOffset: 0,
    prepStart: '14:45',
    prepFinish: '17:30',
  },
  {
    skuCode: '01-RHL-250',
    qty: 8000,
    status: 'Confirmed',
    comments: 'Hydrate Lime 250mL Wed PM + Fri morning wrap-up',
    asm: 'ASM-2408',
    prepDayOffset: 2,
    prepStart: '07:00',
    prepFinish: '09:30',
  },
  {
    skuCode: '01-COL-420',
    qty: 500,
    status: 'Provisional',
    comments: 'Small vegan tail lot — blends cleanly in HPP staging',
    asm: 'ASM-2409',
    prepDayOffset: 2,
    prepStart: '09:35',
    prepFinish: '10:25',
  },
  {
    skuCode: '01-XGIN-420',
    qty: 5000,
    status: 'Confirmed',
    comments: 'Extreme Ginger 420mL split Wed L3 & Fri L3',
    asm: 'ASM-2410',
    prepDayOffset: 2,
    prepStart: '13:00',
    prepFinish: '14:05',
  },
  {
    skuCode: '01-GIN-420',
    qty: 14000,
    status: 'Confirmed',
    comments: 'Thursday flagship 420mL across L5 & L3',
    asm: 'ASM-2411',
    prepDayOffset: 3,
    prepStart: '05:15',
    prepFinish: '06:55',
  },
  {
    skuCode: '01-ORI-420',
    qty: 1000,
    status: 'Confirmed',
    comments: 'Thursday L3 short Original 420mL top-up',
    asm: 'ASM-2412',
    prepDayOffset: 3,
    prepStart: '08:00',
    prepFinish: '09:15',
  },
  {
    skuCode: '01-VITC-420',
    qty: 5000,
    status: 'Confirmed',
    comments: 'Thursday L3 afternoon Immunity 420mL',
    asm: 'ASM-2413',
    prepDayOffset: 3,
    prepStart: '09:30',
    prepFinish: '11:30',
  },
  {
    skuCode: '01-JSCD-420',
    qty: 4000,
    status: 'Confirmed',
    comments: 'JS Bovine Collagen 420mL — Thursday evening L5',
    asm: 'ASM-2414',
    prepDayOffset: 3,
    prepStart: '12:30',
    prepFinish: '14:15',
  },
  {
    skuCode: '01-RHP-750',
    qty: 6000,
    status: 'Confirmed',
    comments: 'Hydrate Pineapple 750mL full Tuesday L5 shift',
    asm: 'ASM-2415',
    prepDayOffset: 1,
    prepStart: '05:15',
    prepFinish: '06:50',
  },
  {
    skuCode: '01-RHL-750',
    qty: 6000,
    status: 'Confirmed',
    comments: 'Hydrate Lime 750mL Wednesday L5 morning',
    asm: 'ASM-2416',
    prepDayOffset: 1,
    prepStart: '15:30',
    prepFinish: '17:30',
  },
];

interface HypotheticalBottlingPlan {
  dayOffset: number;
  line: 'Line 3' | 'Line 4' | 'Line 5';
  skuCode: string;
  qty: number;
}

const HYPOTHETICAL_BOTTLING_RUNS: HypotheticalBottlingPlan[] = [
  // Monday (d0): 32,000 bottles
  { dayOffset: 0, line: 'Line 3', skuCode: '01-BEE-60', qty: 5000 },
  { dayOffset: 0, line: 'Line 3', skuCode: '01-GIN-60', qty: 10000 },
  { dayOffset: 0, line: 'Line 4', skuCode: '01-BEE-60', qty: 5000 },
  { dayOffset: 0, line: 'Line 4', skuCode: '01-GIN-60', qty: 10000 },
  { dayOffset: 0, line: 'Line 4', skuCode: '01-TSIS-60', qty: 2000 },

  // Tuesday (d1): 35,000 bottles (includes Bovine 01-TSGS-60)
  { dayOffset: 1, line: 'Line 5', skuCode: '01-RHP-750', qty: 6000 },
  { dayOffset: 1, line: 'Line 4', skuCode: '01-TSIS-60', qty: 13000 },
  { dayOffset: 1, line: 'Line 4', skuCode: '01-TSGS-60', qty: 4000 },
  { dayOffset: 1, line: 'Line 3', skuCode: '01-RHP-250', qty: 12000 },

  // Wednesday (d2): 38,000 bottles (includes 01-COL-420 500-bottle tail)
  { dayOffset: 2, line: 'Line 4', skuCode: '01-ORI-60', qty: 14000 },
  { dayOffset: 2, line: 'Line 4', skuCode: '01-VITC-60', qty: 4000 },
  { dayOffset: 2, line: 'Line 5', skuCode: '01-RHL-750', qty: 6000 },
  { dayOffset: 2, line: 'Line 5', skuCode: '01-RHL-250', qty: 3000 },
  { dayOffset: 2, line: 'Line 3', skuCode: '01-RHP-250', qty: 8000 },
  { dayOffset: 2, line: 'Line 3', skuCode: '01-COL-420', qty: 500 },
  { dayOffset: 2, line: 'Line 3', skuCode: '01-XGIN-420', qty: 2500 },

  // Thursday (d3): 39,000 bottles (includes Bovine 01-JSCD-420)
  { dayOffset: 3, line: 'Line 5', skuCode: '01-GIN-420', qty: 9000 },
  { dayOffset: 3, line: 'Line 5', skuCode: '01-JSCD-420', qty: 4000 },
  { dayOffset: 3, line: 'Line 3', skuCode: '01-GIN-420', qty: 5000 },
  { dayOffset: 3, line: 'Line 3', skuCode: '01-ORI-420', qty: 1000 },
  { dayOffset: 3, line: 'Line 3', skuCode: '01-VITC-420', qty: 5000 },
  { dayOffset: 3, line: 'Line 4', skuCode: '01-VITC-60', qty: 11000 },
  { dayOffset: 3, line: 'Line 4', skuCode: '01-ORI-60', qty: 4000 },

  // Friday (d4): 7,500 morning wrap-up bottles
  { dayOffset: 4, line: 'Line 5', skuCode: '01-RHL-250', qty: 5000 },
  { dayOffset: 4, line: 'Line 3', skuCode: '01-XGIN-420', qty: 2500 },
];

/**
 * Populates a complete, end-to-end hypothetical week (151,500 bottles across 16 SKUs)
 * spanning Goods-In, Production Requirements, Pre-prep, Prep, Bottling, HPP, Fulfilment,
 * and Daily Capacity without bypassing any calculation engine.
 */
export function buildHypotheticalWeek(
  sourceDb: PlanningDatabase,
  mondayDate: string,
  existingWeekId?: string
): PlanningWeek {
  const workDb = clone(sourceDb);
  if (!workDb.configuration.revisions.length) {
    applyConfig(
      workDb,
      WORKBOOK_REFERENCE,
      'Initial workbook planning reference; activity and rates unvalidated',
      'Release seed'
    );
  }

  workDb.weeks = workDb.weeks.filter((w) => w.mondayDate !== mondayDate);
  const week = createWeek(workDb, mondayDate);
  if (existingWeekId) {
    week.id = existingWeekId;
    workDb.active = existingWeekId;
  }

  week.weekComments =
    'Hypothetical scenario: 151,500 bottles across 16 SKUs (60mL, 250mL, 420mL, 750mL) with Tesco Retail priorities, Vegan & Bovine collagen sequences, a minor ginger stock shortfall, and full Bottling -> HPP -> Fulfilment links.';

  // 1. Configure validated Bottling line settings & shift overrides for busy Wed/Thu runs
  const baseBottling = botDefaults();
  for (const line of Object.values(baseBottling.lines)) {
    line.start = '07:00';
    line.end = '16:30';
    line.change = 15;
    line.nonvegan = 45;
    line.format = 30;
    line.staff = 3;
    line.lead = 1;
    line.breaks = '10:00-10:15, 13:00-13:30';
  }
  baseBottling.bbdBase = 'pressing';
  baseBottling.validated = true;
  week.bottlingSettings = baseBottling;

  const shifts: Record<string, Record<string, BottlingShiftOverride>> = {
    [addDays(mondayDate, 2)]: {
      'Line 3': { start: '07:00', end: '17:30', lead: 1 },
      'Line 5': { start: '07:00', end: '18:00', lead: 1 },
    },
    [addDays(mondayDate, 3)]: {
      'Line 3': { start: '07:00', end: '18:30', lead: 1 },
      'Line 5': { start: '07:00', end: '19:30', lead: 1 },
    },
    [addDays(mondayDate, 4)]: {
      'Line 3': { start: '07:00', end: '13:00', lead: 1 },
      'Line 5': { start: '07:00', end: '13:00', lead: 1 },
    },
  };
  week.bottlingShifts = shifts;

  // 2. Manufacturing requirements & Dispatch commitments
  for (const item of HYPOTHETICAL_DEMAND) {
    week.manufacturing.push(
      record(week, {
        skuCode: item.skuCode,
        quantityBottles: item.qty,
        confirmationStatus: item.status,
        comments: item.comments,
        demoSample: true,
      })
    );
  }

  const dispatchSpecs: Array<{
    skuCode: string;
    quantity: number;
    dayOffset: number;
    time: string;
    priority: 'High' | 'Normal';
    channel: string;
  }> = [
    { skuCode: '01-GIN-60', quantity: 15000, dayOffset: 1, time: '17:00', priority: 'High', channel: 'Retail' },
    { skuCode: '01-TSIS-60', quantity: 15000, dayOffset: 2, time: '16:30', priority: 'High', channel: 'Retail' },
    { skuCode: '01-RHP-750', quantity: 6000, dayOffset: 2, time: '17:30', priority: 'Normal', channel: 'Retail' },
    { skuCode: '01-ORI-60', quantity: 12000, dayOffset: 3, time: '17:00', priority: 'Normal', channel: 'E-commerce' },
    { skuCode: '01-GIN-420', quantity: 10000, dayOffset: 4, time: '16:00', priority: 'High', channel: 'Retail' },
    { skuCode: '01-JSCD-420', quantity: 4000, dayOffset: 4, time: '16:00', priority: 'Normal', channel: 'Retail' },
  ];

  for (const d of dispatchSpecs) {
    const rec: Omit<DispatchRecord, 'id' | 'weekId' | 'revision' | 'modifiedAt' | 'modifiedBy'> = {
      skuCode: d.skuCode,
      quantity: d.quantity,
      unit: 'bottles',
      dueAt: `${addDays(mondayDate, d.dayOffset)}T${d.time}`,
      priority: d.priority,
      channel: d.channel,
      source: 'Supply Chain grid',
      demoSample: true,
    };
    week.dispatch.push(record(week, rec));
  }

  // 3. Raw Materials (Pre-prep) & Goods-In Dated Stock Snapshot (with 25kg Ginger shortfall)
  const materialLines: Array<{
    code: string;
    reqQty: number;
    countedQty: number;
    unit: string;
    batch: string;
    bbdOffset: number;
    eligibility: EligibilityStatus;
    requiredDay: number;
  }> = [
    { code: 'RM-TURM-RAW', reqQty: 620, countedQty: 680, unit: 'kg', batch: 'TUR-912', bbdOffset: 14, eligibility: 'Eligible', requiredDay: 0 },
    { code: 'RM-GING-RAW', reqQty: 265, countedQty: 240, unit: 'kg', batch: 'GIN-884', bbdOffset: 12, eligibility: 'Eligible', requiredDay: 0 },
    { code: 'RM-BEET-ORG', reqQty: 180, countedQty: 210, unit: 'kg', batch: 'BEE-411', bbdOffset: 18, eligibility: 'Eligible', requiredDay: 0 },
    { code: 'RM-PINE-CONC', reqQty: 420, countedQty: 480, unit: 'litres', batch: 'PIN-509', bbdOffset: 45, eligibility: 'Eligible', requiredDay: 1 },
    { code: 'RM-LIME-CONC', reqQty: 310, countedQty: 350, unit: 'litres', batch: 'LIM-318', bbdOffset: 45, eligibility: 'Eligible', requiredDay: 1 },
    { code: 'RM-COLL-BOV', reqQty: 45, countedQty: 60, unit: 'kg', batch: 'BOV-204', bbdOffset: 180, eligibility: 'Eligible', requiredDay: 1 },
    { code: 'PKG-BTL-60', reqQty: 82000, countedQty: 95000, unit: 'units', batch: 'B60-771', bbdOffset: 365, eligibility: 'Eligible', requiredDay: 0 },
    { code: 'PKG-BTL-250', reqQty: 28000, countedQty: 32000, unit: 'units', batch: 'B250-772', bbdOffset: 365, eligibility: 'Eligible', requiredDay: 1 },
    { code: 'PKG-BTL-420', reqQty: 29500, countedQty: 34000, unit: 'units', batch: 'B420-773', bbdOffset: 365, eligibility: 'Eligible', requiredDay: 2 },
    { code: 'PKG-BTL-750', reqQty: 12000, countedQty: 14000, unit: 'units', batch: 'B750-774', bbdOffset: 365, eligibility: 'Eligible', requiredDay: 1 },
  ];

  for (const m of materialLines) {
    week.materials.push(
      record(week, {
        materialCode: m.code,
        quantity: m.reqQty,
        unit: m.unit,
        requiredBy: `${addDays(mondayDate, m.requiredDay)}T06:00`,
      })
    );
  }

  const snapshotDate = addDays(mondayDate, -3); // Prior Friday count
  week.snapshots.push(
    record(week, {
      countedAt: snapshotDate,
      source: 'Friday WMS Stock Count (Sample)',
      completenessStatus: 'Confirmed',
      importedAt: new Date().toISOString(),
      lines: materialLines.map((m) => ({
        id: uid(),
        materialCode: m.code,
        batch: m.batch,
        bestBefore: addDays(mondayDate, m.bbdOffset),
        quantity: m.countedQty,
        unit: m.unit,
        eligibility: m.eligibility,
      })),
    })
  );

  // 4. Opening balances
  week.opening.push(
    record(week, {
      itemCode: '01-ORI-60',
      stage: 'Prep' as const,
      quantity: 1600,
      unit: 'bottles',
      batchRef: formatJulianBatch('01-ORI-60', snapshotDate) || 'ORI0000',
      availableAt: `${mondayDate}T06:00`,
      eligibility: 'Eligible',
    }),
    record(week, {
      itemCode: '01-TSIS-60',
      stage: 'Bottling' as const,
      quantity: 2200,
      unit: 'bottles',
      batchRef: formatJulianBatch('01-TSIS-60', snapshotDate) || 'TSIS0000',
      availableAt: `${mondayDate}T07:00`,
      eligibility: 'Eligible',
    })
  );

  // 5. Pre-prep runs
  const prePrepSpecs = [
    { activity: 'Washing', material: 'RM-TURM-RAW', eq: 'Prep Wash Bay 1', inQty: 320, outQty: 300, day: 0, start: '05:30', end: '07:45' },
    { activity: 'Chopping', material: 'RM-GING-RAW', eq: 'Chopper Line', inQty: 140, outQty: 132, day: 0, start: '08:00', end: '10:00' },
    { activity: 'RF defrost', material: 'RM-PINE-CONC', eq: 'RF Defrost Unit', inQty: 420, outQty: 420, day: 1, start: '05:30', end: '08:00' },
    { activity: 'Washing', material: 'RM-TURM-RAW', eq: 'Prep Wash Bay 1', inQty: 300, outQty: 282, day: 1, start: '08:30', end: '10:30' },
    { activity: 'Deboxing', material: 'RM-LIME-CONC', eq: 'Prep Staging', inQty: 310, outQty: 310, day: 2, start: '06:00', end: '08:15' },
  ];

  for (const pp of prePrepSpecs) {
    const d = addDays(mondayDate, pp.day);
    week.runs.push(
      record(week, {
        department: 'Pre-prep' as const,
        activityType: pp.activity,
        materialCode: pp.material,
        resourceId: pp.eq,
        inputQuantity: pp.inQty,
        outputQuantity: pp.outQty,
        unit: 'kg',
        requiredBy: `${d}T${pp.end}`,
        runDate: d,
        startAt: `${d}T${pp.start}`,
        finishAt: `${d}T${pp.end}`,
        status: 'Planned' as const,
      })
    );
  }

  // 6. Prep (Cutting Line & Press) — configured rates/shifts, auto-scheduled Cutting Line before Press
  const prodSettings = botSettings(workDb, week).products;
  const basePressing = prepDefaults();
  basePressing.lines['Cutting Line'] = {
    start: '05:00',
    end: '16:30',
    change: 15,
    nonvegan: 30,
    staff: 2,
    lead: 1,
    breaks: '09:30-09:45, 12:30-13:00',
  };
  basePressing.lines.Press = {
    start: '05:30',
    end: '17:30',
    change: 15,
    nonvegan: 30,
    staff: 2,
    lead: 1,
    breaks: '10:00-10:15, 13:00-13:30',
  };
  const samplePressRates: Record<string, number> = {
    '01-BEE-60': 420,
    '01-GIN-60': 580,
    '01-TSIS-60': 380,
    '01-TSGS-60': 310,
    '01-ORI-60': 808.62,
    '01-VITC-60': 815.37,
    '01-RHP-250': 2100,
    '01-RHL-250': 1400,
    '01-COL-420': 260,
    '01-XGIN-420': 1150,
    '01-GIN-420': 2400,
    '01-ORI-420': 900,
    '01-VITC-420': 1350,
    '01-JSCD-420': 1100,
    '01-RHP-750': 2950,
    '01-RHL-750': 2400,
  };
  for (const [sku, rate] of Object.entries(samplePressRates)) {
    basePressing.rates[`Press|${sku}`] = rate;
    basePressing.rates[`Cutting Line|${sku}`] = Math.round(rate * 1.15);
  }
  basePressing.validated = true;
  week.pressingSettings = basePressing;

  const prepBySku = new Map<string, ScheduleRun>();
  const prepCutSeq = new Map<string, number>();
  const prepPressSeq = new Map<string, number>();

  HYPOTHETICAL_DEMAND.slice()
    .sort(
      (a, b) =>
        a.prepDayOffset - b.prepDayOffset || a.prepStart.localeCompare(b.prepStart)
    )
    .forEach((item) => {
      const info = prodSettings[item.skuCode];
      const pressDay = addDays(mondayDate, item.prepDayOffset);
      const batchRef = formatJulianBatch(item.skuCode, pressDay) || item.skuCode;
      const cutSeq = prepCutSeq.get(pressDay) ?? 0;
      prepCutSeq.set(pressDay, cutSeq + 1);
      const pressSeq = prepPressSeq.get(pressDay) ?? 0;
      prepPressSeq.set(pressDay, pressSeq + 1);

      week.runs.push(
        record(week, {
          department: 'Prep' as const,
          skuCode: item.skuCode,
          batchRef,
          asm: item.asm,
          linkedTo: 'Pressing prep',
          claim: info?.claim ?? 'Vegan',
          resourceId: 'Cutting Line',
          unitsPlanned: item.qty,
          runDate: pressDay,
          sequence: cutSeq,
          autoSchedule: true,
          status: 'Planned' as const,
        })
      );

      const pressRun = record(week, {
        department: 'Prep' as const,
        skuCode: item.skuCode,
        batchRef,
        asm: item.asm,
        linkedTo: 'Weekly schedule',
        claim: info?.claim ?? 'Vegan',
        resourceId: 'Press',
        unitsPlanned: item.qty,
        runDate: pressDay,
        sequence: pressSeq,
        autoSchedule: true,
        status: 'Planned' as const,
      });
      week.runs.push(pressRun);
      prepBySku.set(item.skuCode, pressRun);
    });

  // 7. Bottling runs (sequence computed per day & line, recalculated via prepRecalculate -> botRecalculate)
  const seqMap = new Map<string, number>();
  for (const plan of HYPOTHETICAL_BOTTLING_RUNS) {
    const dayStr = addDays(mondayDate, plan.dayOffset);
    const key = `${dayStr}|${plan.line}`;
    const seq = seqMap.get(key) ?? 0;
    seqMap.set(key, seq + 1);
    const prep = prepBySku.get(plan.skuCode);

    week.runs.push(
      record(week, {
        department: 'Bottling' as const,
        skuCode: plan.skuCode,
        resourceId: plan.line,
        runDate: dayStr,
        quantityBottles: plan.qty,
        prepRunId: prep?.id ?? null,
        sequence: seq,
        autoSchedule: true,
        status: 'Draft' as const,
      })
    );
  }

  prepRecalculate(workDb, week);

  // 8. HPP Workboard state (Shared Bottling Plan + SKU Vegan-first ordering + realistic shifts/breaks)
  const baseHpp = defaultHppWeekState();
  const hppDays = Array.from({ length: 7 }, (_, i) => utcDay(mondayDate, i));
  const hppShifts: [number, HppShiftWindow | null][] = hppDays.map((dayMs, idx) => {
    if (idx >= 5) return [dayMs, null];
    return [dayMs, { start: 7 * 60, end: 17 * 60, startupMin: 60, endCleanMin: 120 }];
  });

  const hppState: HppWeekPlanState = {
    ...baseHpp,
    sourceMode: 'shared',
    paste: HPP_SCADA_SEED.examplePaste,
    prioritySkus: ['01-TSIS-60', '01-GIN-60'],
    settings: {
      ...baseHpp.settings,
      order: 'sku',
      days: hppDays,
      shiftStart: 7 * 60,
      shiftEnd: 17 * 60,
      startupMin: 60,
      endCleanMin: 120,
      clean: 120,
    },
    shifts: hppShifts,
    blocks: [{ day: null, type: 'break', start: 12 * 60 + 30, end: 13 * 60 }],
    overrides: [],
    selectedDay: hppDays[0],
    interval: 30,
  };
  week.hppPlan = hppState;

  const hppReport = buildHppReport(workDb, week, hppState);
  const sharedHppRuns = buildSharedHppRuns(week, hppReport);
  week.runs.push(...sharedHppRuns);

  // 9. Fulfilment packing runs linked upstream to HPP runs
  const hppBySku = new Map<string, ScheduleRun[]>();
  for (const hr of sharedHppRuns) {
    if (!hr.skuCode) continue;
    const list = hppBySku.get(hr.skuCode) || [];
    list.push(hr);
    hppBySku.set(hr.skuCode, list);
  }

  const fulfilmentSpecs: Array<{
    skuCode: string;
    qty: number;
    dayOffset: number;
    line: 'Pack Line A' | 'Pack Line B';
    channel: 'Retail' | 'E-commerce';
    orderRef: string;
    packRate: number;
    startTime: string;
    dispatchTime: string;
  }> = [
    { skuCode: '01-BEE-60', qty: 10000, dayOffset: 1, line: 'Pack Line A', channel: 'Retail', orderRef: 'ORD-7011', packRate: 2500, startTime: '08:00', dispatchTime: '17:00' },
    { skuCode: '01-GIN-60', qty: 20000, dayOffset: 1, line: 'Pack Line A', channel: 'Retail', orderRef: 'ORD-7012', packRate: 2500, startTime: '12:00', dispatchTime: '17:00' },
    { skuCode: '01-TSIS-60', qty: 15000, dayOffset: 2, line: 'Pack Line A', channel: 'Retail', orderRef: 'TSC-4401', packRate: 2500, startTime: '08:00', dispatchTime: '16:30' },
    { skuCode: '01-RHP-750', qty: 6000, dayOffset: 2, line: 'Pack Line B', channel: 'Retail', orderRef: 'ORD-7015', packRate: 1200, startTime: '08:00', dispatchTime: '17:30' },
    { skuCode: '01-TSGS-60', qty: 4000, dayOffset: 2, line: 'Pack Line B', channel: 'Retail', orderRef: 'TSC-4402', packRate: 2000, startTime: '13:30', dispatchTime: '17:30' },
    { skuCode: '01-RHP-250', qty: 20000, dayOffset: 3, line: 'Pack Line A', channel: 'Retail', orderRef: 'ORD-7018', packRate: 2200, startTime: '07:30', dispatchTime: '17:00' },
    { skuCode: '01-ORI-60', qty: 18000, dayOffset: 3, line: 'Pack Line B', channel: 'E-commerce', orderRef: 'ECOM-901', packRate: 2400, startTime: '08:00', dispatchTime: '17:00' },
    { skuCode: '01-VITC-60', qty: 15000, dayOffset: 4, line: 'Pack Line B', channel: 'E-commerce', orderRef: 'ECOM-902', packRate: 2400, startTime: '07:30', dispatchTime: '16:00' },
    { skuCode: '01-GIN-420', qty: 14000, dayOffset: 4, line: 'Pack Line A', channel: 'Retail', orderRef: 'ORD-7022', packRate: 1800, startTime: '08:00', dispatchTime: '16:00' },
    { skuCode: '01-JSCD-420', qty: 4000, dayOffset: 4, line: 'Pack Line A', channel: 'Retail', orderRef: 'ORD-7025', packRate: 1600, startTime: '16:00', dispatchTime: '18:30' },
  ];

  // Adjust Pack Line A/B sequentially without overlap where same day+line
  const packCursor = new Map<string, number>();
  for (const f of fulfilmentSpecs) {
    const dayStr = addDays(mondayDate, f.dayOffset);
    const key = `${dayStr}|${f.line}`;
    const [sh, sm] = f.startTime.split(':').map(Number);
    const startMin = Math.max(packCursor.get(key) ?? 0, sh * 60 + sm);
    const durMin = Math.ceil((f.qty / f.packRate) * 60);
    const endMin = Math.min(23 * 60 + 45, startMin + durMin);
    packCursor.set(key, endMin + 15);

    const fmtHm = (m: number) =>
      `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const linkedHpp = hppBySku.get(f.skuCode)?.[0];
    const perCase = f.skuCode.endsWith('-60') || f.skuCode.endsWith('-250') ? 12 : 6;
    const cases = Math.ceil(f.qty / perCase);

    week.runs.push(
      record(week, {
        department: 'Fulfilment' as const,
        skuCode: f.skuCode,
        batchRef: prepBySku.get(f.skuCode)?.batchRef ?? null,
        resourceId: f.line,
        orderRef: f.orderRef,
        channel: f.channel,
        quantityBottles: f.qty,
        cases,
        pallets: Math.max(1, Math.ceil(cases / 80)),
        packRate: f.packRate,
        upstreamRunId: linkedHpp?.id ?? null,
        runDate: dayStr,
        startAt: `${dayStr}T${fmtHm(startMin)}`,
        finishAt: `${dayStr}T${fmtHm(endMin)}`,
        dispatchAt: `${dayStr}T${f.dispatchTime}`,
        eligibility: 'Eligible' as const,
        status: 'Planned' as const,
      })
    );
  }

  // 10. Capacity week settings across all active resources (Mon–Fri)
  const capacitySpecs: Array<{
    resourceId: string;
    department: 'Pre-prep' | 'Prep' | 'Bottling' | 'HPP' | 'Fulfilment';
    days: number[];
    avail: number;
    down: number;
  }> = [
    { resourceId: 'Prep Wash Bay 1', department: 'Pre-prep', days: [0, 1], avail: 8, down: 0.5 },
    { resourceId: 'Cutting Line', department: 'Prep', days: [0, 1, 2, 3], avail: 11.5, down: 0.5 },
    { resourceId: 'Press', department: 'Prep', days: [0, 1, 2, 3], avail: 12, down: 0.5 },
    { resourceId: 'Line 3', department: 'Bottling', days: [0, 1, 2, 3], avail: 9.5, down: 0.5 },
    { resourceId: 'Line 4', department: 'Bottling', days: [0, 1, 2, 3], avail: 9.5, down: 0.5 },
    { resourceId: 'Line 5', department: 'Bottling', days: [1, 2, 3], avail: 10.5, down: 0.5 },
    { resourceId: 'Line 3', department: 'Bottling', days: [4], avail: 6, down: 0 },
    { resourceId: 'Line 5', department: 'Bottling', days: [4], avail: 6, down: 0 },
    { resourceId: 'HPP', department: 'HPP', days: [0, 1, 2, 3, 4], avail: 10, down: 0.5 },
    { resourceId: 'Pack Line A', department: 'Fulfilment', days: [1, 2, 3, 4], avail: 10, down: 0.5 },
    { resourceId: 'Pack Line B', department: 'Fulfilment', days: [2, 3, 4], avail: 9, down: 0 },
  ];

  for (const cap of capacitySpecs) {
    for (const d of cap.days) {
      week.settings.push(
        record(week, {
          resourceId: cap.resourceId,
          department: cap.department,
          date: addDays(mondayDate, d),
          availableHours: cap.avail,
          downtimeHours: cap.down,
          source: 'Hypothetical week shift plan',
        })
      );
    }
  }

  week.events.push({
    recordId: week.id,
    oldValue: null,
    newValue: { scenario: 'Hypothetical sample week', mondayDate, bottles: 151500 },
    reason: 'Loaded hypothetical week scenario',
    timestamp: new Date().toISOString(),
  });

  // Final validation guard against the whole DB
  validateBackup(workDb);
  return week;
}

/**
 * Seeds a hypothetical week into `db` in place (used for fresh local startup).
 */
export function seedHypotheticalWeek(db: PlanningDatabase, mondayDate: string): PlanningWeek {
  if (!db.configuration.revisions.length) {
    applyConfig(
      db,
      WORKBOOK_REFERENCE,
      'Initial workbook planning reference; activity and rates unvalidated',
      'Release seed'
    );
  }
  const existing = db.weeks.find((w) => w.mondayDate === mondayDate);
  const week = buildHypotheticalWeek(db, mondayDate, existing?.id);
  const idx = db.weeks.findIndex((w) => w.mondayDate === mondayDate);
  if (idx >= 0) {
    db.weeks[idx] = week;
  } else {
    db.weeks.push(week);
  }
  db.active = week.id;
  return week;
}
