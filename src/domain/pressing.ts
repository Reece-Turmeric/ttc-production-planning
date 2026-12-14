import { WORKBOOK_REFERENCE } from '../data/references';
import {
  botAdvance,
  botBreaks,
  botChangeover,
  botDate,
  botDisplayTime,
  botMinutes,
  botNonvegan,
  botOffset,
  botRecalculate,
  botSettings,
  botStamp,
} from './bottling';
import { bottlingDays } from './calendar';
import { configForWeek } from './configuration';
import { record } from './planner';
import type {
  BottlingSplit,
  PlanningDatabase,
  PlanningWeek,
  PressingBalanceItem,
  PressingLineSetting,
  PressingSettings,
  PressingShiftOverride,
  ScheduleRun,
} from './types';
import { clone, formatJulianBatch, validDate } from './utils';

export const PRESSING_LINES = ['Cutting Line', 'Press'] as const;

export function prepClosed(w: PlanningWeek, day: string): boolean {
  return (w.pressingClosedDays || []).includes(day);
}

export function prepDate(r: Pick<ScheduleRun, 'runDate' | 'startAt'>): string {
  return botDate(r);
}

export function prepLineName(r: Pick<ScheduleRun, 'resourceId'>): string {
  return r.resourceId || 'Press';
}

export function prepGroup(w: PlanningWeek, day: string, line: string): ScheduleRun[] {
  return w.runs
    .filter((r) => r.department === 'Prep' && prepDate(r) === day && prepLineName(r) === line)
    .sort(
      (a, b) =>
        (a.sequence ?? 1e9) - (b.sequence ?? 1e9) || (a.startAt || '').localeCompare(b.startAt || '')
    );
}

export function prepHours(r: ScheduleRun): number | null {
  if (r.juiceLitres != null && r.rateLph != null && r.rateLph > 0) {
    return r.juiceLitres / r.rateLph;
  }
  if (r.startAt && r.finishAt && Date.parse(r.finishAt) >= Date.parse(r.startAt)) {
    return (Date.parse(r.finishAt) - Date.parse(r.startAt)) / 3600000;
  }
  return null;
}

export function prepDefaults(): PressingSettings {
  const rates: Record<string, number | null> = {};
  for (const v of WORKBOOK_REFERENCE.values) {
    if (v.settingKey === 'pressRate' && v.skuCode) {
      rates[`Press|${v.skuCode}`] = v.typedValue;
    }
  }
  return {
    lines: {
      'Cutting Line': {
        start: '05:30',
        end: '16:30',
        change: 15,
        nonvegan: 30,
        staff: 2,
        lead: 1,
        breaks: '',
      },
      Press: {
        start: '06:00',
        end: '17:00',
        change: 15,
        nonvegan: 30,
        staff: 2,
        lead: 1,
        breaks: '',
      },
    },
    rates,
    ibcLitres: 800,
    validated: false,
  };
}

export function prepSettings(db: PlanningDatabase, w: PlanningWeek): PressingSettings {
  const defaults = prepDefaults();
  const s = w.pressingSettings || db.pressingDefaults || defaults;
  const lines: Record<string, PressingLineSetting> = { ...defaults.lines, ...s.lines };
  for (const resource of configForWeek(db, w).resources.filter(
    (r) => r.active && r.department === 'Prep'
  )) {
    if (!Object.hasOwn(lines, resource.id)) {
      lines[resource.id] = { ...defaults.lines.Press };
    }
  }
  return {
    lines,
    rates: { ...defaults.rates, ...s.rates },
    ibcLitres: s.ibcLitres ?? defaults.ibcLitres,
    validated: s.validated,
  };
}

export function prepLineShift(
  db: PlanningDatabase,
  w: PlanningWeek,
  day: string,
  line: string
): Partial<PressingLineSetting> {
  return {
    ...(prepSettings(db, w).lines[line] || {}),
    ...(w.pressingShifts?.[day]?.[line] || {}),
  };
}

