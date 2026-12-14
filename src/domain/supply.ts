import { weekDaysDomain } from './calendar';
import { configForWeek } from './configuration';
import { record } from './planner';
import type {
  ConfigProduct,
  DemandGridRowInput,
  DispatchRecord,
  ManufacturingRecord,
  PlanningDatabase,
  PlanningWeek,
  SimpleDemandRowInput,
} from './types';
import { clone, validDate } from './utils';

export function demandProducts(db: PlanningDatabase, w: PlanningWeek): ConfigProduct[] {
  const c = configForWeek(db, w);
  const map = new Map<string, ConfigProduct>(
    c.products.filter((p) => p.active).map((p) => [p.skuCode, p])
  );
  for (const r of [...w.manufacturing, ...w.dispatch]) {
    if (!map.has(r.skuCode)) {
      map.set(
        r.skuCode,
        c.products.find((p) => p.skuCode === r.skuCode) || {
          skuCode: r.skuCode,
          description: 'Existing requirement',
          nominalMl: null,
          active: true,
        }
      );
    }
  }
  return [...map.values()].sort((a, b) => a.skuCode.localeCompare(b.skuCode));
}

export function wholeQty(v: unknown): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) {
    throw Error('Use non-negative whole bottle quantities.');
  }
  return n;
}

export function applyDemandGrid(w: PlanningWeek, rows: DemandGridRowInput[]): PlanningWeek {
  const next = clone(w);
  const seen = new Set<string>();
  for (const row of rows) {
    const skuCode = row.skuCode;
    if (!skuCode || seen.has(skuCode)) throw Error('Duplicate or missing SKU');
    seen.add(skuCode);
    const qty = wholeQty(row.quantityBottles);
    const dq = wholeQty(row.dispatchQuantity);
    const old = next.manufacturing.find((r) => r.skuCode === skuCode);
    const matching = next.dispatch.filter(
      (r) => r.skuCode === skuCode && r.source === 'Supply Chain grid'
    );
    if (matching.length > 1) {
      throw Error(skuCode + ': duplicate grid commitments; review Advanced dispatch records.');
    }
    const simple = matching[0];
    if (row.dueAt && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(row.dueAt)) {
      throw Error('Invalid dispatch date');
    }
    if (row.dueAt && !validDate(row.dueAt.slice(0, 10))) {
      throw Error('Invalid dispatch date');
    }
    if (row.dueAt && row.dueAt.length > 10 && !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.dueAt.slice(11))) {
      throw Error('Invalid collection time');
    }
    if ((row.dueAt || row.priority || dq !== null) && !(dq != null && dq > 0)) {
      throw Error(skuCode + ': enter the quantity required for the dispatch commitment.');
    }
    const commit: Omit<DispatchRecord, 'id' | 'weekId' | 'revision' | 'modifiedAt' | 'modifiedBy'> | null =
      dq != null && dq > 0
        ? {
            skuCode,
            quantity: dq,
            unit: 'bottles',
            dueAt: row.dueAt || null,
            priority: row.priority ? 'High' : 'Normal',
            channel: row.channel || null,
            source: 'Supply Chain grid',
          }
        : null;

    const replaceManufacturing = (
      prior: ManufacturingRecord | undefined,
      data: Partial<ManufacturingRecord> | null
    ) => {
      if (!prior && !data) return;
      if (
        prior &&
        data &&
        Object.entries(data).every(([k, v]) => (prior as unknown as Record<string, unknown>)[k] === v)
      ) {
        return;
      }
      const updated = data ? record(next, { ...prior, ...data } as ManufacturingRecord, prior) : null;
      next.manufacturing = next.manufacturing.filter((r) => r.id !== prior?.id);
      if (updated) next.manufacturing.push(updated);
      next.events.push({
        recordId: updated?.id || prior!.id,
        oldValue: prior || null,
        newValue: updated,
        timestamp: new Date().toISOString(),
      });
    };

    const replaceDispatch = (
      prior: DispatchRecord | undefined,
      data: Partial<DispatchRecord> | null
    ) => {
      if (!prior && !data) return;
      if (
        prior &&
        data &&
        Object.entries(data).every(([k, v]) => (prior as unknown as Record<string, unknown>)[k] === v)
      ) {
        return;
      }
      const updated = data ? record(next, { ...prior, ...data } as DispatchRecord, prior) : null;
      next.dispatch = next.dispatch.filter((r) => r.id !== prior?.id);
      if (updated) next.dispatch.push(updated);
      next.events.push({
        recordId: updated?.id || prior!.id,
        oldValue: prior || null,
        newValue: updated,
        timestamp: new Date().toISOString(),
      });
    };

    replaceManufacturing(
      old,
      qty === null
        ? null
        : {
            skuCode,
            quantityBottles: qty,
            ...(row.confirmationStatus ? { confirmationStatus: row.confirmationStatus } : {}),
            ...(row.comments !== undefined ? { comments: row.comments } : {}),
          }
    );
    replaceDispatch(simple, commit);
  }
  return next;
}

export function applySimpleDemand(w: PlanningWeek, rows: SimpleDemandRowInput[]): PlanningWeek {
  const detailed = new Set(rows.filter((r) => r.preserveDispatch).map((r) => r.skuCode));
  const allowedDays = weekDaysDomain(w);
  return applyDemandGrid(
    w,
    rows.map((r) => {
      const qty = wholeQty(r.quantityBottles);
      if (
        r.day &&
        !allowedDays.includes(r.day) &&
        !w.dispatch.some((d) => d.skuCode === r.skuCode && d.dueAt === r.day)
      ) {
        throw Error('Dispatch day must be in the selected week or following two weeks');
      }
      if (r.day && !(qty != null && qty > 0) && !detailed.has(r.skuCode)) {
        throw Error(r.skuCode + ': enter a positive quantity or clear dispatch day');
      }
      const old = w.dispatch.find((d) => d.skuCode === r.skuCode && d.source === 'Supply Chain grid');
      return {
        skuCode: r.skuCode,
        quantityBottles: r.quantityBottles,
        confirmationStatus: r.confirmationStatus,
        comments: r.comments,
        dispatchQuantity: detailed.has(r.skuCode) ? old?.quantity : r.day ? qty : null,
        dueAt: detailed.has(r.skuCode) ? old?.dueAt : r.day,
        priority: detailed.has(r.skuCode) && old?.priority === 'High',
        channel: detailed.has(r.skuCode) ? old?.channel : null,
      };
    })
  );
}
