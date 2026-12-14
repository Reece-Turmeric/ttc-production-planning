import { botDate, botSettings } from './bottling';
import { record } from './planner';
import type {
  HppClaimKind,
  HppConfigSnapshot,
  HppOrderMode,
  HppPlannedBlock,
  HppRunOverride,
  HppShiftWindow,
  HppSize,
  HppWeekPlanState,
  PlanningDatabase,
  PlanningWeek,
  ScheduleRun,
} from './types';

export const HPP_MIN = 60_000;
export const HPP_DAY = 24 * 60 * HPP_MIN;
export const HPP_SIZES: readonly HppSize[] = [60, 250, 420, 750];

export const hppDayOf = (t: number): number => Math.floor(t / HPP_DAY) * HPP_DAY;
export const hppWeekStart = (day: number): number => day - ((new Date(day).getUTCDay() + 6) % 7) * HPP_DAY;

export interface HppScadaStat {
  groups: number;
  ratio: number;
  dolav: number;
}

export const HPP_SCADA_SEED = {
  stats: {
    60: { groups: 161, ratio: 551.3, dolav: 4444 },
    250: { groups: 16, ratio: 145.3, dolav: 1197 },
    420: { groups: 321, ratio: 95.6, dolav: 767 },
    750: { groups: 18, ratio: 59.2, dolav: 464 },
  } satisfies Record<HppSize, HppScadaStat>,
  timing: {
    cycles: 1915,
    batchSeconds: 377,
    paceSeconds: 438,
    gaps: 1524,
    basketsPerCycle: 5,
  },
  basisText:
    'SCADA from 25 May to 8 Dec 2026. For each size, matching product and quantity entries across adjacent successful feeder cycles were grouped as inferred dolavs. The bottle total is counted once per group and divided by the total basket rows in those groups. Defaults use matching groups of exactly eight basket rows as a proxy for full dolavs. Bottles per dolav is the median logged quantity in those groups. Bottles per basket uses the sum of those quantities divided by the total basket rows. SCADA has no unique dolav ID, so consecutive equal-quantity dolavs can be difficult to distinguish. Median reported high-pressure batch time was 377 seconds from 1,915 qualifying product cycles. The 438-second planning interval is the median of 1,524 consecutive same-day product cycle gaps of 5–15 minutes. It includes normal basket exchange time. Enter stops and downtime separately.',
  examplePaste:
    '\tWeek commencing\t\t\t14/12/2026\n\n\tMonday\t\t\t14/12/2026\nWeek\tLine\tProd OP\tLead op\tStart time\tFinish time\tProduct Code\tClaim\tBatch\tBBD\tVolume\tPressing Date:\tIBC\'s\tTarget BPM\tHours to bottle volume\tBottling hours\n\tLine 3\t\t\t08:00:00\t10:05:00\t01-BEE-60\tVegan\t\t14/04/1900\t5000\t\t0.3875\t40\t2.0833333333333335\t02:05:00\n\tLine 3\t\t\t10:35:00\t14:45:00\t01-GIN-60\tVegan\t\t14/04/1900\t10000\t\t0.775\t40\t4.166666666666667\t04:10:00\n\n\tLine 4\t\t\t08:00:00\t10:05:00\t01-BEE-60\tVegan\t\t14/04/1900\t5000\t\t0.3875\t40\t2.0833333333333335\t02:05:00\n\tLine 4\t\t\t10:35:00\t14:45:00\t01-GIN-60\tVegan\t\t14/04/1900\t10000\t\t0.775\t40\t4.166666666666667\t04:10:00\n\tLine 4\t\t\t15:45:00\t16:37:00\t01-TSIS-60\tVegan\t\t28/02/1900\t2000\t\t1.525\t38\t0.8771929824561403\t00:52:00\n\n\n\n\n\n\n\n\n\tTotal\t\t\t\t\t\t\t\t\t32000\t\t3.85\t\t13.37719298245614\t13:22:00\n\n\tTuesday\t\t\t15/12/2026\n\tLine\tProd OP\tLead op\tStart time\tFinish time\tProduct Code\tClaim\tBatch\tBBD\tVolume Planned\tPressing Date:\tIBC\'s\tTarget BPM\tHours to bottle volume\tBottling hours\n\tLine 5\t\t\t07:00:00\t11:32:00\t01-RHP-750\tVegan\t\t28/02/1900\t6000\t\t5.90625\t22\t4.545454545454546\t04:32:00\n\tLine 5\t\t\t12:02:00\t16:34:00\t01-RHL-750\tVegan\t\t28/02/1900\t6000\t\t5.90625\t22\t4.545454545454546\t04:32:00\n\n\tLine 4\t\t\t07:00:00\t12:42:00\t01-TSIS-60\tVegan\t\t28/02/1900\t13000\t\t9.9125\t38\t5.701754385964913\t05:42:00\n\tLine 4\t\t\t13:12:00\t16:16:00\t01-TSGS-60\tBovine\t\t28/02/1900\t7000\t\t5.3375\t38\t3.0701754385964914\t03:04:00\n\n\tLine 3\t\t\t07:00:00\t16:31:00\t01-RHP-250\tVegan\t\t28/02/1900\t16000\t\t5.3\t28\t9.523809523809524\t09:31:00\n\n\n\n\n\n\n\tTotal\t\t\t\t\t\t\t\t\t48000\t\t32.3625\t\t27.386648439280023\t01/01/1900\n\n\tWednesday\t\t\t16/12/2026\n\tLine\tProd OP\tLead op\tStart time\tFinish time\tProduct Code\tClaim\tBatch\tBBD\tVolume Planned\tPressing Date:\tIBC\'s\tTarget BPM\tHours to bottle volume\tBottling hours\n\tLine 4\t\t\t07:00:00\t14:30:00\t01-ORI-60\tVegan\t\t14/04/1900\t18000\t\t1.395\t40\t7.5\t07:30:00\n\tLine 4\t\t\t15:00:00\t16:40:00\t01-VITC-60\tVegan\t\t14/04/1900\t4000\t\t0.31\t40\t1.6666666666666667\t01:40:00\n\n\tLine 5\t\t\t07:00:00\t15:46:00\t01-RHL-250\tVegan\t\t28/02/1900\t20000\t\t6.625\t38\t8.771929824561404\t08:46:00\n\n\tLine 3\t\t\t07:00:00\t09:22:00\t01-RHP-250\tVegan\t\t28/02/1900\t4000\t\t1.325\t28\t2.380952380952381\t02:22:00\n\tLine 3\t\t\t10:52:00\t11:17:00\t01-COL-420\tVegan\t\t14/04/1900\t500\t\t0.275\t20\t0.4166666666666667\t00:25:00\n\tLine 3\t\t\t11:47:00\t15:57:00\t01-XGIN-420\tVegan\t\t14/04/1900\t5000\t\t2.75\t20\t4.166666666666667\t04:10:00\n\n\n\n\n\n\tTotal\t\t\t\t\t\t\t\t\t51500\t\t12.68\t\t24.902882205513784\t01/01/1900\n\n\tThursday\t\t\t17/12/2026\n\tLine\tProd OP\tLead op\tStart time\tFinish time\tProduct Code\tClaim\tBatch\tBBD\tVolume Planned\tPressing Date:\tIBC\'s\tTarget BPM\tHours to bottle volume\tBottling hours\n\tLine 5\t\t\t07:00:00\t11:24:00\t01-GIN-420\tVegan\t\t14/04/1900\t9000\t\t4.95\t34\t4.411764705882353\t04:24:00\n\tLine 5\t\t\t11:54:00\t13:07:00\t01-JSID-420\t0\t\t28/02/1900\t2500\t\t1.375\t34\t1.2254901960784315\t01:13:00\n\tLine 5\t\t\t13:37:00\t15:19:00\t01-JSGD-420\t0\t\t28/02/1900\t3500\t\t1.925\t34\t1.7156862745098038\t01:42:00\n\tLine 5\t\t\t15:49:00\t17:46:00\t01-JSCD-420\tBovine\t\t28/02/1900\t4000\t\t2.2\t34\t1.9607843137254901\t01:57:00\n\n\tLine 3\t\t\t07:00:00\t11:10:00\t01-GIN-420\tVegan\t\t14/04/1900\t5000\t\t2.75\t20\t4.166666666666667\t04:10:00\n\tLine 3\t\t\t11:40:00\t12:30:00\t01-ORI-420\tVegan\t\t14/04/1900\t1000\t\t0.55\t20\t0.8333333333333334\t00:50:00\n\tLine 3\t\t\t13:00:00\t17:10:00\t01-VITC-420\tVegan\t\t14/04/1900\t5000\t\t2.75\t20\t4.166666666666667\t04:10:00\n\n\tLine 4\t\t\t07:00:00\t11:35:00\t01-VITC-60\tVegan\t\t14/04/1900\t11000\t\t0.8525\t40\t4.583333333333333\t04:35:00\n\n\n\n\tTotal\t\t\t\t\t\t\t\t\t32000\t\t12.4025\t\t18.651960784313726\t18:37:00\n\n\tFriday\t\t\t18/12/2026\n\tLine\tProd OP\tLead op\tStart time\tFinish time\tProduct Code\tClaim\tBatch\tBBD\tVolume Planned\tPressing Date:\tIBC\'s\tTarget BPM\tHours to bottle volume\tBottling hours\n\n\n\n\n\n\n\n\n\n\n\n\n\n\tTotal\t\t\t\t\t\t\t\t\t0\t\t0\t\t0\t00:00:00',
};