export function prepBalance(db: PlanningDatabase, w: PlanningWeek): PressingBalanceItem[] {
  const runs = w.runs.filter((r) => r.department === 'Prep');
  const products = botSettings(db, w).products;
  const skus = [
    ...new Set(
      [...w.manufacturing.map((r) => r.skuCode), ...runs.map((r) => r.skuCode)].filter(
        (x): x is string => Boolean(x)
      )
    ),
  ];

  const sumLine = (rs: ScheduleRun[]) => {
    const produced = rs.reduce((s, r) => s + (r.actualRecord?.actualQuantity ?? 0), 0);
    const future = rs.filter((r) => !r.actualRecord);
    const futurePlanned = future.some((r) => r.unitsPlanned == null)
      ? null
      : future.reduce((s, r) => s + (r.unitsPlanned ?? 0), 0);
    const planned = futurePlanned === null ? null : produced + futurePlanned;
    return { produced, futurePlanned, planned };
  };

  return skus.map((skuCode) => {
    const requirement = w.manufacturing.find((r) => r.skuCode === skuCode);
    const skuRuns = runs.filter((r) => r.skuCode === skuCode);
    const pressStats = sumLine(skuRuns.filter((r) => prepLineName(r) === 'Press'));
    const cutStats = sumLine(skuRuns.filter((r) => prepLineName(r) === 'Cutting Line'));
    const fillMl = products[skuCode]?.fillMl ?? null;
    const requiredLitres =
      requirement && fillMl && fillMl > 0
        ? Math.round(((requirement.quantityBottles * fillMl) / 1000) * 100) / 100
        : null;

    return {
      skuCode,
      requirement,
      fillMl,
      requiredLitres,
      pressPlanned: pressStats.planned,
      pressProduced: pressStats.produced,
      pressFuturePlanned: pressStats.futurePlanned,
      pressRemaining:
        requirement && pressStats.planned !== null
          ? requirement.quantityBottles - pressStats.planned
          : null,
      cutPlanned: cutStats.planned,
      cutProduced: cutStats.produced,
      cutFuturePlanned: cutStats.futurePlanned,
      cutRemaining:
        requirement && cutStats.planned !== null
          ? requirement.quantityBottles - cutStats.planned
          : null,
    };
  });
}

export interface PressingBottlingCheck {
  earliestBottlingStart: string | null;
  earliestPressFinish: string | null;
  bottlingQty: number;
  pressQty: number;
  state: 'none' | 'ready' | 'late' | 'short' | 'unknown';
}

export function prepBottlingReview(w: PlanningWeek, sku: string): PressingBottlingCheck {
  const botRuns = w.runs
    .filter((r) => r.department === 'Bottling' && r.skuCode === sku && r.status !== 'Blocked')
    .sort((a, b) => (a.startAt || '9999').localeCompare(b.startAt || '9999'));
  if (!botRuns.length) {
    return {
      earliestBottlingStart: null,
      earliestPressFinish: null,
      bottlingQty: 0,
      pressQty: 0,
      state: 'none',
    };
  }
  const bottlingQty = botRuns.reduce(
    (s, r) => s + (r.actualRecord ? r.actualRecord.actualQuantity : r.quantityBottles ?? 0),
    0
  );
  const pressRuns = w.runs
    .filter(
      (r) =>
        r.department === 'Prep' &&
        prepLineName(r) === 'Press' &&
        r.skuCode === sku &&
        r.status !== 'Blocked'
    )
    .sort((a, b) => (a.finishAt || '9999').localeCompare(b.finishAt || '9999'));
  const pressQty = pressRuns.reduce(
    (s, r) => s + (r.actualRecord ? r.actualRecord.actualQuantity : r.unitsPlanned ?? 0),
    0
  );
  const earliestBottlingStart = botRuns[0]?.startAt || null;
  const earliestPressFinish = pressRuns[0]?.finishAt || null;

  let state: PressingBottlingCheck['state'] = 'ready';
  if (!pressRuns.length || pressQty < bottlingQty) {
    state = 'short';
  } else if (!earliestBottlingStart || !earliestPressFinish) {
    state = 'unknown';
  } else if (botRuns.some(r => !r.startAt) || pressRuns.some(r => !(r.actualRecord?.actualFinish || r.finishAt))) {
    state = 'unknown';
  } else if (botRuns.some((r,i) => pressRuns.filter(p => (p.actualRecord?.actualFinish || p.finishAt!) <= r.startAt!).reduce((s,p)=>s+(p.actualRecord?.actualQuantity ?? p.unitsPlanned ?? 0),0) < botRuns.slice(0,i+1).reduce((s,b)=>s+(b.actualRecord?.actualQuantity ?? b.quantityBottles ?? 0),0))) {
    state = 'late';
  }

  return {
    earliestBottlingStart,
    earliestPressFinish,
    bottlingQty,
    pressQty,
    state,
  };
}

