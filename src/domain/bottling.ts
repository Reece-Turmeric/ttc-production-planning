import { BOTTLING_REFERENCE } from '../data/references';
import { bottlingDays } from './calendar';
import { configForWeek } from './configuration';
import { record } from './planner';
import type {
  BottlingBalanceItem,
  BottlingLineSetting,
  BottlingSettings,
  BottlingShiftOverride,
  BottlingSplit,
  DispatchReviewItem,
  PlanningDatabase,
  PlanningWeek,
  ScheduleRun,
} from './types';
import { clone, formatJulianBatch, validDate } from './utils';

export function bottlingHours(r: ScheduleRun): number | null {
  return r.quantityBottles != null && r.bpm != null && r.bpm > 0
    ? r.quantityBottles / r.bpm / 60
    : null;
}

export function bottlingBalance(w: PlanningWeek): BottlingBalanceItem[] {
  const runs = w.runs.filter((r) => r.department === 'Bottling');
  const skus = [
    ...new Set(
      [...w.manufacturing.map((r) => r.skuCode), ...runs.map((r) => r.skuCode)].filter(
        (x): x is string => Boolean(x)
      )
    ),
  ];
  return skus.map((skuCode) => {
    const requirement = w.manufacturing.find((r) => r.skuCode === skuCode);
    const rs = runs.filter((r) => r.skuCode === skuCode);
    const produced = rs.reduce((s, r) => s + (r.actualRecord?.actualQuantity ?? 0), 0);
    const future = rs.filter((r) => !r.actualRecord);
    const futurePlanned = future.some((r) => r.quantityBottles == null)
      ? null
      : future.reduce((s, r) => s + (r.quantityBottles ?? 0), 0);
    const planned = futurePlanned === null ? null : produced + futurePlanned;
    return {
      skuCode,
      requirement,
      planned,
      produced,
      futurePlanned,
      remaining: requirement && planned !== null ? requirement.quantityBottles - planned : null,
    };
  });
}

export function bottlingValidate(w: PlanningWeek, r: ScheduleRun): void {
  if (!r.skuCode || !r.resourceId || !Number.isSafeInteger(r.quantityBottles) || (r.quantityBottles ?? 0) <= 0) {
    throw Error('SKU, line and positive whole bottle quantity required');
  }
  if (!r.startAt || !bottlingDays(w).includes(r.startAt.slice(0, 10))) {
    throw Error('Start must be within this planning week');
  }
  if (r.finishAt && r.finishAt < r.startAt) {
    throw Error('Finish precedes start');
  }
}

export function botDispatchReview(w: PlanningWeek, sku: string): DispatchReviewItem[] {
  const deadline = (d: { dueAt?: string | null }) => {
    const s = d.dueAt || '';
    return /^\d{4}-\d{2}-\d{2}(T([01]\d|2[0-3]):[0-5]\d)?$/.test(s) && validDate(s.slice(0, 10))
      ? s.length === 10
        ? s + 'T23:59'
        : s
      : null;
  };
  const ds = w.dispatch
    .filter((d) => d.skuCode === sku)
    .map((d) => ({ ...d, cutoff: deadline(d) }))
    .sort((a, b) => (a.cutoff || '9999').localeCompare(b.cutoff || '9999'));

  const runs = w.runs
    .filter((r) => r.department === 'Bottling' && r.skuCode === sku && r.status !== 'Blocked')
    .map((r) =>
      r.actualRecord
        ? {
            ...r,
            quantityBottles: r.actualRecord.actualQuantity,
            startAt: r.actualRecord.actualFinish,
            finishAt: r.actualRecord.actualFinish,
          }
        : r
    );

  return ds.map((d): DispatchReviewItem => {
    if (!d.cutoff || !Number.isFinite(d.quantity) || d.quantity <= 0 || (d.unit && d.unit !== 'bottles')) {
      return { ...d, state: 'unknown' };
    }
    const cutoff = d.cutoff;
    const isBottles = (x: { quantity: number; unit?: string | null }) =>
      Number.isFinite(x.quantity) && x.quantity > 0 && (!x.unit || x.unit === 'bottles');
    const due = ds.filter((x) => x.cutoff === cutoff && isBottles(x)).reduce((s, x) => s + x.quantity, 0);
    const total =
      ds
        .filter((x) => x.cutoff && x.cutoff < cutoff && isBottles(x))
        .reduce((s, x) => s + x.quantity, 0) + due;
    const finished = runs
      .filter(
        (r) =>
          r.finishAt &&
          r.startAt &&
          r.finishAt >= r.startAt &&
          r.finishAt <= cutoff &&
          Number.isFinite(r.quantityBottles) &&
          (r.quantityBottles ?? 0) > 0
      )
      .sort((a, b) => a.finishAt!.localeCompare(b.finishAt!));
    const covered = finished.reduce((s, r) => s + (r.quantityBottles ?? 0), 0);
    let cumulative = 0;
    let completion: string | null = null;
    for (const r of finished) {
      cumulative += r.quantityBottles ?? 0;
      if (cumulative >= total) {
        completion = r.finishAt ?? null;
        break;
      }
    }
    const margin = completion
      ? (Date.parse(cutoff.slice(0, 10)) - Date.parse(completion.slice(0, 10))) / 86400000
      : null;
    return {
      ...d,
      required: total,
      covered,
      short: Math.max(0, total - covered),
      state: covered >= total ? 'covered' : 'short',
      margin,
      completion,
    };
  });
}