export interface HppRuntimeConfig extends HppConfigSnapshot {
  shifts: Map<number, HppShiftWindow | null>;
  blocks: HppPlannedBlock[];
  prioritySkus: string[];
  maxCycles?: number;
}

export interface HppBottlingRun {
  row: number;
  sourceRunId?: string;
  day: number;
  line: string;
  sku: string;
  qty: number;
  bpm: number;
  size: HppSize;
  startAt: number;
  finishAt: number | null;
  claim: string;
  kind: HppClaimKind;
  batch: string;
  pressing: number | null;
  priority: number;
}

export interface HppOmittedRun {
  row: number;
  sourceRunId?: string;
  sku: string;
  qty: number;
  day: number | null;
  line: string;
  missingBpm: boolean;
}

export interface HppDolav {
  run: HppBottlingRun;
  id: string;
  qty: number;
  ready: number;
  part: boolean;
  release: number | null;
  arrival: number | null;
  finish: number | null;
  baskets: number;
  completed: number;
}

export interface HppJobPart {
  run: HppBottlingRun;
  dolavs: Set<HppDolav>;
  units: number;
  baskets: number;
  share: number;
}

export interface HppCycleJob {
  run: HppBottlingRun;
  loads: HppDolav[];
  quantities: number[];
  parts: HppJobPart[];
  units: number;
  ready: number;
  start: number | null;
  end: number | null;
}

export interface HppCleanBlock {
  start: number;
  end: number;
  carriedOver: boolean;
  insideProd?: boolean;
}

export interface HppResolvedShift {
  start: number;
  end: number;
  startupMin: number;
  endCleanMin: number;
  prodStart: number;
  prodEnd: number;
}

export interface HppReport {
  runs: HppBottlingRun[];
  notes: string[];
  omitted: HppOmittedRun[];
  cfg: HppRuntimeConfig;
  dolavs: HppDolav[];
  jobs: HppCycleJob[];
  cleans: HppCleanBlock[];
  scheduled: HppCycleJob[];
  cleanOutstanding: boolean;
  days: number[];
  sourceMode: 'shared' | 'paste';
}

export function defaultHppSettings(): HppConfigSnapshot {
  return {
    cap: {
      60: HPP_SCADA_SEED.stats[60].dolav,
      250: HPP_SCADA_SEED.stats[250].dolav,
      420: HPP_SCADA_SEED.stats[420].dolav,
      750: HPP_SCADA_SEED.stats[750].dolav,
    },
    basket: {
      60: Math.round(HPP_SCADA_SEED.stats[60].ratio),
      250: Math.round(HPP_SCADA_SEED.stats[250].ratio),
      420: Math.round(HPP_SCADA_SEED.stats[420].ratio),
      750: Math.round(HPP_SCADA_SEED.stats[750].ratio),
    },
    lag: 0,
    group: 2,
    transferMode: 'each',
    order: 'manual',
    days: [1, 2, 3, 4, 5],
    shiftStart: 7 * 60,
    shiftEnd: 17 * 60,
    startupMin: 60,
    endCleanMin: 120,
    perCycle: HPP_SCADA_SEED.timing.basketsPerCycle,
    pace: HPP_SCADA_SEED.timing.paceSeconds,
    clean: 120,
    loadMode: 'mixed',
    mixWait: 30,
  };
}

export function defaultHppWeekState(): HppWeekPlanState {
  return {
    sourceMode: 'shared',
    paste: '',
    settings: defaultHppSettings(),
    shifts: [],
    blocks: [],
    overrides: [],
    prioritySkus: [],
    selectedDay: null,
    interval: 30,
  };
}

const dateFmt = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const longDayFmt = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const clockFmt = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});
const fmtInt = new Intl.NumberFormat('en-GB');

export const hppFormatDate = (n: number): string => dateFmt.format(n);
export const hppFormatClock = (n: number | null): string => (n === null ? '—' : clockFmt.format(n));
export const hppFormatShortTime = (n: number): string => clockFmt.format(n).slice(0, 5);
export const hppFormatStamp = (n: number | null): string =>
  n === null ? '—' : `${dateFmt.format(n)} ${clockFmt.format(n)}`;
export const hppFormatDuration = (seconds: number): string => {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};
export const hppFormatInt = (n: number): string => fmtInt.format(n);