export function prepCalculate(
  db: PlanningDatabase,
  w: PlanningWeek,
  rs: ScheduleRun[],
  day: string,
  line: string
): ScheduleRun[] {
  const s = prepSettings(db, w);
  const b = botSettings(db, w);
  const l = prepLineShift(db, w, day, line);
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

    const p = (r.skuCode ? b.products[r.skuCode] : undefined) || {};
    const rateLph = s.rates[`${line}|${r.skuCode || ''}`] ?? null;
    const claim = p.claim || r.claim || null;
    const transition = botChangeover(
      { change: l.change ?? null, nonvegan: l.nonvegan ?? null, format: l.change ?? null },
      prior,
      { ...r, claim, fillMl: p.fillMl }
    );
    const change = transition.minutes;
    const warning = [...transition.warnings];

    const units = r.unitsPlanned ?? r.quantityBottles ?? null;
    const fillMl = p.fillMl ?? r.fillMl ?? null;
    const juiceLitres =
      units != null && fillMl != null && fillMl > 0
        ? Math.round(((units * fillMl) / 1000) * 100) / 100
        : r.juiceLitres ?? null;
    const ibcs =
      juiceLitres != null && s.ibcLitres != null && s.ibcLitres > 0
        ? Math.round((juiceLitres / s.ibcLitres) * 100) / 100
        : null;

    if (!rateLph) warning.push(`Target L/h missing (${line})`);
    if (!fillMl) warning.push('Fill ml missing');

    let start = botAdvance(cursor, change, breaks);
    if (start != null) start = botAdvance(start, 0, breaks);
    const durationMin =
      juiceLitres != null && rateLph != null && rateLph > 0
        ? Math.ceil(Math.round(((juiceLitres * 60) / rateLph) * 1e9) / 1e9)
        : null;
    const finish = botAdvance(start, durationMin, breaks);

    if (start == null) warning.push('Start unresolved');
    const shiftEnd = botMinutes(l.end);
    if (finish != null && shiftEnd != null && finish > shiftEnd) warning.push('Beyond shift');
    if (botNonvegan(claim) === true) warning.push('Non-vegan clean-down / release review');
    if (!l.breaks) warning.push('Break allowance unconfirmed');

    const startStamp = botStamp(day, start);
    const finishStamp = botStamp(day, finish);

    if (line === 'Press' && r.skuCode) {
      const cutRuns = w.runs.filter(
        (x) =>
          x.department === 'Prep' &&
          prepLineName(x) === 'Cutting Line' &&
          x.skuCode === r.skuCode &&
          x.status !== 'Blocked'
      );
      if (cutRuns.length && startStamp) {
        const latestCut = cutRuns
          .map((x) => x.actualRecord?.actualFinish || x.finishAt)
          .filter((x): x is string => Boolean(x))
          .sort()
          .at(-1);
        if (latestCut && latestCut > startStamp) {
          warning.push('Overlapping cutting: confirm sufficient tote bins available at press start');
        }
      }
    }

    const prevAuto = formatJulianBatch(r.skuCode, r.pressingDate || r.runDate || r.startAt);
    const dayAuto = formatJulianBatch(r.skuCode, day);
    const batchRef =
      dayAuto && (!r.batchRef || (prevAuto && r.batchRef === prevAuto))
        ? dayAuto
        : r.batchRef || dayAuto || null;

    const bbd =
      line !== 'Cutting Line' && p.bbdDays != null && Number.isInteger(p.bbdDays)
        ? new Date(Date.parse(day) + p.bbdDays * 86400000).toISOString().slice(0, 10)
        : null;

    const x: ScheduleRun = {
      ...r,
      resourceId: line,
      runDate: day,
      pressingDate: day,
      unitsPlanned: units,
      fillMl,
      juiceLitres,
      ibcs,
      rateLph,
      claim,
      changeover: change,
      productionOperators: l.staff ?? null,
      leadOperators: l.lead ?? null,
      ibcLitres: s.ibcLitres,
      batchRef,
      bbd,
      startAt: startStamp,
      finishAt: finishStamp,
      planningWarning: warning.join('; '),
    };
    out.push(x);
    cursor = finish;
    prior = x;
  }

  return out;
}

