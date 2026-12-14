import { workload } from './planner';
import type {
  Department,
  EligibilityStatus,
  PlanningWeek,
  ScheduleRun,
  SnapshotLine,
  SnapshotRecord,
} from './types';
import { parseGrid, uid, validDate } from './utils';

export type StockLine = SnapshotLine;
export type StockSnapshot = SnapshotRecord;

export interface MaterialReviewRow {
  materialCode: string;
  unit: string;
  required: number | null;
  counted: number | null;
  eligible: number | null;
  unknown: number | null;
  shortfall: number | null;
  review: string;
}

export interface HandoverReviewRow {
  id: string;
  skuCode: string;
  resource: string;
  upstream: StageName;
  downstream: StageName;
  start: string | null;
  quantity: number | null;
  earliest: string | null;
  latest: string | null;
  candidates: number;
  review: string;
}

export interface CapacityReviewRow {
  date: string;
  resource: string;
  runs: number;
  knownHours: number;
  unknownRuns: number;
  net: number | null;
  variance: number | null;
  review: string;
}

export interface SnapshotInputPayload {
  countedAt: string;
  source: string;
  completenessStatus: string;
  lines: SnapshotLine[];
}

export const STAGES = ['Prep', 'Bottling', 'HPP', 'Fulfilment'] as const;
export type StageName = (typeof STAGES)[number];

const isNonNegativeNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;

const asText = (v: unknown): string => (typeof v === 'string' ? v : '');

const sumNumbers = (values: number[]): number => values.reduce((s, n) => s + n, 0);

const VALID_STOCK_UNITS = new Set(['kg', 'litres', 'units', 'bottles']);

/**
 * Shared parser/validator for manual RMSL stock snapshot paste rows,
 * used by both Goods-In and Pre-prep so validation rules stay identical.
 */
export function parseStockSnapshotInput(input: {
  countedAt: string;
  source: string;
  completenessStatus?: string;
  stockText: string;
}): SnapshotInputPayload {
  const countedAt = input.countedAt.trim();
  const source = input.source.trim();
  const completenessStatus = input.completenessStatus === 'Confirmed' ? 'Confirmed' : 'Unconfirmed';

  if (!validDate(countedAt)) {
    throw Error('Enter a valid count date.');
  }
  if (!source) {
    throw Error('Enter a source filename or reference.');
  }

  const rows = parseGrid(input.stockText);
  const lines: SnapshotLine[] = [];
  const seen = new Set<string>();

  for (const r of rows) {
    if (!r.some(Boolean) || /^(material code|ttc code)$/i.test(r[0] || '')) continue;
    const [materialCodeRaw = '', batch = '', bestBefore = '', q = '', unit = '', eligibilityRaw = ''] = r;
    const materialCode = materialCodeRaw.trim();
    const cleanBatch = batch.trim();
    const cleanBestBefore = bestBefore.trim();
    const cleanUnit = unit.trim();
    const parsedQty = Number(q);

    if (
      !materialCode ||
      q.trim() === '' ||
      !Number.isFinite(parsedQty) ||
      parsedQty < 0 ||
      !VALID_STOCK_UNITS.has(cleanUnit) ||
      (cleanBestBefore && !validDate(cleanBestBefore))
    ) {
      throw Error('Invalid stock row: ' + r.join(', '));
    }

    const dedupeKey = [materialCode, cleanBatch, cleanBestBefore].join('|');
    if (seen.has(dedupeKey)) {
      throw Error('Duplicate stock row ' + dedupeKey);
    }
    seen.add(dedupeKey);

    const eligibility: EligibilityStatus =
      eligibilityRaw.trim() === 'Eligible'
        ? 'Eligible'
        : eligibilityRaw.trim() === 'Not eligible'
          ? 'Not eligible'
          : 'Unknown';

    lines.push({
      id: uid(),
      materialCode,
      batch: cleanBatch,
      bestBefore: cleanBestBefore,
      quantity: parsedQty,
      unit: cleanUnit,
      eligibility,
    });
  }

  if (!lines.length) {
    throw Error('Enter at least one valid stock line.');
  }

  return {
    countedAt,
    source,
    completenessStatus,
    lines,
  };
}