export function parseHppDateValue(text: string): number | null {
  const s = text.trim().replace(/^[A-Za-z]+,?\s+/, '').split(' ')[0];
  if (!s) return null;
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let y: number;
  let m: number;
  let d: number;
  if (dmy) {
    d = +dmy[1];
    m = +dmy[2];
    y = +dmy[3];
    if (y < 100) y += 2000;
  } else if (iso) {
    y = +iso[1];
    m = +iso[2];
    d = +iso[3];
  } else if (Number(s) >= 40000 && Number(s) < 80000) {
    return Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * HPP_DAY;
  } else {
    return null;
  }
  const ms = Date.UTC(y, m - 1, d);
  return new Date(ms).getUTCDate() === d && new Date(ms).getUTCMonth() === m - 1 ? ms : null;
}

export function parseHppTimeValue(s: string): number | null {
  const match = s.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!match) {
    const n = Number(s);
    return s.trim() && Number.isFinite(n) && n >= 0 && n < 1 ? Math.round(n * 1440 * 60) / 60 : null;
  }
  let hour = +match[1];
  if (match[4]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (match[4].toUpperCase() === 'PM' ? 12 : 0);
  }
  return hour < 24 && +match[2] < 60 && +(match[3] || 0) < 60
    ? hour * 60 + +match[2] + +(match[3] || 0) / 60
    : null;
}

export function tsvRows(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const input = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '') + '\n';
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '"' && quoted && input[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (c === '"' && (quoted || !cell)) {
      quoted = !quoted;
    } else if (!quoted && (c === '\t' || c === '\n')) {
      rows[rows.length - 1].push(cell.trim());
      cell = '';
      if (c === '\n') rows.push([]);
    } else {
      cell += c;
    }
  }
  return rows;
}

export function classifyClaimKind(claim: string): HppClaimKind {
  if (!claim || /^(vegan|suitable for vegans)$/i.test(claim)) return 'vegan';
  if (/bovine|marine|collagen|non[ -]?vegan|meat|fish/i.test(claim)) return 'nonvegan';
  return 'unknown';
}

export function parseSkuSize(sku: string): HppSize | null {
  const match = sku.match(/(?:^|[-\s])(60|250|420|750)(?:\s*ml)?$/i);
  if (!match) return null;
  const num = Number(match[1]);
  return HPP_SIZES.includes(num as HppSize) ? (num as HppSize) : null;
}

function finalizeRuns(
  runs: HppBottlingRun[],
  notes: string[],
  omitted: HppOmittedRun[],
  planDays: number[],
  planTotals?: Map<number, number>
): { runs: HppBottlingRun[]; notes: string[]; omitted: HppOmittedRun[]; planDays: number[] } {
  const byLine = new Map<string, HppBottlingRun[]>();
  for (const r of runs) {
    const list = byLine.get(r.line) || [];
    list.push(r);
    byLine.set(r.line, list);
  }
  for (const [line, items] of byLine) {
    let last: { row: number; end: number } | null = null;
    for (const item of [...items].sort((a, b) => a.startAt - b.startAt)) {
      if (last && item.startAt < last.end - 2 * HPP_MIN) {
        notes.push(`${line} has overlapping runs at rows ${last.row} and ${item.row}.`);
      }
      const end = item.startAt + (item.qty / item.bpm) * HPP_MIN;
      if (!last || end > last.end) last = { row: item.row, end };
    }
  }
  if (planTotals) {
    for (const [date, total] of planTotals) {
      const counted = runs.filter((r) => r.day === date).reduce((sum, r) => sum + r.qty, 0);
      if (counted !== total) {
        notes.push(
          `${longDayFmt.format(date)} has ${fmtInt.format(counted)} bottles across usable run rows and ${fmtInt.format(total)} in the bottling plan Total row.`
        );
      }
    }
  }
  return { runs, notes, omitted, planDays };
}

export function readHppPastePlan(
  value: string,
  changes: Map<number, HppRunOverride> = new Map()
): { runs: HppBottlingRun[]; notes: string[]; omitted: HppOmittedRun[]; planDays: number[] } {
  const runs: HppBottlingRun[] = [];
  const notes: string[] = [];
  const omitted: HppOmittedRun[] = [];
  const planDays: number[] = [];
  const planTotals = new Map<number, number>();
  let day: number | null = null;

  tsvRows(value).forEach((a, index) => {
    const row = index + 1;
    const label = a[1] || '';
    if (/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.test(label)) {
      day = parseHppDateValue(a[4] || '');
      if (day === null) notes.push(`Pasted row ${row} has an unreadable day date.`);
      else planDays.push(day);
      return;
    }
    if (/^Total$/i.test(label) && day !== null && /^\d[\d, ]*$/.test(a[10] || '')) {
      planTotals.set(day, Number(a[10].replace(/[, ]/g, '')));
      return;
    }
    if (!/^Line\s*\d+$/i.test(label)) return;
    const sku = a[6] || '';
    const qty = Number((a[10] || '').replace(/[,\s]/g, ''));
    if ((!sku || sku === '0') && (!qty || !a[10])) return;
    if ((!a[10] || qty === 0) && sku) return;

    const pastedBpm = Number((a[13] || '').replace(/[,\s]/g, ''));
    const speedOverride = changes.get(row)?.bpm;
    const validPastedBpm = Number.isFinite(pastedBpm) && pastedBpm > 0;
    const bpm = validPastedBpm ? pastedBpm : speedOverride;
    const start = parseHppTimeValue(a[4] || '');
    const finish = parseHppTimeValue(a[5] || '');
    const size = parseSkuSize(sku);

    const missing: string[] = [];
    if (day === null) missing.push('day date');
    if (start === null) missing.push('start time');
    if (!Number.isSafeInteger(qty) || qty <= 0 || qty > 1_000_000) missing.push('planned bottle count in K');
    if (!bpm || !Number.isFinite(bpm) || bpm <= 0) missing.push('Target BPM in N');
    if (size === null) missing.push('product code ending in a supported bottle size');

    if (missing.length || day === null || start === null || !bpm || size === null) {
      omitted.push({
        row,
        sku,
        qty: Number.isFinite(qty) ? qty : 0,
        day,
        line: label,
        missingBpm: missing.length === 1 && missing[0] === 'Target BPM in N',
      });
      notes.push(`Pasted row ${row} (${sku || label}) needs ${missing.join(', ')}.`);
      return;
    }
    if (!validPastedBpm) {
      notes.push(`Pasted row ${row} (${sku}) uses a planner entry of ${bpm} BPM.`);
    }
    const startAt = day + start * HPP_MIN;
    const finishAt = finish === null ? null : day + (finish < start ? finish + 1440 : finish) * HPP_MIN;
    if (finishAt !== null && Math.abs(finishAt - startAt - (qty / bpm) * HPP_MIN) > 2 * HPP_MIN) {
      notes.push(`Pasted row ${row} (${sku}): Start + Volume ÷ Target BPM differs from the plan finish by over 2 min.`);
    }
    const claim = a[7] === '0' ? '' : a[7] || '';
    const kind = classifyClaimKind(claim);
    const batch = a[8] && a[8] !== '0' ? a[8] : '';
    const lineNum = (label.match(/\d+/) || [])[0] || label;

    runs.push({
      row,
      day,
      line: `Line ${lineNum}`,
      sku,
      qty,
      bpm,
      size,
      startAt,
      finishAt,
      claim,
      kind,
      batch,
      pressing: parseHppDateValue(a[11] || ''),
      priority: 9999,
    });
  });

  return finalizeRuns(runs, notes, omitted, planDays, planTotals);
}