export function botClosed(w: PlanningWeek, day: string): boolean {
  return (w.bottlingClosedDays || []).includes(day);
}

export function botDate(r: Pick<ScheduleRun, 'runDate' | 'startAt'>): string {
  return r.runDate || r.startAt?.slice(0, 10) || '';
}

export function botGroup(w: PlanningWeek, day: string, line: string): ScheduleRun[] {
  return w.runs
    .filter((r) => r.department === 'Bottling' && botDate(r) === day && r.resourceId === line)
    .sort(
      (a, b) =>
        (a.sequence ?? 1e9) - (b.sequence ?? 1e9) || (a.startAt || '').localeCompare(b.startAt || '')
    );
}

export function botMinutes(t: string | null | undefined): number | null {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t || '')
    ? Number(t!.slice(0, 2)) * 60 + Number(t!.slice(3))
    : null;
}

export function botStamp(day: string, m: number | null): string | null {
  return m == null ? null : new Date(Date.parse(day + 'T00:00:00Z') + m * 60000).toISOString().slice(0, 16);
}

export function botBreaks(s: string | null | undefined): [number, number][] {
  return (s || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x): [number, number] => {
      const [a, b] = x.split('-').map(botMinutes);
      if (a == null || b == null || b <= a) throw Error('Breaks must be HH:MM-HH:MM');
      return [a, b];
    })
    .sort((a, b) => a[0] - b[0]);
}

export function botAdvance(
  t: number | null,
  d: number | null,
  breaks: [number, number][]
): number | null {
  if (t == null || d == null) return null;
  let cursor = t;
  let rem = d;
  for (const [a, b] of breaks) {
    if (cursor >= b) continue;
    if (cursor >= a) cursor = b;
    else if (cursor + rem > a) {
      rem -= a - cursor;
      cursor = b;
    } else break;
  }
  return cursor + rem;
}

export function botNonvegan(claim: string | null | undefined): boolean | null {
  if (!claim) return null;
  const x = claim.trim().toLowerCase();
  return /^(non[ -]?vegan|not vegan|bovine)$/.test(x) ? true : x === 'vegan' ? false : null;
}