export function stockSnapshots(w: Pick<PlanningWeek, 'snapshots'>): StockSnapshot[] {
  return w.snapshots
    .filter((s) => Boolean(s) && Array.isArray(s.lines) && typeof s.countedAt === 'string')
    .slice()
    .sort((a, b) => b.countedAt.localeCompare(a.countedAt));
}

/**
 * Advisory comparison of one dated count with weekly material demand;
 * not a live inventory balance or a stock allocation.
 */
export function materialReview(
  w: Pick<PlanningWeek, 'materials'>,
  snapshot?: StockSnapshot
): MaterialReviewRow[] {
  const groups = new Map<string, { materialCode: string; unit: string; required: number | null }>();

  for (const r of w.materials) {
    const materialCode = asText(r.materialCode);
    const unit = asText(r.unit);
    const key = JSON.stringify([materialCode, unit]);
    const row = groups.get(key) || { materialCode, unit, required: 0 };
    row.required =
      row.required === null || !isNonNegativeNumber(r.quantity) ? null : row.required + r.quantity;
    groups.set(key, row);
  }

  return [...groups.values()].map((r) => {
    const matching =
      snapshot?.lines.filter((l) => l.materialCode === r.materialCode && l.unit === r.unit) || [];
    const known = matching.every((l) => isNonNegativeNumber(l.quantity));
    const counted = snapshot && matching.length && known ? sumNumbers(matching.map((l) => l.quantity)) : null;
    const eligible =
      counted === null
        ? null
        : sumNumbers(matching.filter((l) => l.eligibility === 'Eligible').map((l) => l.quantity));
    const unknown =
      counted === null
        ? null
        : sumNumbers(
            matching
              .filter((l) => l.eligibility !== 'Eligible' && l.eligibility !== 'Not eligible')
              .map((l) => l.quantity)
          );
    const shortfall =
      r.required !== null && eligible !== null ? Math.max(0, r.required - eligible) : null;

    let review = 'Dated comparison only; check movements, expiry and release';
    if (!snapshot) review = 'No snapshot selected';
    else if (!matching.length) review = 'No matching count / unit';
    else if (!known) review = 'Invalid count quantity';
    else if (snapshot.completenessStatus !== 'Confirmed') review = 'Count completeness unconfirmed';

    return {
      ...r,
      counted,
      eligible,
      unknown,
      shortfall,
      review,
    };
  });
}

export function handoverReview(
  w: Pick<PlanningWeek, 'runs'>,
  downstream: StageName | Department
): HandoverReviewRow[] {
  const idx = STAGES.findIndex((s) => s === downstream);
  if (idx <= 0) return [];
  const upstream = STAGES[idx - 1];
  const downstreamStage = STAGES[idx];

  return w.runs
    .filter((r) => r.department === downstreamStage)
    .map((r) => {
      const candidates = w.runs.filter(
        (u) =>
          u.department === upstream &&
          (upstream !== 'Prep' || u.resourceId !== 'Cutting Line') &&
          u.skuCode === r.skuCode &&
          Boolean(r.skuCode) &&
          u.status !== 'Blocked'
      );
      const linked = downstreamStage === 'Bottling' ? r.prepRunId : r.upstreamRunId;
      const selected =
        typeof linked === 'string' && linked ? candidates.find((u) => u.id === linked) : undefined;
      const finish = (u: ScheduleRun): string =>
        u.actualRecord ? asText(u.actualRecord.actualFinish) : asText(u.finishAt);
      const matches = selected ? [selected] : candidates;
      const ends = matches.map(finish).filter(Boolean).sort();
      const start = asText(r.startAt);
      const quantities = matches.map((u) =>
        upstream === 'Prep'
          ? u.unitsPlanned
          : u.actualRecord
            ? u.actualRecord.actualQuantity
            : u.quantityBottles
      );
      const quantity =
        matches.length > 0 && quantities.every(isNonNegativeNumber)
          ? sumNumbers(quantities)
          : null;

      let review = 'Candidate timing only — allocation and release not verified';
      if (r.status === 'Blocked') review = 'Downstream run blocked';
      else if (linked && !selected) review = 'Linked upstream run missing, blocked or SKU mismatch';
      else if (!matches.length) review = 'No same-SKU upstream run in this week';
      else if (!start || ends.length !== matches.length) review = 'Missing start or upstream finish';
      else if (ends[0] > start) review = 'All matching upstream finishes are later than start';
      else if (ends[ends.length - 1] > start) review = 'Some upstream finishes are later than start';
      else if (!selected) review = 'Same-SKU candidates only — no explicit allocation';

      return {
        id: r.id,
        skuCode: r.skuCode || 'Unknown',
        resource: r.resourceId || 'Unknown',
        upstream,
        downstream: downstreamStage,
        start: start || null,
        quantity,
        earliest: ends[0] || null,
        latest: ends[ends.length - 1] || null,
        candidates: matches.length,
        review,
      };
    });
}