/**
 * Bridge Bottling runs from the active PlanningWeek directly into HPP inputs.
 * Respects closed-day actuals (actualQuantity / actualFinish) when present.
 */
export function readHppSharedBottlingPlan(
  db: PlanningDatabase,
  week: PlanningWeek,
  changes: Map<number, HppRunOverride> = new Map()
): { runs: HppBottlingRun[]; notes: string[]; omitted: HppOmittedRun[]; planDays: number[] } {
  const settings = botSettings(db, week);
  const bottlingRuns = week.runs
    .filter((r) => r.department === 'Bottling' && r.status !== 'Blocked')
    .slice()
    .sort(
      (a, b) =>
        (a.startAt || botDate(a) || '').localeCompare(b.startAt || botDate(b) || '') ||
        (a.sequence ?? 1e9) - (b.sequence ?? 1e9)
    );

  const runs: HppBottlingRun[] = [];
  const notes: string[] = [];
  const omitted: HppOmittedRun[] = [];
  const mondayMs = parseHppDateValue(week.mondayDate);
  const planDays: number[] =
    mondayMs !== null ? Array.from({ length: 7 }, (_, i) => mondayMs + i * HPP_DAY) : [];

  bottlingRuns.forEach((r, idx) => {
    const row = idx + 1;
    const sku = (r.skuCode || '').toUpperCase();
    const qty = r.actualRecord ? r.actualRecord.actualQuantity : (r.quantityBottles ?? 0);
    if (!sku || qty <= 0) return;

    const dateStr = botDate(r) || r.actualRecord?.actualFinish?.slice(0, 10) || '';
    const day = parseHppDateValue(dateStr);
    const line = r.resourceId || 'Line ?';

    const resolvedBpm = r.bpm ?? settings.rates[`${line}|${sku}`] ?? changes.get(row)?.bpm ?? null;
    const size = parseSkuSize(sku);

    let startAt: number | null = null;
    if (r.startAt && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(r.startAt)) {
      const t = parseHppTimeValue(r.startAt.slice(11, 16));
      const d = parseHppDateValue(r.startAt.slice(0, 10));
      if (t !== null && d !== null) startAt = d + t * HPP_MIN;
    } else if (day !== null && r.actualRecord?.actualFinish && resolvedBpm && resolvedBpm > 0) {
      const finTime = parseHppTimeValue(r.actualRecord.actualFinish.slice(11, 16));
      const finDay = parseHppDateValue(r.actualRecord.actualFinish.slice(0, 10));
      if (finTime !== null && finDay !== null) {
        startAt = finDay + finTime * HPP_MIN - Math.round((qty / resolvedBpm) * HPP_MIN);
      }
    }

    let finishAt: number | null = null;
    const rawFinish = r.actualRecord?.actualFinish || r.finishAt;
    if (rawFinish && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(rawFinish)) {
      const ft = parseHppTimeValue(rawFinish.slice(11, 16));
      const fd = parseHppDateValue(rawFinish.slice(0, 10));
      if (ft !== null && fd !== null) finishAt = fd + ft * HPP_MIN;
    }

    const missing: string[] = [];
    if (day === null) missing.push('valid run date');
    if (startAt === null) missing.push('start time');
    if (!Number.isSafeInteger(qty) || qty <= 0) missing.push('positive whole bottle count');
    if (!resolvedBpm || !Number.isFinite(resolvedBpm) || resolvedBpm <= 0) missing.push('Target BPM');
    if (size === null) missing.push('supported bottle size (60/250/420/750 ml)');

    if (missing.length || day === null || startAt === null || !resolvedBpm || size === null) {
      omitted.push({
        row,
        sourceRunId: r.id,
        sku,
        qty,
        day,
        line,
        missingBpm: missing.length === 1 && missing[0] === 'Target BPM',
      });
      notes.push(`Bottling run ${row} (${sku || line}) needs ${missing.join(', ')}.`);
      return;
    }

    const claim = r.claim ?? settings.products[sku]?.claim ?? '';
    const kind = classifyClaimKind(claim);
    if (r.actualRecord) {
      notes.push(`Bottling run ${row} (${sku}) uses closed-day actuals (${fmtInt.format(qty)} bottles).`);
    }

    runs.push({
      row,
      sourceRunId: r.id,
      day,
      line,
      sku,
      qty,
      bpm: resolvedBpm,
      size,
      startAt,
      finishAt,
      claim,
      kind,
      batch: r.batchRef || '',
      pressing: r.pressingDate ? parseHppDateValue(r.pressingDate) : null,
      priority: 9999,
    });
  });

  return finalizeRuns(runs, notes, omitted, planDays);
}

function makeJob(loads: HppDolav[], quantities: number[]): HppCycleJob {
  const allocation = new Map<
    HppBottlingRun,
    { run: HppBottlingRun; dolavs: Set<HppDolav>; units: number; baskets: number; share: number }
  >();
  loads.forEach((d, i) => {
    const part = allocation.get(d.run) || {
      run: d.run,
      dolavs: new Set<HppDolav>(),
      units: 0,
      baskets: 0,
      share: 0,
    };
    part.units += quantities[i];
    part.baskets++;
    part.dolavs.add(d);
    allocation.set(d.run, part);
  });
  const parts = [...allocation.values()];
  parts.forEach((part) => {
    part.share = part.baskets / loads.length;
  });
  return {
    run: loads[0].run,
    loads,
    quantities,
    parts,
    units: parts.reduce((sum, p) => sum + p.units, 0),
    ready: Math.max(...loads.map((d) => d.arrival ?? 0)),
    start: null,
    end: null,
  };
}

export function mixHppTails(tails: HppCycleJob[], cfg: HppRuntimeConfig): HppCycleJob[] {
  const mixed: HppCycleJob[] = [];
  let loads: HppDolav[] = [];
  let quantities: number[] = [];
  let earliest: number | null = null;
  const flush = () => {
    if (loads.length) mixed.push(makeJob(loads, quantities));
    loads = [];
    quantities = [];
    earliest = null;
  };
  for (const tail of [...tails].sort((a, b) => a.ready - b.ready || a.run.row - b.run.row)) {
    if (
      earliest !== null &&
      (hppDayOf(earliest) !== hppDayOf(tail.ready) || tail.ready - earliest > cfg.mixWait * HPP_MIN)
    ) {
      flush();
    }
    tail.loads.forEach((d, i) => {
      if (earliest === null) earliest = tail.ready;
      loads.push(d);
      quantities.push(tail.quantities[i]);
      if (loads.length === cfg.perCycle) flush();
    });
  }
  flush();
  return mixed;
}

