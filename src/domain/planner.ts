import { validateMaterials } from "./materials";
import { migrate, validateConfigurationStore } from './configuration';
import type { BaseRecord, Department, PlanningDatabase, PlanningWeek, ScheduleRun } from './types';
import { clone, uid, validDate } from './utils';

export function blank(): PlanningDatabase {
  return {
    version: 2,
    weeks: [],
    active: null,
    settings: [],
    configuration: { activeId: null, revisions: [] },
  };
}

export function createWeek(db: PlanningDatabase, date: string): PlanningWeek {
  if (!validDate(date) || new Date(date).getUTCDay() !== 1) {
    throw Error('Select a valid Monday.');
  }
  if (db.weeks.some((w) => w.mondayDate === date)) {
    throw Error('Week already exists.');
  }
  const w: PlanningWeek = {
    materialConfig: clone(db.materialConfig ?? {materials:[],recipes:[]}),
    id: uid(),
    mondayDate: date,
    status: 'Draft',
    configurationRevisionId: db.configuration.activeId,
    manufacturing: [],
    dispatch: [],
    materials: [],
    snapshots: [],
    runs: [],
    opening: [],
    imports: [],
    settings: clone(db.settings),
    events: [],
  };
  if (db.bottlingDefaults) {
    w.bottlingSettings = clone(db.bottlingDefaults);
  }
  db.weeks.push(w);
  db.active = w.id;
  return w;
}

export function record<T extends object>(
  w: Pick<PlanningWeek, 'id'>,
  data: T,
  old?: Partial<BaseRecord> | null
): T & BaseRecord {
  return {
    ...data,
    id: old?.id || uid(),
    weekId: w.id,
    revision: (old?.revision || 0) + 1,
    modifiedAt: new Date().toISOString(),
    modifiedBy: 'Local planner',
  };
}

export function draftForDate(db: PlanningDatabase, date: string): PlanningWeek {
  const existing = db.weeks.find((w) => w.mondayDate === date);
  if (existing) return existing;
  const temp: PlanningDatabase = { ...db, weeks: [...db.weeks] };
  return createWeek(temp, date);
}

export function workload(r: ScheduleRun): number | null {
  if (
    r.department === 'HPP' &&
    r.baskets != null &&
    r.basketsPerCycle != null &&
    r.basketsPerCycle > 0 &&
    r.cycleSeconds != null &&
    r.cycleSeconds > 0 &&
    r.exchangeSeconds != null &&
    r.cleanMinutes != null
  ) {
    return (
      (Math.ceil(r.baskets / r.basketsPerCycle) * (r.cycleSeconds + r.exchangeSeconds)) / 60 +
      r.cleanMinutes
    ) / 60;
  }
  if (
    r.department === 'Bottling' &&
    r.quantityBottles != null &&
    r.bpm != null &&
    r.bpm > 0 &&
    r.changeover != null
  ) {
    return (r.quantityBottles / r.bpm + r.changeover) / 60;
  }
  if (
    r.department === 'Prep' &&
    r.juiceLitres != null &&
    r.rateLph != null &&
    r.rateLph > 0
  ) {
    return r.juiceLitres / r.rateLph + (r.changeover ?? 0) / 60;
  }
  if (r.department === 'Fulfilment' && r.packRate != null && r.packRate > 0 && r.quantityBottles != null) {
    return r.quantityBottles / r.packRate;
  }
  if (r.startAt && r.finishAt && Date.parse(r.finishAt) >= Date.parse(r.startAt)) {
    return (Date.parse(r.finishAt) - Date.parse(r.startAt)) / 3600000;
  }
  return null;
}

export function reconciliation(w: PlanningWeek, sku: string, dept: Department): number | null {
  const rs = w.runs.filter(
    (r) =>
      r.department === dept &&
      r.skuCode === sku &&
      (dept !== 'Prep' || r.resourceId !== 'Cutting Line')
  );
  const k = dept === 'Prep' ? 'unitsPlanned' : 'quantityBottles';
  if (!rs.length || rs.some((r) => r[k] == null)) return null;
  return rs.reduce(
    (s, r) =>
      s +
      ((dept === 'Bottling' || dept === 'Prep') && r.actualRecord
        ? r.actualRecord.actualQuantity
        : r[k] ?? 0),
    0
  );
}