export function weekWorkloads(w: Pick<PlanningWeek, 'runs'>): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const r of w.runs) {
    out[r.id] = workload(r);
  }
  return out;
}

/**
 * Compare single-day scheduled workload with explicitly entered resource hours.
 * No assumed shifts or allocation of cross-day workloads.
 */
export function capacityReview(
  w: Pick<PlanningWeek, 'runs' | 'settings'>,
  workloads: Record<string, unknown>,
  department: Department
): CapacityReviewRow[] {
  const groups = new Map<
    string,
    { date: string; resource: string; runs: number; knownHours: number; unknownRuns: number }
  >();
  const makeKey = (d: string, res: string) => JSON.stringify([d, res]);
  const getGroup = (d: string, res: string) => {
    const key = makeKey(d, res);
    let row = groups.get(key);
    if (!row) {
      row = { date: d, resource: res, runs: 0, knownHours: 0, unknownRuns: 0 };
      groups.set(key, row);
    }
    return row;
  };

  for (const r of w.runs.filter((run) => run.department === department)) {
    const date = asText(r.startAt).slice(0, 10) || asText(r.runDate) || 'Unscheduled';
    const resource = r.resourceId || 'Unassigned';
    const row = getGroup(date, resource);
    row.runs += 1;
    const hours = workloads[r.id];
    if (
      date === 'Unscheduled' ||
      !r.startAt ||
      !r.finishAt ||
      r.finishAt.slice(0, 10) !== date ||
      !isNonNegativeNumber(hours)
    ) {
      row.unknownRuns += 1;
    } else {
      row.knownHours += hours;
    }
  }

  const deptSettings = w.settings.filter((s) => s.department === department);
  for (const s of deptSettings) {
    if (asText(s.date) && asText(s.resourceId)) {
      getGroup(asText(s.date), asText(s.resourceId));
    }
  }

  return [...groups.values()]
    .sort((a, b) => a.date.localeCompare(b.date) || a.resource.localeCompare(b.resource))
    .map((r) => {
      const matching = deptSettings.filter((s) => s.date === r.date && s.resourceId === r.resource);
      const avail = matching[0]?.availableHours;
      const down = matching[0]?.downtimeHours;
      const net =
        matching.length === 1 &&
        isNonNegativeNumber(avail) &&
        isNonNegativeNumber(down) &&
        down <= avail
          ? avail - down
          : null;
      const variance = net !== null && r.unknownRuns === 0 ? net - r.knownHours : null;

      let review = 'Within entered hours — review sequence and staffing';
      if (matching.length > 1) review = 'Duplicate resource settings';
      else if (net === null) review = 'Enter available and downtime hours (zero if none)';
      else if (r.unknownRuns > 0) review = 'Incomplete or cross-day workload';
      else if (r.knownHours > net) review = 'Workload exceeds entered hours';

      return {
        ...r,
        net,
        variance,
        review,
      };
    });
}