export function buildHppModel(
  runs: HppBottlingRun[],
  cfg: HppRuntimeConfig
): { dolavs: HppDolav[]; jobs: HppCycleJob[]; trips: HppDolav[][] } {
  const dolavs: HppDolav[] = [];
  const jobs: HppCycleJob[] = [];
  const trips: HppDolav[][] = [];
  const tails: HppCycleJob[] = [];

  for (const run of runs) {
    const cap = cfg.cap[run.size];
    const basket = cfg.basket[run.size];
    const items: HppDolav[] = [];
    let filled = 0;
    for (let left = run.qty; left > 0; ) {
      const qty = Math.min(cap, left);
      left -= qty;
      filled += qty;
      const ready = run.startAt + Math.ceil((filled / run.bpm) * 60) * 1000;
      const d: HppDolav = {
        run,
        id: `R${run.row}.${items.length + 1}`,
        qty,
        ready,
        part: qty < cap,
        release: null,
        arrival: null,
        finish: null,
        baskets: Math.ceil(qty / basket),
        completed: 0,
      };
      items.push(d);
      dolavs.push(d);
    }

    const group =
      cfg.transferMode === 'run' ? items.length : cfg.transferMode === 'group' ? cfg.group : 1;
    for (let i = 0; i < items.length; i += group) {
      const batch = items.slice(i, i + group);
      trips.push(batch);
      const release = batch[batch.length - 1].ready;
      batch.forEach((d) => {
        d.release = release;
        d.arrival = release + cfg.lag * HPP_MIN;
      });
    }

    let cycle: HppDolav[] = [];
    let quantities: number[] = [];
    for (const d of items) {
      for (let b = 0; b < d.baskets; b++) {
        cycle.push(d);
        quantities.push(Math.min(basket, d.qty - b * basket));
        if (cycle.length === cfg.perCycle) {
          jobs.push(makeJob(cycle, quantities));
          cycle = [];
          quantities = [];
        }
      }
      if (cfg.loadMode === 'dolav' && cycle.length) {
        jobs.push(makeJob(cycle, quantities));
        cycle = [];
        quantities = [];
      }
    }
    if (cycle.length) {
      const job = makeJob(cycle, quantities);
      if (cfg.loadMode === 'mixed' && run.kind === 'vegan') tails.push(job);
      else jobs.push(job);
    }
  }

  if (cfg.order === 'sku') {
    const bySku = new Map<string, HppCycleJob[]>();
    for (const job of tails) {
      const sku = job.run.sku;
      const list = bySku.get(sku) || [];
      list.push(job);
      bySku.set(sku, list);
    }
    for (const loads of bySku.values()) jobs.push(...mixHppTails(loads, cfg));
  } else {
    jobs.push(...mixHppTails(tails, cfg));
  }

  return {
    dolavs: dolavs.sort((a, b) => (a.arrival ?? 0) - (b.arrival ?? 0) || a.run.row - b.run.row),
    jobs,
    trips,
  };
}

export const hppSkuLabel = (j: HppCycleJob): string =>
  [...new Set(j.parts.map((p) => p.run.sku))].join(' + ');
export const hppIsSharedJob = (j: HppCycleJob): boolean => j.parts.length > 1;
export const hppBatchLabel = (j: HppCycleJob): string =>
  hppIsSharedJob(j)
    ? j.parts.map((p) => `${p.run.sku} ${p.run.batch || '—'}`).join(' / ')
    : j.run.batch || '—';
export const hppRoundShare = (n: number): number => Math.round(n * 1000) / 1000;

function slotTime(start: number, durationMs: number, end: number, blocks: [number, number][]): number | null {
  let t = start;
  for (const [left, right] of blocks) {
    if (t < right && t + durationMs > left) t = right;
  }
  return t + durationMs <= end ? t : null;
}

export function hppDefaultShift(day: number, cfg: HppRuntimeConfig): HppShiftWindow | null {
  return cfg.days.includes(new Date(day).getUTCDay())
    ? {
        start: cfg.shiftStart,
        end: cfg.shiftEnd,
        startupMin: cfg.startupMin ?? 60,
        endCleanMin: cfg.endCleanMin ?? 120,
      }
    : null;
}

export function hppShiftFor(day: number, cfg: HppRuntimeConfig): HppShiftWindow | null {
  if (!cfg.shifts.has(day)) return hppDefaultShift(day, cfg);
  const entry = cfg.shifts.get(day) ?? null;
  if (!entry) return null;
  return {
    ...entry,
    startupMin: entry.startupMin ?? cfg.startupMin ?? 60,
    endCleanMin: entry.endCleanMin ?? cfg.endCleanMin ?? 120,
  };
}

export function hppResolvedShift(day: number, cfg: HppRuntimeConfig): HppResolvedShift | null {
  const shift = hppShiftFor(day, cfg);
  if (!shift) return null;
  const startupMin = Math.max(0, shift.startupMin ?? cfg.startupMin ?? 60);
  const endCleanMin = Math.max(0, shift.endCleanMin ?? cfg.endCleanMin ?? 120);
  const prodStart = Math.min(shift.end, shift.start + startupMin);
  const prodEnd = Math.max(prodStart, shift.end - endCleanMin);
  return {
    start: shift.start,
    end: shift.end,
    startupMin,
    endCleanMin,
    prodStart,
    prodEnd,
  };
}

export function hppMachineMinutes(day: number, cfg: HppRuntimeConfig): number {
  const shift = hppResolvedShift(day, cfg);
  if (!shift || shift.prodEnd <= shift.prodStart) return 0;
  const intervals = cfg.blocks
    .filter((b) => b.day === null || b.day === day)
    .map((b): [number, number] => [Math.max(shift.prodStart, b.start), Math.min(shift.prodEnd, b.end)])
    .filter(([start, end]) => start < end)
    .sort((a, b) => a[0] - b[0]);
  let stopped = 0;
  let last = shift.prodStart;
  for (const [start, end] of intervals) {
    if (end > last) stopped += end - Math.max(start, last);
    last = Math.max(last, end);
  }
  return shift.prodEnd - shift.prodStart - stopped;
}

export const hppArrivalSlot = (t: number, intervalMin: number): number =>
  Math.floor(t / (intervalMin * HPP_MIN)) * intervalMin * HPP_MIN;

export function hppArrivalIntervals(
  dolavs: HppDolav[],
  intervalMin: number,
  time: (d: HppDolav) => number = (d) => d.arrival ?? 0
): [number, HppDolav[]][] {
  const groups = new Map<number, HppDolav[]>();
  for (const d of dolavs) {
    const slot = hppArrivalSlot(time(d), intervalMin);
    const list = groups.get(slot) || [];
    list.push(d);
    groups.set(slot, list);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]);
}