export function botChangeover(
  l: Partial<BottlingLineSetting>,
  prior: { skuCode?: string | null; claim?: string | null; fillMl?: number | null } | null | undefined,
  r: { skuCode?: string | null; claim?: string | null; fillMl?: number | null; changeOverride?: number | null }
): { minutes: number | null; source: string; warnings: string[] } {
  const warnings: string[] = [];
  let minutes: number | null | undefined = 0;
  let source = 'First run';

  if (r.changeOverride != null) {
    minutes = r.changeOverride;
    source = 'Manual override';
  } else if (prior) {
    const prev = botNonvegan(prior.claim);
    const next = botNonvegan(r.claim);
    if (prev === true && next !== true) {
      minutes = l.nonvegan;
      source = 'Non-vegan changeover';
      if (next === null) warnings.push('Next claim unknown — review cleaning');
    } else if (prev === null || next === null) {
      minutes = l.change;
      source = 'Standard changeover';
      warnings.push('Claim / transition unknown — standard changeover assumed; review cleaning');
    } else if (prior.skuCode === r.skuCode) {
      minutes = 0;
      source = 'Same SKU';
    } else if (prior.fillMl != null && r.fillMl != null && prior.fillMl !== r.fillMl && l.format != null) {
      minutes = l.format;
      source = 'Format changeover';
    } else {
      minutes = l.change;
      source = 'Standard changeover';
      if (prior.fillMl == null || r.fillMl == null) {
        warnings.push('Fill / format unknown — standard changeover assumed');
      }
    }
  }
  if (minutes == null) warnings.push('Changeover missing — ' + source + ' not configured');
  return { minutes: minutes ?? null, source, warnings };
}

export function botDefaults(): BottlingSettings {
  return {
    lines: Object.fromEntries(
      ['Line 3', 'Line 4', 'Line 5'].map((l) => [
        l,
        {
          start: '07:00',
          end: '16:30',
          change: 15,
          nonvegan: null,
          format: null,
          staff: 3,
          lead: null,
          breaks: '',
        },
      ])
    ),
    rates: Object.fromEntries(
      Object.entries(BOTTLING_REFERENCE.rates).map(([k, v]) => [
        k,
        new Set(v.map((x) => x.value)).size === 1 ? v[0].value : null,
      ])
    ),
    products: clone(BOTTLING_REFERENCE.products),
    ibcLitres: 800,
    bbdBase: '',
    validated: false,
  };
}