export function validateBackup(raw: PlanningDatabase): PlanningDatabase {
  const d = migrate(raw);
  if (d?.version !== 2 || !Array.isArray(d.weeks) || !Array.isArray(d.settings)) {
    throw Error('Unsupported backup');
  }
  const seen = new Set<string>();
  for (const w of d.weeks) {
    if (!validDate(w.mondayDate) || new Date(w.mondayDate).getUTCDay() !== 1 || seen.has(w.mondayDate) || !w.id) {
      throw Error('Invalid week');
    }
    seen.add(w.mondayDate);
    if (w.bottlingShifts !== undefined) {
      const shifts = w.bottlingShifts;
      if (!shifts || typeof shifts !== 'object' || Array.isArray(shifts)) {
        throw Error('Invalid daily shifts');
      }
      for (const [day, lines] of Object.entries(shifts)) {
        if (
          !validDate(day) ||
          day < w.mondayDate ||
          Date.parse(day) - Date.parse(w.mondayDate) >= 7 * 86400000 ||
          !lines ||
          typeof lines !== 'object' ||
          Array.isArray(lines)
        ) {
          throw Error('Invalid daily shift date');
        }
        for (const [line, shift] of Object.entries(lines)) {
          if (
            !line ||
            ['__proto__', 'constructor', 'prototype'].includes(line) ||
            !shift ||
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(shift.start) ||
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(shift.end) ||
            shift.end <= shift.start ||
            (shift.lead !== undefined &&
              shift.lead !== null &&
              (!Number.isSafeInteger(shift.lead) || shift.lead < 0))
          ) {
            throw Error('Invalid daily shift');
          }
        }
      }
    }
    for (const k of [
      'manufacturing',
      'dispatch',
      'materials',
      'snapshots',
      'runs',
      'opening',
      'imports',
      'settings',
      'events',
    ] as const) {
      if (!Array.isArray(w[k])) throw Error('Missing ' + k);
    }
    for (const r of w.manufacturing) {
      if (!r.skuCode || !Number.isFinite(r.quantityBottles) || r.quantityBottles < 0) {
        throw Error('Invalid manufacturing requirement');
      }
    }
    if (new Set(w.manufacturing.map((r) => r.skuCode)).size !== w.manufacturing.length) {
      throw Error('Duplicate SKU');
    }
    if (w.pressingShifts !== undefined) {
      const pShifts = w.pressingShifts;
      if (!pShifts || typeof pShifts !== 'object' || Array.isArray(pShifts)) {
        throw Error('Invalid pressing daily shifts');
      }
      for (const [day, lines] of Object.entries(pShifts)) {
        if (
          !validDate(day) ||
          day < w.mondayDate ||
          Date.parse(day) - Date.parse(w.mondayDate) >= 7 * 86400000 ||
          !lines ||
          typeof lines !== 'object' ||
          Array.isArray(lines)
        ) {
          throw Error('Invalid pressing daily shift date');
        }
        for (const [line, shift] of Object.entries(lines)) {
          if (
            !line ||
            ['__proto__', 'constructor', 'prototype'].includes(line) ||
            !shift ||
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(shift.start) ||
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(shift.end) ||
            shift.end <= shift.start ||
            (shift.lead !== undefined &&
              shift.lead !== null &&
              (!Number.isSafeInteger(shift.lead) || shift.lead < 0))
          ) {
            throw Error('Invalid pressing daily shift');
          }
        }
      }
    }
    if (w.bottlingClosedDays !== undefined) {
      if (
        !Array.isArray(w.bottlingClosedDays) ||
        new Set(w.bottlingClosedDays).size !== w.bottlingClosedDays.length ||
        w.bottlingClosedDays.some(
          (day) =>
            !validDate(day) ||
            day < w.mondayDate ||
            Date.parse(day) - Date.parse(w.mondayDate) >= 604800000
        )
      ) {
        throw Error('Invalid closed days');
      }
    }
    if (w.pressingClosedDays !== undefined) {
      if (
        !Array.isArray(w.pressingClosedDays) ||
        new Set(w.pressingClosedDays).size !== w.pressingClosedDays.length ||
        w.pressingClosedDays.some(
          (day) =>
            !validDate(day) ||
            day < w.mondayDate ||
            Date.parse(day) - Date.parse(w.mondayDate) >= 604800000
        )
      ) {
        throw Error('Invalid pressing closed days');
      }
    }
    for (const r of w.runs) {
      const day = r.runDate || r.startAt?.slice(0, 10) || '';
      if (r.department === 'Bottling' && !!r.actualRecord !== (w.bottlingClosedDays || []).includes(day)) {
        throw Error('Inconsistent day closure');
      }
      if (r.department === 'Prep' && !!r.actualRecord !== (w.pressingClosedDays || []).includes(day)) {
        throw Error('Inconsistent pressing day closure');
      }
      if (
        r.actualRecord &&
        (!Number.isSafeInteger(r.actualRecord.actualQuantity) ||
          r.actualRecord.actualQuantity < 0 ||
          r.actualRecord.runId !== r.id ||
          r.actualRecord.weekId !== w.id)
      ) {
        throw Error('Invalid actual record');
      }
      if (r.carryFrom) {
        const parent = w.runs.find((x) => x.id === r.carryFrom);
        const parentDay = parent?.runDate || parent?.startAt?.slice(0, 10) || '';
        const qty = r.department === 'Prep' ? r.unitsPlanned : r.quantityBottles;
        if (
          !parent?.actualRecord ||
          parent.skuCode !== r.skuCode ||
          !Number.isSafeInteger(qty) ||
          (qty ?? 0) <= 0 ||
          parentDay >= day
        ) {
          throw Error('Invalid carryover link');
        }
      }
    }
    for (const r of w.runs.filter((x) => x.actualRecord)) {
      const planned = r.department === 'Prep' ? r.unitsPlanned : r.quantityBottles;
      const carryTotal = w.runs
        .filter((x) => x.carryFrom === r.id)
        .reduce((a, x) => a + ((x.department === 'Prep' ? x.unitsPlanned : x.quantityBottles) ?? 0), 0);
      if (carryTotal > Math.max(0, (planned ?? 0) - r.actualRecord!.actualQuantity)) {
        throw Error('Carryover exceeds shortfall');
      }
    }
    if (w.hppPlan !== undefined) {
      if (
        !w.hppPlan ||
        typeof w.hppPlan !== 'object' ||
        Array.isArray(w.hppPlan) ||
        !['shared', 'paste'].includes(w.hppPlan.sourceMode) ||
        typeof w.hppPlan.paste !== 'string' ||
        !Array.isArray(w.hppPlan.shifts) ||
        !Array.isArray(w.hppPlan.blocks) ||
        !Array.isArray(w.hppPlan.overrides) ||
        !Array.isArray(w.hppPlan.prioritySkus)
      ) {
        throw Error('Invalid HPP plan state');
      }
    }
  }
  if (d.active !== null && !d.weeks.some((w) => w.id === d.active)) {
    throw Error('Invalid active week');
  }
  validateMaterials(d);
  return validateConfigurationStore(d);
}