function skuReadyTimes(pending: HppCycleJob[], day: number): Map<string, number> {
  const times = new Map<string, number>();
  for (const job of pending) {
    if (job.run.day > day) continue;
    const key = `${job.run.kind}|${job.run.sku}`;
    times.set(key, Math.max(times.get(key) ?? -Infinity, job.ready));
  }
  return times;
}

function nextSkuCycle(
  pending: HppCycleJob[],
  kind: HppClaimKind,
  cursor: number,
  cycleAt: (job: HppCycleJob, from: number) => number | null,
  currentSku: string | null,
  readyTimes: Map<string, number>
): HppCycleJob | null {
  const first = pending.find((job) => job.run.kind === kind && cycleAt(job, cursor) !== null);
  if (!first) return null;
  const start = cycleAt(first, cursor);
  if (start === null) return null;
  let choice = first;
  let completedSku: HppCycleJob | null = null;
  let firstArrival = Infinity;
  for (const job of pending) {
    if (job.ready > start) break;
    if (job.run.kind !== kind || cycleAt(job, cursor) !== start) continue;
    const sku = job.run.sku;
    if (sku === currentSku) return job;
    if (currentSku) {
      if (!completedSku && (readyTimes.get(`${kind}|${sku}`) ?? Infinity) <= start) completedSku = job;
    } else {
      const arrives = job.loads.reduce((earliest, d) => Math.min(earliest, d.arrival ?? job.ready), job.ready);
      if (arrives < firstArrival) {
        choice = job;
        firstArrival = arrives;
      }
    }
  }
  return completedSku || choice;
}

export function scheduleHpp(
  model: { dolavs: HppDolav[]; jobs: HppCycleJob[] },
  cfg: HppRuntimeConfig
): { cleans: HppCleanBlock[]; scheduled: HppCycleJob[]; cleanOutstanding: boolean } {
  const queue = [...model.jobs].sort((a, b) => a.ready - b.ready || a.run.row - b.run.row);
  const cleans: HppCleanBlock[] = [];
  const scheduled: HppCycleJob[] = [];
  if (!queue.length || cfg.order === 'manual') {
    return { cleans, scheduled, cleanOutstanding: false };
  }
  const first = hppDayOf(queue[0].ready);
  const last = hppDayOf(queue[queue.length - 1].ready) + 21 * HPP_DAY;
  const paceMs = cfg.pace * 1000;
  // Clean is a non-carryover 2h (default 120m) CIP block completed inside the same shift.
  const cleanMs = Math.max(0, cfg.clean) * HPP_MIN;

  let pending = queue.filter((j) => j.run.kind !== 'unknown');
  let remainingCycles = cfg.maxCycles ?? Infinity;

  const priorityOf = (j: HppCycleJob) => Math.max(...j.parts.map((p) => p.run.priority));
  if (cfg.order === 'priority') {
    pending.sort((a, b) => priorityOf(a) - priorityOf(b) || a.ready - b.ready || a.run.row - b.run.row);
  }
  const bySku = cfg.order === 'sku';
  const priorities = new Set(cfg.prioritySkus);
  const isPriority = (job: HppCycleJob) => job.parts.some((part) => priorities.has(part.run.sku));

  for (let day = first; day <= last && remainingCycles > 0 && pending.length; day += HPP_DAY) {
    const resolved = hppResolvedShift(day, cfg);
    if (!resolved || resolved.prodEnd <= resolved.prodStart) continue;

    const prodStartMs = day + resolved.prodStart * HPP_MIN;
    const prodEndMs = day + resolved.prodEnd * HPP_MIN;
    const shiftEndMs = day + resolved.end * HPP_MIN;
    // Non-vegan production must leave a full CIP block (cleanMs) before shift close; clean cannot carry over.
    const nonveganStopMs = cleanMs > 0 ? Math.min(prodEndMs, shiftEndMs - cleanMs) : prodEndMs;

    const blocks: [number, number][] = cfg.blocks
      .filter((b) => b.day === null || b.day === day)
      .map((b): [number, number] => [day + b.start * HPP_MIN, day + b.end * HPP_MIN])
      .sort((a, b) => a[0] - b[0]);

    let cursor = prodStartMs;
    let nonveganToday = false;
    const cycleAt = (j: HppCycleJob, from: number, limit: number) =>
      slotTime(Math.max(from, j.ready), paceMs, limit, blocks);
    const readyTimes = bySku ? skuReadyTimes(pending, day) : null;
    let active: HppBottlingRun | null = null;

    const nextCycle = (kind: HppClaimKind, limit: number): HppCycleJob | null => {
      const boundCycleAt = (j: HppCycleJob, from: number) => cycleAt(j, from, limit);
      const next = bySku
        ? nextSkuCycle(
            pending,
            kind,
            cursor,
            boundCycleAt,
            active?.kind === kind ? active.sku : null,
            readyTimes!
          )
        : pending.find((j) => j.run.kind === kind && boundCycleAt(j, cursor) !== null) || null;
      if (!next || !priorities.size) return next;
      const nextStart = boundCycleAt(next, cursor);
      if (nextStart === null) return next;
      let best = nextStart;
      let priorityJob: HppCycleJob | null = isPriority(next) ? next : null;
      for (const job of pending) {
        if (job.run.kind !== kind || !isPriority(job)) continue;
        const start = boundCycleAt(job, cursor);
        if (start !== null && (start < best || (start === best && !priorityJob))) {
          best = start;
          priorityJob = job;
        }
      }
      return priorityJob || next;
    };

    while (pending.length && remainingCycles > 0) {
      let job: HppCycleJob | null = null;
      if (!nonveganToday) {
        job = nextCycle('vegan', prodEndMs);
      }
      if (!job) {
        if (nonveganStopMs < prodStartMs + paceMs) {
          break;
        }
        job = nextCycle('nonvegan', nonveganStopMs);
      }
      if (!job) {
        // Check if we finished non-vegan mid-shift and have time for a full 2h CIP block + at least 1 vegan cycle before prodEnd
        if (nonveganToday && cleanMs > 0) {
          const cleanStart = slotTime(cursor, cleanMs, prodEndMs, blocks);
          if (cleanStart !== null) {
            const cleanEnd = cleanStart + cleanMs;
            const resumeVegan = nextCycle('vegan', prodEndMs);
            const veganStart = resumeVegan ? cycleAt(resumeVegan, cleanEnd, prodEndMs) : null;
            if (resumeVegan && veganStart !== null) {
              cleans.push({ start: cleanStart, end: cleanEnd, carriedOver: false, insideProd: true });
              cursor = cleanEnd;
              nonveganToday = false;
              active = null;
              continue;
            }
          }
        }
        break;
      }
      const limit = job.run.kind === 'nonvegan' ? nonveganStopMs : prodEndMs;
      const start = cycleAt(job, cursor, limit);
      if (start === null) break;
      job.start = start;
      job.end = start + paceMs;
      cursor = job.end;
      active = job.run;
      if (job.run.kind === 'nonvegan') {
        nonveganToday = true;
      }
      job.loads.forEach((d) => {
        d.completed++;
        if (d.completed === d.baskets) d.finish = job!.end;
      });
      pending = pending.filter((j) => j !== job);
      scheduled.push(job);
      remainingCycles--;
    }

    // Complete same-day CIP clean if non-vegan ran today without a mid-shift CIP reset.
    if (nonveganToday && cleanMs > 0) {
      const endCleanStartMs = prodEndMs;
      if (resolved.endCleanMin * HPP_MIN >= cleanMs) {
        // Absorbed cleanly inside the mandatory 2-hour end-of-shift cleaning window
        cleans.push({
          start: endCleanStartMs,
          end: Math.min(shiftEndMs, endCleanStartMs + cleanMs),
          carriedOver: false,
          insideProd: false,
        });
      } else {
        // Day has a shortened end-of-shift clean; place the remaining CIP inside production window
        const cipStart = Math.min(Math.max(cursor, nonveganStopMs), shiftEndMs - cleanMs);
        cleans.push({
          start: cipStart,
          end: cipStart + cleanMs,
          carriedOver: false,
          insideProd: true,
        });
      }
    }
  }

  return { cleans, scheduled, cleanOutstanding: false };
}