export function prepRecalculateGroup(
  db: PlanningDatabase,
  w: PlanningWeek,
  day: string,
  line: string
): void {
  if (prepClosed(w, day)) return;
  const rs = prepGroup(w, day, line);
  prepCalculate(db, w, rs, day, line).forEach((x, i) => {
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
        reason: 'Pressing calculation',
      });
    }
  });
}

export function prepRecalculate(db: PlanningDatabase, w: PlanningWeek): void {
  if (w.status && w.status !== 'Draft') return;
  const lines = [
    'Cutting Line',
    'Press',
    ...[
      ...new Set(
        w.runs
          .filter((r) => r.department === 'Prep')
          .map((r) => prepLineName(r))
          .filter((l) => l !== 'Cutting Line' && l !== 'Press')
      ),
    ],
  ];
  for (const day of bottlingDays(w)) {
    for (const line of lines) {
      prepRecalculateGroup(db, w, day, line);
    }
  }
  botRecalculate(db, w);
}

export function prepSetShift(
  db: PlanningDatabase,
  w: PlanningWeek,
  day: string,
  line: string,
  shift: PressingShiftOverride | null
): void {
  if (w.status !== 'Draft' || prepClosed(w, day)) {
    throw Error('Only open draft days can change shifts');
  }
  if (
    !bottlingDays(w).includes(day) ||
    !line ||
    ['__proto__', 'constructor', 'prototype'].includes(line)
  ) {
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
  const old = w.pressingShifts?.[day]?.[line] || null;
  if (JSON.stringify(old) === JSON.stringify(shift)) return;
  w.pressingShifts ??= {};
  w.pressingShifts[day] ??= {};
  if (shift) {
    w.pressingShifts[day][line] = {
      start: shift.start,
      end: shift.end,
      ...(shift.lead !== undefined ? { lead: shift.lead } : {}),
    };
  } else {
    delete w.pressingShifts[day][line];
  }
  if (!Object.keys(w.pressingShifts[day]).length) delete w.pressingShifts[day];
  w.events.push({
    recordId: w.id,
    oldValue: old,
    newValue: shift,
    day,
    resourceId: line,
    reason: 'Pressing daily shift override',
    timestamp: new Date().toISOString(),
  });
  prepRecalculate(db, w);
}

export function prepCloseDay(
  w: PlanningWeek,
  day: string,
  entries: { id: string; quantity: number | null; finish: string }[]
): void {
  if (w.status !== 'Draft' || !bottlingDays(w).includes(day) || prepClosed(w, day)) {
    throw Error('Day cannot be closed');
  }
  const rs = w.runs.filter((r) => r.department === 'Prep' && prepDate(r) === day);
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
      !Number.isSafeInteger(r.unitsPlanned)
    ) {
      throw Error('Enter actual whole bottle equivalents for every run');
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
          id:
            globalThis.crypto?.randomUUID?.() ??
            Date.now().toString(36) + Math.random().toString(36).slice(2),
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
  w.pressingClosedDays = [...(w.pressingClosedDays || []), day];
  for (const r of updates) {
    const old = w.runs.find((x) => x.id === r.id);
    w.runs = w.runs.map((x) => (x.id === r.id ? r : x));
    w.events.push({
      recordId: r.id,
      oldValue: old,
      newValue: r,
      reason: 'Pressing day closure',
      timestamp: r.modifiedAt,
    });
  }
}

export function prepCarryQueue(w: PlanningWeek): { run: ScheduleRun; quantity: number }[] {
  return w.runs
    .filter((r) => r.department === 'Prep' && r.actualRecord)
    .map((r) => ({
      run: r,
      quantity: Math.max(
        0,
        (r.unitsPlanned ?? 0) -
          r.actualRecord!.actualQuantity -
          w.runs
            .filter((x) => x.carryFrom === r.id)
            .reduce((s, x) => s + (x.unitsPlanned ?? 0), 0)
      ),
    }))
    .filter((x) => x.quantity > 0);
}

export function prepCarrySchedule(
  db: PlanningDatabase,
  w: PlanningWeek,
  id: string,
  day: string,
  line: string
): ScheduleRun {
  const item = prepCarryQueue(w).find((x) => x.run.id === id);
  if (
    w.status !== 'Draft' ||
    !item ||
    !bottlingDays(w).includes(day) ||
    day <= prepDate(item.run) ||
    prepClosed(w, day) ||
    !Object.hasOwn(prepSettings(db, w).lines, line)
  ) {
    throw Error('Choose a later open day and configured line in this week');
  }
  const r = item.run;
  const next = record(
    w,
    {
      department: 'Prep' as const,
      skuCode: r.skuCode,
      unitsPlanned: item.quantity,
      asm: r.asm || null,
      linkedTo: r.linkedTo || 'Carryover',
      runDate: day,
      resourceId: line,
      carryFrom: r.id,
      autoSchedule: true,
      sequence: Math.max(-1, ...prepGroup(w, day, line).map((x) => x.sequence ?? 0)) + 1,
      notes: 'Carryover — review raw material readiness and pressing date',
      status: 'Draft',
    },
    null
  );
  w.runs.push(next);
  w.events.push({
    recordId: next.id,
    oldValue: null,
    newValue: next,
    reason: 'Pressing carryover scheduled',
    timestamp: next.modifiedAt,
  });
  prepRecalculate(db, w);
  return next;
}

export function prepShiftSplit(
  db: PlanningDatabase,
  w: PlanningWeek,
  r: ScheduleRun
): BottlingSplit | null {
  const day = prepDate(r);
  const line = prepLineName(r);
  const shift = prepLineShift(db, w, day, line);
  const start = botMinutes(shift.start);
  const end = botMinutes(shift.end);
  const qty = r.unitsPlanned ?? null;
  if (
    !r.autoSchedule ||
    r.actualRecord ||
    !r.startAt ||
    !r.finishAt ||
    !Number.isSafeInteger(qty) ||
    (qty ?? 0) <= 0 ||
    !(r.rateLph != null && r.rateLph > 0) ||
    !(r.fillMl != null && r.fillMl > 0) ||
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
  const bottlesPerMin = ((r.rateLph! / 60) * 1000) / r.fillMl!;
  const achievable =
    b <= end ? qty! : Math.min(qty!, Math.max(0, Math.floor(minutes * bottlesPerMin + 1e-8)));
  return { achievable, remaining: qty! - achievable };
}

export function prepReturnOverflow(db: PlanningDatabase, w: PlanningWeek, id: string): number {
  const r = w.runs.find((x) => x.id === id && x.department === 'Prep');
  if (w.status !== 'Draft' || !r || r.actualRecord || prepClosed(w, prepDate(r))) {
    throw Error('Only open draft runs can return overflow.');
  }
  const split = prepShiftSplit(db, w, r);
  if (!split || !split.remaining) throw Error('No calculable overflow to return.');
  const next = clone(w);
  const updated = split.achievable
    ? record(next, { ...r, unitsPlanned: split.achievable }, r)
    : null;
  next.runs = next.runs.flatMap((x) => (x.id === id ? (updated ? [updated] : []) : [x]));
  next.events.push({
    recordId: id,
    oldValue: r,
    newValue: updated,
    reason: 'Return planned shift overflow to pressing queue',
    timestamp: new Date().toISOString(),
  });
  prepRecalculate(db, next);
  Object.assign(w, next);
  return split.remaining;
}

export function prepMoveRun(
  db: PlanningDatabase,
  w: PlanningWeek,
  id: string,
  day: string,
  line: string,
  before: string | null = null
): void {
  const r = w.runs.find((x) => x.id === id && x.department === 'Prep');
  if (
    w.status !== 'Draft' ||
    !r ||
    r.actualRecord ||
    prepClosed(w, prepDate(r)) ||
    prepClosed(w, day) ||
    !bottlingDays(w).includes(day) ||
    !Object.hasOwn(prepSettings(db, w).lines, line)
  ) {
    throw Error('Choose an open draft day and configured line.');
  }
  if (!r.autoSchedule) throw Error('Edit legacy manually timed runs before moving them.');
  if (r.carryFrom) {
    const parent = w.runs.find((x) => x.id === r.carryFrom);
    if (!parent || day <= prepDate(parent)) {
      throw Error('Carryover must remain after its original day.');
    }
  }
  const sourceLine = prepLineName(r);
  const source = prepGroup(w, prepDate(r), sourceLine);
  const target = prepGroup(w, day, line);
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
        reason: 'Pressing timeline move',
        timestamp: updated.modifiedAt,
      });
    });

  if (prepDate(r) !== day || sourceLine !== line) {
    write(source.filter((x) => x.id !== id));
  }
  write(destination);
  prepRecalculate(db, next);
  Object.assign(w, next);
}