export function botSettings(db: PlanningDatabase, w: PlanningWeek): BottlingSettings {
  const s = w.bottlingSettings || botDefaults();
  const lines = { ...s.lines };
  for (const resource of configForWeek(db, w).resources.filter(
    (r) => r.active && r.department === 'Bottling'
  )) {
    if (!Object.hasOwn(lines, resource.id)) {
      Object.defineProperty(lines, resource.id, {
        value: { ...botDefaults().lines['Line 3'] },
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  const products = { ...s.products };
  for (const sku of ['01-TSGS-60', '01-TSIS-60']) {
    if (products[sku]?.fillMl === 610) {
      products[sku] = { ...products[sku], fillMl: 62 };
    }
  }
  return { ...s, lines, products };
}

export function botLineShift(
  db: PlanningDatabase,
  w: PlanningWeek,
  day: string,
  line: string
): Partial<BottlingLineSetting> {
  return {
    ...(botSettings(db, w).lines[line] || {}),
    ...(w.bottlingShifts?.[day]?.[line] || {}),
  };
}

export function botCalculate(
  db: PlanningDatabase,
  w: PlanningWeek,
  rs: ScheduleRun[],
  day: string,
  line: string
): ScheduleRun[] {
  const s = botSettings(db, w);
  const l = botLineShift(db, w, day, line);
  const breaks = botBreaks(l.breaks);
  const out: ScheduleRun[] = [];
  let cursor = botMinutes(l.start);
  let prior: ScheduleRun | null = null;

  for (const r of rs) {
    if (!r.autoSchedule) {
      out.push(r);
      cursor =
        r.finishAt && r.finishAt.slice(0, 10) === day ? botMinutes(r.finishAt.slice(11, 16)) : null;
      prior = r;
      continue;
    }
    const p = (r.skuCode ? s.products[r.skuCode] : undefined) || {};
    const bpm = s.rates[line + '|' + (r.skuCode || '')] ?? null;
    const claim = p.claim || null;
    const transition = botChangeover(l, prior, { ...r, claim, fillMl: p.fillMl });
    const change = transition.minutes;
    const warning = [...transition.warnings];
    if (!bpm) warning.push('Target BPM missing');
    if (!claim) warning.push('Claim missing');

    let start = botAdvance(cursor, change, breaks);
    if (start != null) start = botAdvance(start, 0, breaks);
    const durationMin = bpm && bpm > 0 && r.quantityBottles != null ? Math.ceil(r.quantityBottles / bpm) : null;
    const finish = botAdvance(start, durationMin, breaks);

    if (start == null) warning.push('Start unresolved');
    const shiftEnd = botMinutes(l.end);
    if (finish != null && shiftEnd != null && finish > shiftEnd) warning.push('Beyond shift');
    if (botNonvegan(claim) === true) warning.push('Non-vegan clean-down / release review');

    const prep = w.runs.find(
      (x) => x.department === 'Prep' && x.id === r.prepRunId && x.skuCode === r.skuCode
    );
    const pressingDate = prep?.startAt?.slice(0, 10) || prep?.runDate || null;
    const base = s.bbdBase === 'pressing' ? pressingDate : s.bbdBase === 'bottling' ? day : null;
    const bbd =
      base && p.bbdDays != null && Number.isInteger(p.bbdDays)
        ? new Date(Date.parse(base) + p.bbdDays * 86400000).toISOString().slice(0, 10)
        : null;

    if (!l.breaks) warning.push('Break allowance unconfirmed');
    const startStamp = botStamp(day, start);
    if (prep && prep.finishAt && startStamp && prep.finishAt > startStamp) {
      warning.push('Juice not ready at start');
    }

    const batchRef = prep
      ? prep.batchRef || formatJulianBatch(prep.skuCode || r.skuCode, pressingDate) || null
      : null;

    const x: ScheduleRun = {
      ...r,
      startAt: startStamp,
      finishAt: botStamp(day, finish),
      bpm,
      fillMl: p.fillMl ?? null,
      claim,
      changeover: change,
      productionOperators: l.staff ?? null,
      leadOperators: l.lead ?? null,
      ibcLitres: s.ibcLitres,
      batchRef,
      pressingDate,
      bbd,
      juiceAvailable: prep?.finishAt || null,
      planningWarning: [
        ...warning,
        ...(!prep ? ['Awaiting Pressing allocation'] : []),
        ...(!bbd ? ['BBD rule/date unconfirmed'] : []),
      ].join('; '),
    };
    out.push(x);
    cursor = finish;
    prior = x;
  }
  return out;
}

export function botRecalculateGroup(
  db: PlanningDatabase,
  w: PlanningWeek,
  day: string,
  line: string
): void {
  if (botClosed(w, day)) return;
  const rs = botGroup(w, day, line);
  botCalculate(db, w, rs, day, line).forEach((x, i) => {
    if (!x.autoSchedule) return;
    const old = rs[i];
    if (JSON.stringify(x) !== JSON.stringify(old)) {
      const updated = record(w, x, old);
      w.runs = w.runs.map((r) => (r.id === old.id ? updated : r));
      w.events.push({
        recordId: old.id,
        oldValue: old,
        newValue: updated,
        timestamp: updated.modifiedAt,
        reason: 'Bottling calculation',
      });
    }
  });
}

export function botRecalculate(db: PlanningDatabase, w: PlanningWeek): void {
  if (w.status && w.status !== 'Draft') return;
  const lines = new Set(w.runs.filter((r) => r.department === 'Bottling').map((r) => r.resourceId).filter(Boolean) as string[]);
  for (const day of bottlingDays(w)) {
    for (const line of lines) {
      botRecalculateGroup(db, w, day, line);
    }
  }
}

export function botSetShift(
  db: PlanningDatabase,
  w: PlanningWeek,
  day: string,
  line: string,
  shift: BottlingShiftOverride | null
): void {
  if (w.status !== 'Draft' || botClosed(w, day)) throw Error('Only open draft days can change shifts');
  if (!bottlingDays(w).includes(day) || !line || ['__proto__', 'constructor', 'prototype'].includes(line)) {
    throw Error('Invalid day or line');
  }
  if (
    shift !== null &&
    (botMinutes(shift.start) == null ||
      botMinutes(shift.end) == null ||
      botMinutes(shift.end)! <= botMinutes(shift.start)!)
  ) {
    throw Error('Enter a valid start and finish on the same day. Finish must be after start.');
  }
  if (
    shift?.lead !== undefined &&
    shift.lead !== null &&
    (!Number.isSafeInteger(shift.lead) || shift.lead < 0)
  ) {
    throw Error('Lead OP must be a non-negative whole number');
  }
  const old = w.bottlingShifts?.[day]?.[line] || null;
  if (JSON.stringify(old) === JSON.stringify(shift)) return;
  w.bottlingShifts ??= {};
  w.bottlingShifts[day] ??= {};
  if (shift) {
    w.bottlingShifts[day][line] = {
      start: shift.start,
      end: shift.end,
      ...(shift.lead !== undefined ? { lead: shift.lead } : {}),
    };
  } else {
    delete w.bottlingShifts[day][line];
  }
  if (!Object.keys(w.bottlingShifts[day]).length) delete w.bottlingShifts[day];
  w.events.push({
    recordId: w.id,
    oldValue: old,
    newValue: shift,
    day,
    resourceId: line,
    reason: 'Bottling daily shift override',
    timestamp: new Date().toISOString(),
  });
  botRecalculateGroup(db, w, day, line);
}

export function botCloseDay(
  w: PlanningWeek,
  day: string,
  entries: { id: string; quantity: number | null; finish: string }[]
): void {
  if (w.status !== 'Draft' || !bottlingDays(w).includes(day) || botClosed(w, day)) {
    throw Error('Day cannot be closed');
  }
  const rs = w.runs.filter((r) => r.department === 'Bottling' && botDate(r) === day);
  if (!rs.length || entries.length !== rs.length || new Set(entries.map((e) => e.id)).size !== rs.length) {
    throw Error('Record every run');
  }
  const updates = rs.map((r) => {
    const e = entries.find((x) => x.id === r.id);
    if (
      !e ||
      e.quantity == null ||
      !Number.isSafeInteger(e.quantity) ||
      e.quantity < 0 ||
      !Number.isSafeInteger(r.quantityBottles)
    ) {
      throw Error('Enter actual whole bottles for every run');
    }
    if (
      e.finish &&
      (!/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(e.finish) ||
        !validDate(e.finish.slice(0, 10)) ||
        e.finish.slice(0, 10) < day)
    ) {
      throw Error('Invalid actual finish');
    }
    return record<ScheduleRun>(
      w,
      {
        ...r,
        actualRecord: {
          id: globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2),
          weekId: w.id,
          runId: r.id,
          actualQuantity: e.quantity,
          unit: 'bottles' as const,
          actualFinish: e.finish || null,
          source: 'Manual day closure',
        },
      },
      r
    );
  });
  w.bottlingClosedDays = [...(w.bottlingClosedDays || []), day];
  for (const r of updates) {
    const old = w.runs.find((x) => x.id === r.id);
    w.runs = w.runs.map((x) => (x.id === r.id ? r : x));
    w.events.push({
      recordId: r.id,
      oldValue: old,
      newValue: r,
      reason: 'Bottling day closure',
      timestamp: r.modifiedAt,
    });
  }
}

export function botCarryQueue(w: PlanningWeek): { run: ScheduleRun; quantity: number }[] {
  return w.runs
    .filter((r) => r.department === 'Bottling' && r.actualRecord)
    .map((r) => ({
      run: r,
      quantity: Math.max(
        0,
        (r.quantityBottles ?? 0) -
          r.actualRecord!.actualQuantity -
          w.runs.filter((x) => x.carryFrom === r.id).reduce((s, x) => s + (x.quantityBottles ?? 0), 0)
      ),
    }))
    .filter((x) => x.quantity > 0);
}

export function botCarrySchedule(
  db: PlanningDatabase,
  w: PlanningWeek,
  id: string,
  day: string,
  line: string
): ScheduleRun {
  const item = botCarryQueue(w).find((x) => x.run.id === id);
  if (
    w.status !== 'Draft' ||
    !item ||
    !bottlingDays(w).includes(day) ||
    day <= botDate(item.run) ||
    botClosed(w, day) ||
    !Object.hasOwn(botSettings(db, w).lines, line)
  ) {
    throw Error('Choose a later open day and configured line in this week');
  }
  const r = item.run;
  const next = record(
    w,
    {
      department: 'Bottling' as const,
      skuCode: r.skuCode,
      quantityBottles: item.quantity,
      runDate: day,
      resourceId: line,
      prepRunId: r.prepRunId || null,
      carryFrom: r.id,
      autoSchedule: true,
      sequence: Math.max(-1, ...botGroup(w, day, line).map((x) => x.sequence ?? 0)) + 1,
      notes: 'Carryover — review juice availability and shelf life before use',
      status: 'Draft',
    },
    null
  );
  w.runs.push(next);
  w.events.push({
    recordId: next.id,
    oldValue: null,
    newValue: next,
    reason: 'Carryover scheduled',
    timestamp: next.modifiedAt,
  });
  botRecalculate(db, w);
  return next;
}

export function botShiftSplit(
  db: PlanningDatabase,
  w: PlanningWeek,
  r: ScheduleRun
): BottlingSplit | null {
  const day = botDate(r);
  const shift = botLineShift(db, w, day, r.resourceId || '');
  const start = botMinutes(shift.start);
  const end = botMinutes(shift.end);
  if (
    !r.autoSchedule ||
    r.actualRecord ||
    !r.startAt ||
    !r.finishAt ||
    !Number.isSafeInteger(r.quantityBottles) ||
    (r.quantityBottles ?? 0) <= 0 ||
    !(r.bpm != null && r.bpm > 0) ||
    !Number.isFinite(r.bpm) ||
    start == null ||
    end == null ||
    end <= start
  ) {
    return null;
  }
  const a = (Date.parse(r.startAt + 'Z') - Date.parse(day + 'T00:00Z')) / 60000;
  const b = (Date.parse(r.finishAt + 'Z') - Date.parse(day + 'T00:00Z')) / 60000;
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < start || b < a) return null;

  let minutes = Math.max(0, Math.min(end, b) - a);
  let last = a;
  for (const [x, y] of botBreaks(shift.breaks)) {
    const lo = Math.max(a, x, last);
    const hi = Math.min(end, b, y);
    if (hi > lo) {
      minutes -= hi - lo;
      last = hi;
    }
  }
  const qty = r.quantityBottles!;
  const achievable = b <= end ? qty : Math.min(qty, Math.max(0, Math.floor(minutes * r.bpm + 1e-8)));
  return { achievable, remaining: qty - achievable };
}

export function botReturnOverflow(db: PlanningDatabase, w: PlanningWeek, id: string): number {
  const r = w.runs.find((x) => x.id === id && x.department === 'Bottling');
  if (w.status !== 'Draft' || !r || r.actualRecord || botClosed(w, botDate(r))) {
    throw Error('Only open draft runs can return overflow.');
  }
  const split = botShiftSplit(db, w, r);
  if (!split || !split.remaining) throw Error('No calculable overflow to return.');
  const next = clone(w);
  const updated = split.achievable ? record(next, { ...r, quantityBottles: split.achievable }, r) : null;
  next.runs = next.runs.flatMap((x) => (x.id === id ? (updated ? [updated] : []) : [x]));
  next.events.push({
    recordId: id,
    oldValue: r,
    newValue: updated,
    reason: 'Return planned shift overflow to queue',
    timestamp: new Date().toISOString(),
  });
  botRecalculateGroup(db, next, botDate(r), r.resourceId || '');
  Object.assign(w, next);
  return split.remaining;
}

export function botDisplayTime(day: string, stamp: string): string {
  const n = Math.round((Date.parse(stamp.slice(0, 10)) - Date.parse(day)) / 86400000);
  return stamp.slice(11, 16) + (n ? ` (${n > 0 ? '+' : ''}${n} day${Math.abs(n) === 1 ? '' : 's'})` : '');
}

export function botOffset(day: string, stamp: string | null | undefined): number | null {
  if (!stamp) return null;
  const n = (Date.parse(stamp + 'Z') - Date.parse(day + 'T00:00Z')) / 60000;
  return Number.isFinite(n) ? n : null;
}

export function botMoveRun(
  db: PlanningDatabase,
  w: PlanningWeek,
  id: string,
  day: string,
  line: string,
  before: string | null = null
): void {
  const r = w.runs.find((x) => x.id === id && x.department === 'Bottling');
  if (
    w.status !== 'Draft' ||
    !r ||
    r.actualRecord ||
    botClosed(w, botDate(r)) ||
    botClosed(w, day) ||
    !bottlingDays(w).includes(day) ||
    !Object.hasOwn(botSettings(db, w).lines, line)
  ) {
    throw Error('Choose an open draft day and configured line.');
  }
  if (!r.autoSchedule) throw Error('Edit legacy manually timed runs before moving them.');
  if (r.carryFrom) {
    const parent = w.runs.find((x) => x.id === r.carryFrom);
    if (!parent || day <= botDate(parent)) {
      throw Error('Carryover must remain after its original day.');
    }
  }
  const source = botGroup(w, botDate(r), r.resourceId || '');
  const target = botGroup(w, day, line);
  if ([...source, ...target].some((x) => !x.autoSchedule || x.actualRecord)) {
    throw Error('Cannot reorder a group containing closed or manually timed runs.');
  }
  if (before === id) return;
  const destination = target.filter((x) => x.id !== id);
  const at = before ? destination.findIndex((x) => x.id === before) : destination.length;
  if (at < 0) throw Error('Drop target changed. Try again.');
  destination.splice(at, 0, { ...r, runDate: day, resourceId: line });

  const next = clone(w);
  const write = (group: ScheduleRun[]) =>
    group.forEach((x, i) => {
      const old = next.runs.find((y) => y.id === x.id)!;
      if (old.sequence === i && old.runDate === x.runDate && old.resourceId === x.resourceId) return;
      const updated = record(next, { ...x, sequence: i }, old);
      next.runs = next.runs.map((y) => (y.id === x.id ? updated : y));
      next.events.push({
        recordId: x.id,
        oldValue: old,
        newValue: updated,
        reason: 'Timeline move',
        timestamp: updated.modifiedAt,
      });
    });

  if (botDate(r) !== day || r.resourceId !== line) {
    write(source.filter((x) => x.id !== id));
  }
  write(destination);
  botRecalculate(db, next);
  Object.assign(w, next);
}

export function botMoveOverflow(
  db: PlanningDatabase,
  w: PlanningWeek,
  id: string,
  day: string,
  line: string,
  before: string | null = null
): number {
  const r = w.runs.find((x) => x.id === id && x.department === 'Bottling');
  if (
    w.status !== 'Draft' ||
    !r ||
    r.actualRecord ||
    botClosed(w, botDate(r)) ||
    botClosed(w, day) ||
    !bottlingDays(w).includes(day) ||
    !Object.hasOwn(botSettings(db, w).lines, line)
  ) {
    throw Error('Choose an open draft day and configured line.');
  }
  const split = botShiftSplit(db, w, r);
  if (!split || !split.remaining) throw Error('No calculable overflow to move.');
  if (!split.achievable) {
    if (before === id) throw Error('Choose a different position for this overflow.');
    botMoveRun(db, w, id, day, line, before);
    return split.remaining;
  }
  const next = clone(w);
  const kept = record(next, { ...r, quantityBottles: split.achievable }, r);
  const moved = record(
    next,
    {
      ...r,
      quantityBottles: split.remaining,
      changeOverride: null,
      sequence: Math.max(-1, ...botGroup(next, botDate(r), r.resourceId || '').map((x) => x.sequence ?? 0)) + 1,
    },
    null
  );
  next.runs = next.runs.map((x) => (x.id === id ? kept : x));
  next.runs.push(moved);
  for (const [old, value] of [
    [r, kept],
    [null, moved],
  ] as const) {
    next.events.push({
      recordId: value.id,
      oldValue: old,
      newValue: value,
      reason: 'Split planned shift overflow for move',
      timestamp: value.modifiedAt,
    });
  }
  botMoveRun(db, next, moved.id, day, line, before);
  botRecalculate(db, next);
  Object.assign(w, next);
  return split.remaining;
}

export function botRequirementSummaryData(w: PlanningWeek, balance: BottlingBalanceItem[]) {
  const required = w.manufacturing.reduce((s, r) => s + r.quantityBottles, 0);
  const planned = balance.reduce((s, r) => s + (r.planned ?? 0), 0);
  const short = balance.reduce((s, r) => s + Math.max(0, r.remaining ?? 0), 0);
  const reviews = balance.flatMap((r) => botDispatchReview(w, r.skuCode)).filter((r) => r.cutoff);
  const red = reviews.filter((r) => r.state === 'short' || r.margin === 0).length;
  const amber = reviews.filter((r) => r.state === 'covered' && r.margin === 1).length;
  return { required, planned, short, red, amber };
}