export function hppDolavCompletions(scheduled: HppCycleJob[]): Map<string, number> {
  const completed = new Map<string, number>();
  for (const job of scheduled) {
    for (const dolav of job.loads) {
      if (dolav.finish !== null) completed.set(dolav.id, dolav.finish);
    }
  }
  return completed;
}

export function hppCarryoverFor(
  day: number,
  dolavs: HppDolav[],
  completed: Map<string, number>
): { incoming: HppDolav[]; outgoing: HppDolav[] } {
  const next = day + HPP_DAY;
  const incoming: HppDolav[] = [];
  const outgoing: HppDolav[] = [];
  for (const dolav of dolavs) {
    const finish = completed.get(dolav.id) ?? Infinity;
    if ((dolav.arrival ?? 0) < day && finish > day) incoming.push(dolav);
    if ((dolav.arrival ?? 0) < next && finish > next) outgoing.push(dolav);
  }
  return { incoming, outgoing };
}

export interface HppStagingBin {
  from: number;
  end: number;
  max: number;
  waiting: number;
  changed: boolean;
}

export function hppStagingQueue(
  dolavs: HppDolav[],
  scheduled: HppCycleJob[],
  day: number,
  intervalMin: number,
  opening: number = day,
  closing: number = day + HPP_DAY
): { peak: number; peakAt: number; bins: HppStagingBin[] } {
  const completed = hppDolavCompletions(scheduled);
  const changes = new Map<number, number>();
  let count = 0;
  const change = (time: number, delta: number) => {
    if (time < opening) count += delta;
    else if (time < closing) changes.set(time, (changes.get(time) || 0) + delta);
  };
  for (const d of dolavs) {
    if (d.arrival !== null) change(d.arrival, 1);
    const fin = completed.get(d.id);
    if (fin !== undefined) change(fin, -1);
  }
  const ordered = [...changes].sort((a, b) => a[0] - b[0]);
  const bins: HppStagingBin[] = [];
  let peak = 0;
  let peakAt = opening;
  let index = 0;
  for (let from = opening; from < closing; from += intervalMin * HPP_MIN) {
    let at = from;
    const end = Math.min(from + intervalMin * HPP_MIN, closing);
    const changed = (ordered[index]?.[0] ?? Infinity) < end;
    if (ordered[index]?.[0] === from) count += ordered[index++][1];
    let max = count;
    while (index < ordered.length && ordered[index][0] < end) {
      const [time, delta] = ordered[index++];
      count += delta;
      if (count > max) {
        max = count;
        at = time;
      }
    }
    if (max > peak) {
      peak = max;
      peakAt = at;
    }
    bins.push({ from, end, max, waiting: count, changed });
  }
  return { peak, peakAt, bins };
}

export interface HppCycleDisplayBlock {
  label: string;
  batch: string;
  cls: string;
  start: number;
  end: number;
  count: number;
}

export function hppCycleBlocks(cycles: HppCycleJob[]): HppCycleDisplayBlock[] {
  const blocks: HppCycleDisplayBlock[] = [];
  for (const job of cycles) {
    if (job.start === null || job.end === null) continue;
    const label = hppSkuLabel(job);
    const batch = hppBatchLabel(job);
    const cls =
      'hpp' +
      (job.run.kind === 'nonvegan' ? ' special' : hppIsSharedJob(job) ? ' mixed' : '');
    const last = blocks[blocks.length - 1];
    if (
      last &&
      last.end === job.start &&
      last.label === label &&
      last.batch === batch &&
      last.cls === cls
    ) {
      last.end = job.end;
      last.count++;
    } else {
      blocks.push({ label, batch, cls, start: job.start, end: job.end, count: 1 });
    }
  }
  return blocks;
}

export function buildHppReport(
  db: PlanningDatabase,
  week: PlanningWeek,
  state: HppWeekPlanState
): HppReport {
  const overrides = new Map<number, HppRunOverride>(state.overrides);
  const parsed =
    state.sourceMode === 'paste'
      ? readHppPastePlan(state.paste, overrides)
      : readHppSharedBottlingPlan(db, week, overrides);

  const planSkus = new Set(parsed.runs.map((r) => r.sku));
  const cfg: HppRuntimeConfig = {
    ...state.settings,
    startupMin: state.settings.startupMin ?? 60,
    endCleanMin: state.settings.endCleanMin ?? 120,
    shifts: new Map(state.shifts),
    blocks: [...state.blocks],
    prioritySkus: state.prioritySkus.filter((sku) => planSkus.has(sku)),
  };

  parsed.runs.forEach((r) => {
    const ch = overrides.get(r.row);
    if (ch?.priority) r.priority = ch.priority;
    if (ch?.kind) r.kind = ch.kind;
  });

  const expected = parsed.runs.reduce(
    (n, r) => n + Math.ceil(r.qty / cfg.cap[r.size]) + Math.ceil(r.qty / cfg.basket[r.size]),
    0
  );
  if (expected > 60_000) {
    throw Error(
      'The settings generate more than 60,000 dolav and basket entries. Review the capacities or reduce plan volume.'
    );
  }

  if (!parsed.runs.length && !parsed.omitted.some((r) => r.missingBpm)) {
    const monday = parseHppDateValue(week.mondayDate) ?? Date.UTC(2026, 11, 14);
    const days = Array.from({ length: 7 }, (_, i) => monday + i * HPP_DAY);
    return {
      runs: [],
      notes: parsed.notes,
      omitted: parsed.omitted,
      cfg,
      dolavs: [],
      jobs: [],
      cleans: [],
      scheduled: [],
      cleanOutstanding: false,
      days,
      sourceMode: state.sourceMode,
    };
  }

  const model = buildHppModel(parsed.runs, cfg);
  const timed = scheduleHpp(model, cfg);
  const notes = [...parsed.notes];

  const fallbackMonday = parseHppDateValue(week.mondayDate) ?? Date.UTC(2026, 11, 14);
  const plannedFrom = Math.min(...parsed.planDays, ...parsed.runs.map((r) => r.day), fallbackMonday);
  const monday = hppWeekStart(plannedFrom);
  const baseTo = Math.max(
    monday + 6 * HPP_DAY,
    ...parsed.planDays,
    ...model.dolavs.map((d) => hppDayOf(d.arrival ?? 0))
  );
  if (baseTo - monday > 62 * HPP_DAY) {
    throw Error('The dates span more than two months. Use one weekly plan at a time.');
  }
  const dates = [
    ...parsed.planDays,
    ...model.dolavs.map((d) => hppDayOf(d.arrival ?? 0)),
    ...timed.scheduled.map((j) => hppDayOf(j.start ?? 0)),
    ...timed.cleans.map((c) => hppDayOf(c.start)),
  ];
  const from = Math.min(monday, ...dates);
  const to = Math.max(baseTo, ...dates);
  if (to - from > 62 * HPP_DAY) {
    throw Error('The dates span more than two months. Use one weekly plan at a time.');
  }
  const days: number[] = [];
  for (let d = from; d <= to; d += HPP_DAY) days.push(d);

  return {
    runs: parsed.runs,
    notes,
    omitted: parsed.omitted,
    cfg,
    dolavs: model.dolavs,
    jobs: model.jobs,
    cleans: timed.cleans,
    scheduled: timed.scheduled,
    cleanOutstanding: timed.cleanOutstanding,
    days,
    sourceMode: state.sourceMode,
  };
}