export function prepMoveOverflow(
  db: PlanningDatabase,
  w: PlanningWeek,
  id: string,
  day: string,
  line: string,
  before: string | null = null
): number {
  const r = w.runs.find((x) => x.id === id && x.department === 'Prep');
  if (
    w.status !== 'Draft' ||
    !r ||
    r.actualRecord ||
    prepClosed(w, prepDate(r)) ||
    prepClosed(w, day) ||
    !bottlingDays(w).includes(day) ||
    !Object.hasOwn(prepSettings(db, w).lines, line)
  ) {
    throw Error('Choose an open draft day and configured line.');
  }
  const split = prepShiftSplit(db, w, r);
  if (!split || !split.remaining) throw Error('No calculable overflow to move.');
  if (!split.achievable) {
    if (before === id) throw Error('Choose a different position for this overflow.');
    prepMoveRun(db, w, id, day, line, before);
    return split.remaining;
  }
  const next = clone(w);
  const kept = record(next, { ...r, unitsPlanned: split.achievable }, r);
  const moved = record(
    next,
    {
      ...r,
      unitsPlanned: split.remaining,
      changeOverride: null,
      sequence:
        Math.max(-1, ...prepGroup(next, prepDate(r), prepLineName(r)).map((x) => x.sequence ?? 0)) +
        1,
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
      reason: 'Split planned pressing overflow for move',
      timestamp: value.modifiedAt,
    });
  }
  prepMoveRun(db, next, moved.id, day, line, before);
  prepRecalculate(db, next);
  Object.assign(w, next);
  return split.remaining;
}

export function prepRequirementSummaryData(w: PlanningWeek, balance: PressingBalanceItem[]) {
  const required = w.manufacturing.reduce((s, r) => s + r.quantityBottles, 0);
  const pressPlanned = balance.reduce((s, r) => s + (r.pressPlanned ?? 0), 0);
  const cutPlanned = balance.reduce((s, r) => s + (r.cutPlanned ?? 0), 0);
  const short = balance.reduce((s, r) => s + Math.max(0, r.pressRemaining ?? 0), 0);
  const checks = balance.map((r) => prepBottlingReview(w, r.skuCode));
  const late = checks.filter((c) => c.state === 'late').length;
  const shortBot = checks.filter((c) => c.state === 'short').length;
  return { required, pressPlanned, cutPlanned, short, late, shortBot };
}

export { botDisplayTime as prepDisplayTime, botOffset as prepOffset };