export function computeWorkboardPlan(
  report: HppReport,
  previewWindow: { scope: 'day' | 'week'; shift: HppShiftWindow; dates: number[] } | null,
  day: number | null
): { cfg: HppRuntimeConfig; cleans: HppCleanBlock[]; scheduled: HppCycleJob[]; cleanOutstanding: boolean } {
  const preview = day !== null && Boolean(previewWindow?.dates.includes(day));
  if (!preview && report.cfg.order !== 'manual') {
    return {
      cfg: report.cfg,
      cleans: report.cleans,
      scheduled: report.scheduled,
      cleanOutstanding: report.cleanOutstanding,
    };
  }
  const cfg: HppRuntimeConfig = {
    ...report.cfg,
    order: (report.cfg.order === 'manual' ? 'fifo' : report.cfg.order) as HppOrderMode,
    shifts: new Map(report.cfg.shifts),
  };
  if (preview && previewWindow) {
    for (const d of previewWindow.dates) cfg.shifts.set(d, previewWindow.shift);
  }
  const model = buildHppModel(report.runs, cfg);
  return { cfg, ...scheduleHpp(model, cfg) };
}

/**
 * Convert planned HPP workboard output into shared week `ScheduleRun` records (`department: 'HPP'`)
 * so Workflow Handovers, Daily Capacity, and Master Dashboard stay aligned with the HPP Workboard.
 */
export function buildSharedHppRuns(week: PlanningWeek, report: HppReport): ScheduleRun[] {
  const stamp = (ms: number | null): string | null =>
    ms === null ? null : new Date(ms).toISOString().slice(0, 16);

  if (!report.runs.length) return [];

  if (report.cfg.order === 'manual') {
    return report.runs.map((run) => {
      const ds = report.dolavs.filter((d) => d.run === run);
      const cycleShare = report.jobs.reduce(
        (sum, j) => sum + (j.parts.find((p) => p.run === run)?.share || 0),
        0
      );
      const startMs = ds[0]?.arrival ?? run.startAt;
      const finishMs = startMs + Math.round(cycleShare * report.cfg.pace * 1000);
      return record(week, {
        department: 'HPP' as const,
        skuCode: run.sku,
        batchRef: run.batch || null,
        claim: run.claim || null,
        resourceId: 'HPP',
        quantityBottles: run.qty,
        baskets: ds.reduce((sum, d) => sum + d.baskets, 0),
        basketsPerCycle: report.cfg.perCycle,
        cycleSeconds: report.cfg.pace,
        exchangeSeconds: 0,
        cleanMinutes: 0,
        upstreamRunId: run.sourceRunId || null,
        startAt: stamp(startMs),
        finishAt: stamp(finishMs),
        runDate: stamp(startMs)?.slice(0, 10) || null,
        status: 'Draft' as const,
        notes: `HPP workload forecast (${report.sourceMode === 'shared' ? 'Bottling plan' : 'Pasted plan'})`,
      });
    });
  }

  const blocks = new Map<
    string,
    {
      run: HppBottlingRun;
      day: number;
      start: number;
      end: number;
      units: number;
      baskets: number;
      cleanMin: number;
    }
  >();

  for (const j of report.scheduled) {
    if (j.start === null || j.end === null) continue;
    const day = hppDayOf(j.start);
    for (const part of j.parts) {
      const key = `${day}|${part.run.row}`;
      const existing = blocks.get(key) || {
        run: part.run,
        day,
        start: j.start,
        end: j.end,
        units: 0,
        baskets: 0,
        cleanMin: 0,
      };
      existing.start = Math.min(existing.start, j.start);
      existing.end = Math.max(existing.end, j.end);
      existing.units += part.units;
      existing.baskets += part.baskets;
      blocks.set(key, existing);
    }
  }

  const cleanByDay = new Map<number, number>();
  for (const c of report.cleans) {
    const d = hppDayOf(c.start);
    cleanByDay.set(d, (cleanByDay.get(d) || 0) + Math.round((c.end - c.start) / HPP_MIN));
  }
  const appliedCleanDays = new Set<number>();

  return [...blocks.values()]
    .sort((a, b) => a.start - b.start)
    .map((b) => {
      let cleanMinutes = 0;
      if (!appliedCleanDays.has(b.day) && b.run.kind === 'nonvegan') {
        cleanMinutes = cleanByDay.get(b.day) || 0;
        appliedCleanDays.add(b.day);
      }
      return record(week, {
        department: 'HPP' as const,
        skuCode: b.run.sku,
        batchRef: b.run.batch || null,
        claim: b.run.claim || null,
        resourceId: 'HPP',
        quantityBottles: b.units,
        baskets: b.baskets,
        basketsPerCycle: report.cfg.perCycle,
        cycleSeconds: report.cfg.pace,
        exchangeSeconds: 0,
        cleanMinutes,
        upstreamRunId: b.run.sourceRunId || null,
        startAt: stamp(b.start),
        finishAt: stamp(b.end),
        runDate: new Date(b.day).toISOString().slice(0, 10),
        status: 'Planned' as const,
        notes: `HPP timed schedule (${report.cfg.order})`,
      });
    });
}
