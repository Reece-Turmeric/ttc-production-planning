import React, { useEffect, useMemo, useState } from 'react';
import { type ConfirmDialogState } from '../components/ModalDialog';
import { RecordForm, RecordTable } from '../components/RecordCrudSection';
import { DataTable, Panel, type TableCell } from '../components/Shared';
import { DEPARTMENT_FIELDS } from '../data/references';
import {
  HPP_DAY,
  HPP_MIN,
  HPP_SCADA_SEED,
  buildHppReport,
  buildSharedHppRuns,
  computeWorkboardPlan,
  defaultHppWeekState,
  hppArrivalIntervals,
  hppBatchLabel,
  hppCarryoverFor,
  hppCycleBlocks,
  hppDayOf,
  hppDolavCompletions,
  hppFormatClock,
  hppFormatDate,
  hppFormatDuration,
  hppFormatInt,
  hppFormatShortTime,
  hppFormatStamp,
  hppIsSharedJob,
  hppMachineMinutes,
  hppResolvedShift,
  hppRoundShare,
  hppShiftFor,
  hppSkuLabel,
  hppStagingQueue,
  hppWeekStart,
  parseHppTimeValue,
  readHppPastePlan,
  readHppSharedBottlingPlan,
  type HppBottlingRun,
  type HppReport,
} from '../domain/hpp';
import { buildHppXlsxBytes, buildSafeCsv } from '../domain/hppExport';
import { workload } from '../domain/planner';
import type {
  FieldSpec,
  HppClaimKind,
  HppOrderMode,
  HppPlannedBlock,
  HppRunOverride,
  HppShiftWindow,
  HppWeekPlanState,
  OpeningRecord,
  PageId,
  PlanningDatabase,
  PlanningWeek,
  ScheduleRun,
} from '../domain/types';
import { clone, fmt } from '../domain/utils';
import { Capacity, Handovers } from './Foundations';
import {
  CarryoverDialog,
  MissingBpmDialog,
  PastePlanDialog,
  PlanChecksDialog,
  PrioritySkusDialog,
  ResolveClaimsDialog,
  ScadaSettingsDialog,
  WhatIfHoursDialog,
} from './HppDialogs';

type WorkbenchTab = 'packing' | 'runs' | 'arrivals' | 'intervals';

interface DayShiftDraft {
  open: boolean;
  start: string;
  end: string;
  startupMin: string;
  endCleanMin: string;
}

const ORDER_MODES: { value: HppOrderMode; label: string; detail: string }[] = [
  { value: 'manual', label: 'Workload only', detail: 'See cycle demand as dolavs arrive.' },
  { value: 'fifo', label: 'Arrival order', detail: 'Place cycles in each shift, with non-vegan runs last.' },
  {
    value: 'sku',
    label: 'Run by SKU',
    detail: 'Start with the first ready SKU, stay on it while ready, then prefer fully arrived SKUs.',
  },
  {
    value: 'priority',
    label: 'My running order',
    detail: 'Use priorities set under Bottling Runs & Order.',
  },
];

const OPENING_FIELDS: FieldSpec[] = [
  { key: 'itemCode', label: 'Item code', type: 'text' },
  { key: 'stage', label: 'Stage', type: 'select:Pre-prep|Prep|Bottling|HPP|Fulfilment' },
  { key: 'quantity', label: 'Quantity', type: 'number' },
  { key: 'unit', label: 'Unit', type: 'select:bottles|kg|litres|units' },
  { key: 'batchRef', label: 'Batch', type: 'text' },
  { key: 'availableAt', label: 'Available at', type: 'datetime-local' },
  { key: 'eligibility', label: 'Eligibility', type: 'select:Unknown|Eligible|Not eligible' },
];

const BASKET_COLORS = ['#F26522', '#B8CBED', '#B8DBBF', '#E8BF86', '#EABCCC'] as const;

function shiftLabel(shift: { start: number; end: number }): string {
  return `${hppFormatShortTime(shift.start * HPP_MIN)}–${hppFormatShortTime(shift.end * HPP_MIN)}`;
}

function intervalLabel(start: number, intervalMin: number): string {
  return intervalMin === 1
    ? hppFormatShortTime(start)
    : `${hppFormatShortTime(start)}–${
        hppDayOf(start + intervalMin * HPP_MIN) !== hppDayOf(start)
          ? '24:00'
          : hppFormatShortTime(start + intervalMin * HPP_MIN)
      }`;
}

function capacityPressure(d: { capacity: number; hours: number }): number {
  return d.capacity ? d.hours / d.capacity : Infinity;
}

function triggerFileDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function HppPlanner({
  db,
  week,
  onSaveWeek,
  onStoreRecord,
  onDeleteRecord,
  onNavigate,
  onConfirm,
  onNotify,
}: {
  db: PlanningDatabase;
  week: PlanningWeek;
  onSaveWeek: (nextWeek: PlanningWeek) => void;
  onStoreRecord: (
    key: 'runs' | 'opening',
    o: Record<string, string | number | null>,
    editingId?: string
  ) => void;
  onDeleteRecord: (key: 'runs' | 'opening', id: string) => void;
  onNavigate: (page: PageId) => void;
  onConfirm: (dialog: ConfirmDialogState) => void;
  onNotify: (title: string, message: string) => void;
}) {
  const hppState: HppWeekPlanState = useMemo(
    () => week.hppPlan ?? defaultHppWeekState(),
    [week.hppPlan]
  );

  const updateHppState = (updater: (prev: HppWeekPlanState) => HppWeekPlanState) => {
    const nextWeek = clone(week);
    nextWeek.hppPlan = updater(clone(hppState));
    onSaveWeek(nextWeek);
  };

  // Transient workboard UI state
  const [previewWindow, setPreviewWindow] = useState<{
    scope: 'day' | 'week';
    shift: HppShiftWindow;
    dates: number[];
  } | null>(null);

  const [shiftEditorOpen, setShiftEditorOpen] = useState(false);
  const [shiftDraft, setShiftDraft] = useState<Map<number, DayShiftDraft>>(new Map());
  const [hoursError, setHoursError] = useState('');
  const [dailyHoursError, setDailyHoursError] = useState('');

  const [blockType, setBlockType] = useState<'break' | 'clean'>('break');
  const [blockScope, setBlockScope] = useState<'date' | 'daily'>('date');
  const [blockStart, setBlockStart] = useState('');
  const [blockFinish, setBlockFinish] = useState('');
  const [blockError, setBlockError] = useState('');

  const [activeTab, setActiveTab] = useState<WorkbenchTab>('packing');
  const [allDays, setAllDays] = useState(false);
  const [runOrderDraft, setRunOrderDraft] = useState<number[] | null>(null);
  const [orderError, setOrderError] = useState('');

  // Dialog states
  const [pasteOpen, setPasteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [whatIfOpen, setWhatIfOpen] = useState(false);
  const [carryoverOpen, setCarryoverOpen] = useState(false);
  const [claimsOpen, setClaimsOpen] = useState(false);
  const [missingBpmOpen, setMissingBpmOpen] = useState(false);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [checksOpen, setChecksOpen] = useState(false);

  // Manual CRUD states for V0.4.1 fallback tables
  const [editingRun, setEditingRun] = useState<ScheduleRun | null>(null);
  const [editingOpening, setEditingOpening] = useState<OpeningRecord | null>(null);

  useEffect(() => {
    setPreviewWindow(null);
    setShiftEditorOpen(false);
    setShiftDraft(new Map());
    setRunOrderDraft(null);
    setEditingRun(null);
    setEditingOpening(null);
    setHoursError('');
    setDailyHoursError('');
    setBlockError('');
    setOrderError('');
  }, [week.id, week.mondayDate]);

  const sharedBottlingPreview = useMemo(
    () => readHppSharedBottlingPlan(db, week, new Map(hppState.overrides)),
    [db, week, hppState.overrides]
  );

  const reportBundle = useMemo<{ report: HppReport | null; error: string }>(() => {
    try {
      const r = buildHppReport(db, week, hppState);
      return { report: r, error: '' };
    } catch (err) {
      return { report: null, error: err instanceof Error ? err.message : String(err) };
    }
  }, [db, week, hppState]);

  const report = reportBundle.report;

  const activeDay = useMemo<number>(() => {
    if (!report || !report.days.length) return Date.UTC(2026, 11, 14);
    const saved = hppState.selectedDay;
    if (typeof saved === 'number' && report.days.includes(saved)) return saved;
    const monday = hppWeekStart(report.days[0]);
    const activeRun = report.runs.find((r) => r.day >= monday && r.day < monday + 7 * HPP_DAY);
    return activeRun?.day ?? report.days[0] ?? Date.UTC(2026, 11, 14);
  }, [report, hppState.selectedDay]);

  const selectDay = (day: number) => {
    setDailyHoursError('');
    setBlockError('');
    updateHppState((prev) => ({ ...prev, selectedDay: day }));
  };

  // Memoize scheduled/forecast baseline and active preview for activeDay
  const baselinePlan = useMemo(
    () => (report ? computeWorkboardPlan(report, null, activeDay) : null),
    [report, activeDay]
  );

  const dailyPlan = useMemo(
    () => (report ? computeWorkboardPlan(report, previewWindow, activeDay) : null),
    [report, previewWindow, activeDay]
  );

  const weeklyDayStats = useMemo(() => {
    if (!report) return [];
    const { cfg, days, dolavs, jobs, scheduled, cleans } = report;
    const manual = cfg.order === 'manual';
    return days.map((day) => {
      const capacity = hppMachineMinutes(day, cfg) * 60;
      const count = dolavs.filter((d) => hppDayOf(d.arrival ?? 0) === day).length;
      const demand = jobs.filter((j) => hppDayOf(j.ready) === day).length * cfg.pace;
      const placed = scheduled.filter((j) => hppDayOf(j.start ?? 0) === day).length * cfg.pace;
      const clean = cleans
        .filter((c) => hppDayOf(c.start) === day && c.insideProd !== false)
        .reduce((n, c) => n + (c.end - c.start) / 1000, 0);
      return { day, count, capacity, hours: manual ? demand : placed + clean };
    });
  }, [report]);

  const activeWeekFirstDay = hppWeekStart(activeDay);
  const visibleWeekCards = useMemo(() => {
    const byDay = new Map(weeklyDayStats.map((d) => [d.day, d]));
    return Array.from({ length: 7 }, (_, i) => {
      const day = activeWeekFirstDay + i * HPP_DAY;
      return (
        byDay.get(day) || {
          day,
          count: 0,
          capacity: report ? hppMachineMinutes(day, report.cfg) * 60 : 0,
          hours: 0,
        }
      );
    });
  }, [weeklyDayStats, activeWeekFirstDay, report]);

  const hasPlanData = Boolean(
    report && (report.runs.length > 0 || report.omitted.some((r) => r.missingBpm))
  );

  // Handlers
  const handleBuildPaste = (rawText: string) => {
    const parsed = readHppPastePlan(rawText);
    if (!parsed.runs.length && !parsed.omitted.some((r) => r.missingBpm)) {
      throw Error(
        'No usable run rows were found. Paste columns A to P including the weekday date rows, Planned volume in K, Target BPM in N, and SKU codes ending in 60, 250, 420 or 750.'
      );
    }
    setPreviewWindow(null);
    setRunOrderDraft(null);
    updateHppState((prev) => ({
      ...prev,
      sourceMode: 'paste',
      paste: rawText,
      overrides: [],
      selectedDay: null,
    }));
  };

  const handleLoadExample = () => {
    handleBuildPaste(HPP_SCADA_SEED.examplePaste);
  };

  const handleSwitchSource = (mode: 'shared' | 'paste') => {
    setPreviewWindow(null);
    setRunOrderDraft(null);
    updateHppState((prev) => ({
      ...prev,
      sourceMode: mode,
      selectedDay: null,
    }));
  };

  const handleExportExcel = () => {
    if (!report || !hasPlanData) return;
    const bytes = buildHppXlsxBytes(report, hppState.interval || 30);
    const filename = `HPP_Plan_${new Date(report.days[0]).toISOString().slice(0, 10)}.xlsx`;
    triggerFileDownload(
      new Blob(bytes as unknown as BlobPart[], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      filename
    );
  };

  const handleSyncToSharedWeek = () => {
    if (!report || !report.runs.length) {
      onNotify('No HPP workload to sync', 'Load shared Bottling runs or paste a plan first.');
      return;
    }
    const existingHpp = week.runs.filter((r) => r.department === 'HPP');
    const hasManualEdits = existingHpp.some(
      (r) =>
        !r.notes?.startsWith('HPP workload forecast') &&
        !r.notes?.startsWith('HPP timed schedule')
    );

    const doSync = () => {
      const nextHppRuns = buildSharedHppRuns(week, report);
      const nextWeek = clone(week);
      const nonHpp = nextWeek.runs.filter((r) => r.department !== 'HPP');
      nextWeek.runs = [...nonHpp, ...nextHppRuns];
      nextWeek.events.push({
        recordId: nextWeek.id,
        oldValue: `${existingHpp.length} HPP runs`,
        newValue: `${nextHppRuns.length} HPP runs`,
        reason: 'Sync HPP Workboard to shared weekly plan',
        timestamp: new Date().toISOString(),
      });
      onSaveWeek(nextWeek);
      onNotify(
        'HPP synced to shared week',
        `Saved ${nextHppRuns.length} HPP schedule run${nextHppRuns.length === 1 ? '' : 's'} to WC ${week.mondayDate} for Dashboard, Capacity, and Fulfilment handovers.`
      );
    };

    if (hasManualEdits) {
      onConfirm({
        title: 'Replace manual HPP runs?',
        message: `WC ${week.mondayDate} has ${existingHpp.length} HPP run(s) with manual edits. Replace them with the HPP Workboard schedule?`,
        choices: [
          { label: 'Cancel' },
          { label: 'Replace HPP runs', primary: true, onClick: doSync },
        ],
      });
    } else {
      doSync();
    }
  };

  // Shift hours editing
  const toggleShiftEditor = () => {
    if (!report) return;
    if (shiftEditorOpen) {
      setShiftEditorOpen(false);
      setShiftDraft(new Map());
      setHoursError('');
      return;
    }
    const map = new Map<number, DayShiftDraft>();
    for (const d of visibleWeekCards) {
      const s = hppShiftFor(d.day, report.cfg);
      map.set(d.day, {
        open: Boolean(s),
        start: hppFormatShortTime((s?.start ?? report.cfg.shiftStart) * HPP_MIN),
        end: hppFormatShortTime((s?.end ?? report.cfg.shiftEnd) * HPP_MIN),
        startupMin: String(s?.startupMin ?? report.cfg.startupMin ?? 60),
        endCleanMin: String(s?.endCleanMin ?? report.cfg.endCleanMin ?? 120),
      });
    }
    setShiftDraft(map);
    setHoursError('');
    setShiftEditorOpen(true);
  };

  const applyWeekShiftDraft = () => {
    if (!report) return;
    const nextShifts = new Map<number, HppShiftWindow | null>(hppState.shifts);
    for (const [day, draft] of shiftDraft) {
      if (!draft.open) {
        const previous = hppShiftFor(day, report.cfg);
        if (previous !== null) nextShifts.set(day, null);
        continue;
      }
      const s = parseHppTimeValue(draft.start);
      const e = parseHppTimeValue(draft.end);
      const startupMin = Math.round(Number(draft.startupMin));
      const endCleanMin = Math.round(Number(draft.endCleanMin));
      if (s === null || e === null || s >= e) {
        setHoursError(`Enter a finish later than the start on ${hppFormatDate(day)}.`);
        return;
      }
      if (!Number.isFinite(startupMin) || startupMin < 0 || !Number.isFinite(endCleanMin) || endCleanMin < 0) {
        setHoursError(`Start-up and end-of-shift clean must be 0 or more minutes on ${hppFormatDate(day)}.`);
        return;
      }
      if (s + startupMin + endCleanMin > e) {
        setHoursError(`Start-up + end clean exceeds the open shift length on ${hppFormatDate(day)}.`);
        return;
      }
      const previous = hppShiftFor(day, report.cfg);
      if (
        !previous ||
        previous.start !== s ||
        previous.end !== e ||
        (previous.startupMin ?? report.cfg.startupMin) !== startupMin ||
        (previous.endCleanMin ?? report.cfg.endCleanMin) !== endCleanMin
      ) {
        nextShifts.set(day, { start: s, end: e, startupMin, endCleanMin });
      }
    }
    setHoursError('');
    setDailyHoursError('');
    updateHppState((prev) => ({ ...prev, shifts: [...nextShifts.entries()] }));
    setShiftEditorOpen(false);
    setShiftDraft(new Map());
  };

  const updateDailyShift = (
    open: boolean,
    startStr: string,
    endStr: string,
    startupStr?: string,
    endCleanStr?: string
  ) => {
    if (!report) return;
    if (!open) {
      setDailyHoursError('');
      const next = new Map<number, HppShiftWindow | null>(hppState.shifts);
      next.set(activeDay, null);
      updateHppState((prev) => ({ ...prev, shifts: [...next.entries()] }));
      return;
    }
    const s = parseHppTimeValue(startStr);
    const e = parseHppTimeValue(endStr);
    const current = hppResolvedShift(activeDay, report.cfg);
    const startupMin =
      startupStr !== undefined ? Math.round(Number(startupStr)) : (current?.startupMin ?? report.cfg.startupMin ?? 60);
    const endCleanMin =
      endCleanStr !== undefined ? Math.round(Number(endCleanStr)) : (current?.endCleanMin ?? report.cfg.endCleanMin ?? 120);

    if (s === null || e === null || s >= e) {
      setDailyHoursError(`Enter a finish later than the start on ${hppFormatDate(activeDay)}.`);
      return;
    }
    if (!Number.isFinite(startupMin) || startupMin < 0 || !Number.isFinite(endCleanMin) || endCleanMin < 0) {
      setDailyHoursError(`Start-up and end-of-shift clean must be 0 or more minutes on ${hppFormatDate(activeDay)}.`);
      return;
    }
    if (s + startupMin + endCleanMin > e) {
      setDailyHoursError(`Start-up + end clean exceeds the open shift length on ${hppFormatDate(activeDay)}.`);
      return;
    }
    setDailyHoursError('');
    const next = new Map<number, HppShiftWindow | null>(hppState.shifts);
    next.set(activeDay, { start: s, end: e, startupMin, endCleanMin });
    updateHppState((prev) => ({ ...prev, shifts: [...next.entries()] }));
  };

  const resetDailyShift = (day: number) => {
    setDailyHoursError('');
    setHoursError('');
    const next = new Map<number, HppShiftWindow | null>(hppState.shifts);
    next.delete(day);
    updateHppState((prev) => ({ ...prev, shifts: [...next.entries()] }));
  };

  // Breaks & cleaning blocks
  const handleAddBlock = () => {
    const day = blockScope === 'daily' ? null : activeDay;
    const start = parseHppTimeValue(blockStart);
    const end = parseHppTimeValue(blockFinish);
    if (start === null || end === null || start >= end) {
      setBlockError(`Enter a finish later than the start for this ${blockType}.`);
      return;
    }
    if (
      hppState.blocks.some(
        (b) => b.day === day && b.type === blockType && b.start === start && b.end === end
      )
    ) {
      setBlockError('This block is already in the plan.');
      return;
    }
    setBlockError('');
    updateHppState((prev) => ({
      ...prev,
      blocks: [...prev.blocks, { day, type: blockType, start, end }],
    }));
  };

  const handleRemoveBlock = (block: HppPlannedBlock) => {
    setBlockError('');
    updateHppState((prev) => ({
      ...prev,
      blocks: prev.blocks.filter(
        (b) =>
          !(
            b.day === block.day &&
            b.type === block.type &&
            b.start === block.start &&
            b.end === block.end
          )
      ),
    }));
  };

  // Compute daily timeline geometry + carryover + overlaps
  const dailyDetails = useMemo(() => {
    if (!report || !dailyPlan) return null;
    const isPreview = Boolean(previewWindow?.dates.includes(activeDay));
    const { cfg, scheduled, cleans } = isPreview ? dailyPlan : report;
    const endDay = activeDay + HPP_DAY;
    const manual = cfg.order === 'manual';
    const events = report.dolavs.filter((d) => hppDayOf(d.arrival ?? 0) === activeDay);
    const runsToday = report.runs
      .map((r) => ({ r, start: r.startAt, end: r.startAt + (r.qty / r.bpm) * HPP_MIN }))
      .filter((item) => item.start < endDay && item.end > activeDay);
    const cyclesToday = scheduled.filter((j) => hppDayOf(j.start ?? 0) === activeDay);
    const cleansToday = cleans.filter((c) => hppDayOf(c.start) === activeDay);
    const demand = report.jobs.filter((j) => hppDayOf(j.ready) === activeDay);
    const shift = hppShiftFor(activeDay, cfg);
    const resolvedShift = hppResolvedShift(activeDay, cfg);
    const hasCustomShift = new Map(hppState.shifts).has(activeDay);
    const stops = shift
      ? cfg.blocks
          .filter((b) => b.day === null || b.day === activeDay)
          .map((b) => ({
            start: Math.max(shift.start, b.start),
            end: Math.min(shift.end, b.end),
            type: b.type,
          }))
          .filter((b) => b.end > b.start)
      : [];

    const overlap = new Map<number, string>();
    const lineTracker = new Map<string, { r: HppBottlingRun; start: number; end: number }>();
    for (const item of [...runsToday].sort((a, b) => a.start - b.start)) {
      const last = lineTracker.get(item.r.line);
      if (last && item.start < last.end - 2 * HPP_MIN) {
        const label = `${item.r.line} overlap at ${hppFormatShortTime(item.start)} (rows ${last.r.row} & ${item.r.row})`;
        overlap.set(last.r.row, label);
        overlap.set(item.r.row, label);
      }
      if (!last || item.end > last.end) lineTracker.set(item.r.line, item);
    }

    const res = hppState.interval || 30;
    const slotOf = (t: number) => Math.floor(t / (res * HPP_MIN)) * res * HPP_MIN;
    const eventStarts = events.map((d) => slotOf(d.arrival ?? 0));
    const startBounds = [...runsToday.map((r) => r.start), ...eventStarts];
    const endBounds = [
      ...runsToday.map((r) => r.end),
      ...eventStarts.map((t) => t + res * HPP_MIN),
    ];
    if (shift) {
      startBounds.push(activeDay + shift.start * HPP_MIN);
      endBounds.push(activeDay + shift.end * HPP_MIN);
    }
    if (manual && demand.length) {
      startBounds.push(slotOf(Math.min(...demand.map((j) => j.ready))));
      endBounds.push(slotOf(Math.max(...demand.map((j) => j.ready))) + res * HPP_MIN);
    }
    const hour = 60 * HPP_MIN;
    const from = Math.max(
      activeDay,
      Math.floor((startBounds.length ? Math.min(...startBounds) : activeDay + 8 * hour) / hour) * hour
    );
    const to = Math.min(
      endDay,
      Math.max(
        from + hour,
        Math.ceil((endBounds.length ? Math.max(...endBounds) : activeDay + 18 * hour) / hour) * hour
      )
    );
    const pct = (t: number) =>
      ((Math.max(from, Math.min(to, t)) - from) * 100) / Math.max(1, to - from);
    const ticks: number[] = [];
    for (let t = from; t < to; t += hour) ticks.push(t);

    const lineNames = [
      ...new Set([...runsToday.map((x) => x.r.line), ...events.map((d) => d.run.line)]),
    ].sort();
    const queue = hppStagingQueue(report.dolavs, dailyPlan.scheduled, activeDay, 60);
    const completed = hppDolavCompletions(dailyPlan.scheduled);
    const carry = hppCarryoverFor(activeDay, report.dolavs, completed);
    const cycleBlocks = hppCycleBlocks(cyclesToday);

    const activeBlocks = hppState.blocks.filter((b) => b.day === null || b.day === activeDay);
    const deducted = resolvedShift
      ? Math.max(0, resolvedShift.prodEnd - resolvedShift.prodStart - hppMachineMinutes(activeDay, cfg))
      : 0;

    return {
      isPreview,
      cfg,
      manual,
      events,
      runsToday,
      cyclesToday,
      cleansToday,
      demand,
      shift,
      resolvedShift,
      hasCustomShift,
      stops,
      overlap,
      res,
      hour,
      from,
      to,
      pct,
      ticks,
      lineNames,
      queue,
      completed,
      carry,
      cycleBlocks,
      activeBlocks,
      deducted,
    };
  }, [report, dailyPlan, previewWindow, activeDay, hppState.interval, hppState.blocks, hppState.shifts]);

  // Workbench CSV export payload for tabs 3 & 4
  const workbenchExport = useMemo<{
    filename: string;
    headers: string[];
    rows: (string | number)[][];
  } | null>(() => {
    if (!report) return null;
    if (activeTab === 'arrivals') {
      const rows = report.dolavs
        .filter((d) => allDays || hppDayOf(d.arrival ?? 0) === activeDay)
        .map((d) => [
          hppFormatStamp(d.arrival),
          hppFormatStamp(d.release),
          d.run.line,
          d.run.sku,
          d.run.batch || '—',
          d.id,
          d.qty,
          d.baskets,
          d.part ? 'Part-filled' : 'Full',
          hppFormatStamp(d.finish),
        ]);
      return rows.length
        ? {
            filename: 'HPP_arrivals',
            headers: [
              'HPP arrival',
              'Bottling release',
              'Line',
              'SKU',
              'Batch',
              'Dolav',
              'Bottles',
              'Baskets',
              'Fill',
              'HPP finish',
            ],
            rows,
          }
        : null;
    }
    if (activeTab === 'intervals') {
      const interval = hppState.interval || 30;
      const selectedDays = allDays ? report.days : [activeDay];
      const lines = [
        ...new Set(
          report.dolavs
            .filter((d) => allDays || hppDayOf(d.arrival ?? 0) === activeDay)
            .map((d) => d.run.line)
        ),
      ].sort();
      const rows = selectedDays.flatMap((date) => {
        const planForDate = computeWorkboardPlan(report, previewWindow, date);
        const profile = hppStagingQueue(report.dolavs, planForDate.scheduled, date, interval);
        const daily = report.dolavs.filter((d) => hppDayOf(d.arrival ?? 0) === date);
        const slots = new Map(hppArrivalIntervals(daily, interval));
        return profile.bins
          .filter((b) => slots.has(b.from) || b.changed || (b.from === date && b.waiting > 0))
          .map((b) => {
            const arrivals = slots.get(b.from) || [];
            return [
              hppFormatDate(date),
              intervalLabel(b.from, interval),
              ...lines.map((line) => arrivals.filter((d) => d.run.line === line).length),
              arrivals.length,
              arrivals.reduce((t, d) => t + d.qty, 0),
              b.waiting,
            ];
          });
      });
      return rows.length
        ? {
            filename: 'HPP_intervals',
            headers: ['Day', 'Interval', ...lines, 'Arrivals', 'Bottles', 'Cumulative Waiting'],
            rows,
          }
        : null;
    }
    return null;
  }, [report, activeTab, allDays, activeDay, hppState.interval, previewWindow]);

  // Runs tab ordering
  const sortedRunsForTab = useMemo(() => {
    if (!report) return [];
    const base = [...report.runs].sort(
      (a, b) => a.priority - b.priority || a.startAt - b.startAt || a.row - b.row
    );
    if (!runOrderDraft) return base;
    const ranks = new Map(runOrderDraft.map((row, idx) => [row, idx]));
    return base.sort((a, b) => (ranks.get(a.row) ?? 9999) - (ranks.get(b.row) ?? 9999));
  }, [report, runOrderDraft]);

  const visibleRunsInTab = useMemo(
    () => sortedRunsForTab.filter((r) => allDays || r.day === activeDay),
    [sortedRunsForTab, allDays, activeDay]
  );

  // V0.4.1 manual fallback forms & tables
  const hppRunFields: FieldSpec[] = [
    ...DEPARTMENT_FIELDS.HPP,
    { key: 'startAt', label: 'Start', type: 'datetime-local' },
    { key: 'finishAt', label: 'Finish / ready', type: 'datetime-local' },
    { key: 'status', label: 'Status', type: 'select:Draft|Planned|Complete|Blocked' },
    { key: 'notes', label: 'Notes', type: 'text' },
  ];
  const hppScheduleRuns = week.runs.filter((r) => r.department === 'HPP');
  const displayRunFields = hppRunFields.slice(0, Math.min(hppRunFields.length, 10));
  const hppRunRows: TableCell[][] = hppScheduleRuns.map((r) => [
    ...displayRunFields.map((f) => {
      const v = (r as unknown as Record<string, unknown>)[f.key];
      return v == null || v === '' ? '—' : String(v);
    }),
    r.startAt || '—',
    r.finishAt || '—',
    fmt(workload(r)),
    <>
      <button type="button" onClick={() => setEditingRun(r)}>
        Edit
      </button>{' '}
      <button type="button" onClick={() => onDeleteRecord('runs', r.id)}>
        Delete
      </button>
    </>,
  ]);

  // Computed metrics for KPI strip
  const peakDay = weeklyDayStats
    .filter((d) => d.hours > 0)
    .sort((a, b) => capacityPressure(b) - capacityPressure(a))[0];
  const unknownDolavs = report ? report.dolavs.filter((d) => d.run.kind === 'unknown') : [];
  const pendingClaimRuns = new Set(unknownDolavs.map((d) => d.run)).size;
  const unresolvedRuns = report
    ? report.runs
        .filter((r) => r.kind === 'unknown')
        .sort((a, b) => a.startAt - b.startAt || a.row - b.row)
    : [];
  const allSkus = report ? [...new Set(report.runs.map((r) => r.sku))].sort() : [];

  return (
    <div className="hpp-workspace">
      {/* Top workspace toolbar */}
      <div className="hpp-top-bar">
        <div className="hpp-top-left">
          <span className="hpp-date-pill">HPP Planning Workboard</span>
          {report && hasPlanData ? (
            <span className="hpp-date-pill">
              {hppFormatDate(activeWeekFirstDay)} – {hppFormatDate(activeWeekFirstDay + 6 * HPP_DAY)}
            </span>
          ) : null}
        </div>

        <div className="hpp-header-actions">
          <div className="hpp-view-switch" role="group" aria-label="Plan data source">
            <button
              type="button"
              aria-pressed={hppState.sourceMode === 'shared'}
              onClick={() => handleSwitchSource('shared')}
              title="Use Bottling runs from the active weekly plan"
            >
              Shared Bottling ({sharedBottlingPreview.runs.length})
            </button>
            <button
              type="button"
              aria-pressed={hppState.sourceMode === 'paste'}
              onClick={() => handleSwitchSource('paste')}
              title="Use pasted Excel bottling worksheet"
            >
              Pasted Excel
            </button>
          </div>
          <button type="button" onClick={() => setPasteOpen(true)}>
            Paste / Example
          </button>
          <button type="button" onClick={() => setSettingsOpen(true)}>
            SCADA &amp; stops
          </button>
          <button type="button" disabled={!hasPlanData} onClick={handleExportExcel}>
            Export Excel
          </button>
          <button
            type="button"
            className="primary"
            disabled={!report?.runs.length}
            onClick={handleSyncToSharedWeek}
          >
            Sync HPP to week
          </button>
        </div>
      </div>

      {reportBundle.error ? (
        <div className="warn" role="alert">
          {reportBundle.error}
        </div>
      ) : null}

      {!hasPlanData ? (
        <section className="hpp-empty-state">
          <h2>Load a bottling plan into HPP</h2>
          <p className="muted">
            {hppState.sourceMode === 'shared'
              ? `WC ${week.mondayDate} currently has no usable Bottling runs. Plan runs in Bottling, switch to Pasted Excel, or load the 14 Dec example.`
              : 'Paste a weekly plan from Excel to see dolav releases, staging and HPP timing.'}
          </p>
          <div className="hpp-row">
            {hppState.sourceMode === 'shared' ? (
              <button type="button" className="primary" onClick={() => onNavigate('Bottling')}>
                Go to Bottling planner
              </button>
            ) : null}
            <button
              type="button"
              className={hppState.sourceMode === 'paste' ? 'primary' : undefined}
              onClick={() => setPasteOpen(true)}
            >
              Paste plan
            </button>
            <button type="button" onClick={handleLoadExample}>
              Load 14 Dec example
            </button>
          </div>
        </section>
      ) : report ? (
        <>
          {/* KPI strip + Scheduling mode */}
          <div className="hpp-workboard-cards">
            <div className="hpp-workboard-metrics">
              <div className="hpp-board-card">
                <span>Planned bottles</span>
                <strong>{hppFormatInt(report.dolavs.reduce((s, d) => s + d.qty, 0))}</strong>
                <small>
                  {hppFormatInt(report.dolavs.length)} dolavs ·{' '}
                  {hppFormatInt(report.dolavs.reduce((s, d) => s + d.baskets, 0))} baskets
                </small>
              </div>
              <div className="hpp-board-card">
                <span>Estimated cycles</span>
                <strong>{hppFormatInt(report.jobs.length)}</strong>
                <small>
                  {hppFormatDuration(report.jobs.length * report.cfg.pace)} workload ·{' '}
                  {report.jobs.filter(hppIsSharedJob).length} shared
                </small>
              </div>
              <div className="hpp-board-card">
                <span>Peak capacity day</span>
                <strong>{peakDay ? hppFormatDate(peakDay.day) : '—'}</strong>
                <small>
                  {peakDay
                    ? `${hppFormatDuration(peakDay.hours)} / ${
                        peakDay.capacity
                          ? `${hppFormatDuration(peakDay.capacity)} (${Math.round(
                              capacityPressure(peakDay) * 100
                            )}%)`
                          : '0h available'
                      }`
                    : 'No HPP workload'}
                </small>
              </div>
              <div className={`hpp-board-card${pendingClaimRuns > 0 ? ' hpp-board-alert' : ''}`}>
                <span>Claims to check</span>
                <strong>{hppFormatInt(unknownDolavs.length)} dolavs</strong>
                <small>
                  {pendingClaimRuns} run{pendingClaimRuns === 1 ? '' : 's'} to confirm
                </small>
                {pendingClaimRuns > 0 ? (
                  <button type="button" onClick={() => setClaimsOpen(true)}>
                    Resolve
                  </button>
                ) : null}
              </div>
            </div>

            <div className="hpp-board-card hpp-scope-mode">
              <label>
                Scheduling mode
                <select
                  aria-label="Scheduling mode"
                  value={hppState.settings.order}
                  onChange={(e) => {
                    const order = e.target.value as HppOrderMode;
                    updateHppState((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, order },
                    }));
                  }}
                >
                  {ORDER_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="hpp-picker-field">
                <span>Priority SKUs</span>
                <button
                  type="button"
                  className="hpp-picker-trigger"
                  onClick={() => setPriorityOpen(true)}
                  title={
                    report.cfg.prioritySkus.length
                      ? report.cfg.prioritySkus.join(', ')
                      : 'Choose priority SKUs'
                  }
                >
                  {report.cfg.prioritySkus.length === 1
                    ? report.cfg.prioritySkus[0]
                    : report.cfg.prioritySkus.length
                      ? `${report.cfg.prioritySkus.length} selected`
                      : 'None'}
                </button>
              </div>
              <p className="muted">
                {report.cfg.pace} sec/cycle · {report.cfg.perCycle} baskets · {report.cfg.lag} min lag
              </p>
            </div>
          </div>

          {/* Weekly workload & shift hours */}
          <section>
            <div className="hpp-report-head">
              <div>
                <h2>Weekly HPP workload &amp; shift hours</h2>
                <p className="muted">
                  Select a day to inspect bottling flow, staging and cycle timing.
                </p>
              </div>
              <div className="hpp-row">
                {activeWeekFirstDay > hppWeekStart(report.days[0]) ? (
                  <button
                    type="button"
                    aria-label="Previous week"
                    onClick={() => selectDay(activeWeekFirstDay - 7 * HPP_DAY)}
                  >
                    ←
                  </button>
                ) : null}
                {activeWeekFirstDay < hppWeekStart(report.days[report.days.length - 1]) ? (
                  <button
                    type="button"
                    aria-label="Next week"
                    onClick={() => selectDay(activeWeekFirstDay + 7 * HPP_DAY)}
                  >
                    →
                  </button>
                ) : null}
                <button type="button" aria-pressed={shiftEditorOpen} onClick={toggleShiftEditor}>
                  Edit shift hours
                </button>
                {shiftEditorOpen ? (
                  <>
                    <button type="button" className="primary" onClick={applyWeekShiftDraft}>
                      Apply hours
                    </button>
                    <button type="button" onClick={toggleShiftEditor}>
                      Cancel
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            <div className="hpp-week-chart">
              {visibleWeekCards.map((d) => {
                const carry = hppCarryoverFor(
                  d.day,
                  report.dolavs,
                  hppDolavCompletions(dailyPlan?.scheduled ?? [])
                );
                const hasCarryover = carry.incoming.length > 0 || carry.outgoing.length > 0;
                const fillPct = d.capacity
                  ? Math.min(100, (100 * d.hours) / d.capacity)
                  : d.hours
                    ? 100
                    : 0;
                const draft = shiftDraft.get(d.day);

                return (
                  <article key={d.day} className="hpp-shift-day-card">
                    <button
                      type="button"
                      className="hpp-week-day"
                      aria-pressed={d.day === activeDay}
                      onClick={() => selectDay(d.day)}
                    >
                      <span className="hpp-week-day-head">
                        <strong>{hppFormatDate(d.day)}</strong>
                        <span>{d.count} dolavs</span>
                      </span>
                      <span
                        className="hpp-week-bar"
                        aria-label={
                          d.capacity
                            ? `${Math.round((100 * d.hours) / d.capacity)}% of available shift`
                            : 'No available shift time'
                        }
                      >
                        <span
                          className={`hpp-week-fill${d.hours > d.capacity ? ' over' : ''}`}
                          style={{ width: `${fillPct}%` }}
                        />
                      </span>
                      <span className="hpp-week-day-foot">
                        <span>{hppFormatDuration(d.hours)}</span>
                        <span>
                          {hppShiftFor(d.day, report.cfg) ? hppFormatDuration(d.capacity) : 'Closed'}
                        </span>
                      </span>
                      <span
                        className={`hpp-week-carryover${hasCarryover ? '' : ' empty'}`}
                        title={
                          hasCarryover
                            ? `Dolav carryover: ${carry.incoming.length} from earlier days, ${carry.outgoing.length} still open at midnight`
                            : undefined
                        }
                      >
                        {hasCarryover
                          ? `${carry.incoming.length} in · ${carry.outgoing.length} out`
                          : 'No carryover'}
                      </span>
                    </button>

                    {shiftEditorOpen && draft ? (
                      <div className="hpp-inline-shift">
                        <label className="inline">
                          <input
                            type="checkbox"
                            checked={draft.open}
                            onChange={(e) => {
                              const next = new Map(shiftDraft);
                              next.set(d.day, { ...draft, open: e.target.checked });
                              setShiftDraft(next);
                            }}
                          />
                          <span>{draft.open ? 'Open' : 'Closed'}</span>
                        </label>
                        <label>
                          Start
                          <input
                            type="time"
                            disabled={!draft.open}
                            value={draft.start}
                            onChange={(e) => {
                              const next = new Map(shiftDraft);
                              next.set(d.day, { ...draft, start: e.target.value });
                              setShiftDraft(next);
                            }}
                          />
                        </label>
                        <label>
                          Finish
                          <input
                            type="time"
                            disabled={!draft.open}
                            value={draft.end}
                            onChange={(e) => {
                              const next = new Map(shiftDraft);
                              next.set(d.day, { ...draft, end: e.target.value });
                              setShiftDraft(next);
                            }}
                          />
                        </label>
                        <label>
                          Start-up (min)
                          <input
                            type="number"
                            min={0}
                            step={15}
                            disabled={!draft.open}
                            value={draft.startupMin}
                            onChange={(e) => {
                              const next = new Map(shiftDraft);
                              next.set(d.day, { ...draft, startupMin: e.target.value });
                              setShiftDraft(next);
                            }}
                          />
                        </label>
                        <label>
                          End clean (min)
                          <input
                            type="number"
                            min={0}
                            step={15}
                            disabled={!draft.open}
                            value={draft.endCleanMin}
                            onChange={(e) => {
                              const next = new Map(shiftDraft);
                              next.set(d.day, { ...draft, endCleanMin: e.target.value });
                              setShiftDraft(next);
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const isDefaultOpen = report.cfg.days.includes(new Date(d.day).getUTCDay());
                            const next = new Map(shiftDraft);
                            next.set(d.day, {
                              open: isDefaultOpen,
                              start: hppFormatShortTime(report.cfg.shiftStart * HPP_MIN),
                              end: hppFormatShortTime(report.cfg.shiftEnd * HPP_MIN),
                              startupMin: String(report.cfg.startupMin ?? 60),
                              endCleanMin: String(report.cfg.endCleanMin ?? 120),
                            });
                            setShiftDraft(next);
                          }}
                        >
                          Use default
                        </button>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>

            <p className="muted hpp-chart-note">
              {report.cfg.order === 'manual'
                ? 'Workload is shown against net production time after start-up, end clean, and planned stops.'
                : `Scheduled cycles and mid-shift CIP blocks are shown against net production time after ${report.cfg.startupMin}m start-up, ${report.cfg.endCleanMin}m end-of-shift clean, and planned stops. Clean never carries over.`}
            </p>
            {hoursError ? (
              <p className="warn" role="alert">
                {hoursError}
              </p>
            ) : null}
          </section>

          {/* Daily Flow & Staging Queue */}
          {dailyDetails && dailyPlan ? (
            <section className="hpp-daily-board">
              <div className="hpp-report-head">
                <div>
                  <h3>{hppFormatDate(activeDay)} · Daily flow &amp; staging queue</h3>
                  <div className="hpp-day-facts">
                    <span>
                      {dailyDetails.resolvedShift
                        ? `${shiftLabel(dailyDetails.resolvedShift)} (${dailyDetails.resolvedShift.startupMin}m start-up · ${dailyDetails.resolvedShift.endCleanMin}m end clean)`
                        : 'HPP closed'}
                    </span>
                    <span>{hppFormatInt(dailyDetails.events.length)} arriving</span>
                    <span>
                      {dailyDetails.manual
                        ? `${hppFormatInt(dailyDetails.demand.length)} cycles available`
                        : `${hppFormatInt(dailyDetails.cyclesToday.length)}${
                            dailyDetails.isPreview ? ' cycles in preview' : ' cycles scheduled'
                          }`}
                    </span>
                    {dailyDetails.carry.incoming.length || dailyDetails.carry.outgoing.length ? (
                      <button
                        type="button"
                        className="hpp-daily-carryover"
                        onClick={() => setCarryoverOpen(true)}
                      >
                        Dolav carryover: {dailyDetails.carry.incoming.length} in ·{' '}
                        {dailyDetails.carry.outgoing.length} out
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="hpp-row">
                  <div className="hpp-shift-inputs-daily">
                    <label className="inline">
                      <input
                        type="checkbox"
                        checked={Boolean(dailyDetails.shift)}
                        onChange={(e) => {
                          const baseStart = hppFormatShortTime(
                            (dailyDetails.shift?.start ?? report.cfg.shiftStart) * HPP_MIN
                          );
                          const baseEnd = hppFormatShortTime(
                            (dailyDetails.shift?.end ?? report.cfg.shiftEnd) * HPP_MIN
                          );
                          updateDailyShift(e.target.checked, baseStart, baseEnd);
                        }}
                      />
                      <span>HPP Open</span>
                    </label>
                    <label>
                      Start
                      <input
                        type="time"
                        disabled={!dailyDetails.shift}
                        value={hppFormatShortTime(
                          (dailyDetails.shift?.start ?? report.cfg.shiftStart) * HPP_MIN
                        )}
                        onChange={(e) => {
                          const endStr = hppFormatShortTime(
                            (dailyDetails.shift?.end ?? report.cfg.shiftEnd) * HPP_MIN
                          );
                          updateDailyShift(true, e.target.value, endStr);
                        }}
                      />
                    </label>
                    <label>
                      Finish
                      <input
                        type="time"
                        disabled={!dailyDetails.shift}
                        value={hppFormatShortTime(
                          (dailyDetails.shift?.end ?? report.cfg.shiftEnd) * HPP_MIN
                        )}
                        onChange={(e) => {
                          const startStr = hppFormatShortTime(
                            (dailyDetails.shift?.start ?? report.cfg.shiftStart) * HPP_MIN
                          );
                          updateDailyShift(true, startStr, e.target.value);
                        }}
                      />
                    </label>
                    <label>
                      Start-up (m)
                      <input
                        type="number"
                        min={0}
                        step={15}
                        disabled={!dailyDetails.shift}
                        value={dailyDetails.resolvedShift?.startupMin ?? report.cfg.startupMin ?? 60}
                        onChange={(e) => {
                          const startStr = hppFormatShortTime(
                            (dailyDetails.shift?.start ?? report.cfg.shiftStart) * HPP_MIN
                          );
                          const endStr = hppFormatShortTime(
                            (dailyDetails.shift?.end ?? report.cfg.shiftEnd) * HPP_MIN
                          );
                          updateDailyShift(true, startStr, endStr, e.target.value);
                        }}
                      />
                    </label>
                    <label>
                      End clean (m)
                      <input
                        type="number"
                        min={0}
                        step={15}
                        disabled={!dailyDetails.shift}
                        value={dailyDetails.resolvedShift?.endCleanMin ?? report.cfg.endCleanMin ?? 120}
                        onChange={(e) => {
                          const startStr = hppFormatShortTime(
                            (dailyDetails.shift?.start ?? report.cfg.shiftStart) * HPP_MIN
                          );
                          const endStr = hppFormatShortTime(
                            (dailyDetails.shift?.end ?? report.cfg.shiftEnd) * HPP_MIN
                          );
                          updateDailyShift(true, startStr, endStr, undefined, e.target.value);
                        }}
                      />
                    </label>
                    {dailyDetails.hasCustomShift ? (
                      <button type="button" onClick={() => resetDailyShift(activeDay)}>
                        Reset day
                      </button>
                    ) : null}
                  </div>

                  <button type="button" onClick={() => setWhatIfOpen(true)}>
                    {previewWindow
                      ? `What-if: ${shiftLabel(previewWindow.shift)}${
                          previewWindow.scope === 'week' ? ' · Weekdays' : ''
                        }`
                      : 'What-if hours'}
                  </button>
                  <select
                    aria-label="Arrival interval bin"
                    value={hppState.interval || 30}
                    onChange={(e) =>
                      updateHppState((prev) => ({ ...prev, interval: Number(e.target.value) }))
                    }
                  >
                    <option value={15}>Bin: 15 min</option>
                    <option value={30}>Bin: 30 min</option>
                    <option value={60}>Bin: 60 min</option>
                  </select>
                </div>
              </div>

              {dailyHoursError ? (
                <p className="warn" role="alert">
                  {dailyHoursError}
                </p>
              ) : null}

              {/* Check badges */}
              <div className="hpp-board-checks">
                {dailyDetails.isPreview ? (
                  <span>What-if preview · export uses saved hours</span>
                ) : null}
                {report.omitted.filter((r) => r.missingBpm).length > 0 ? (
                  <button
                    type="button"
                    className="check-danger"
                    onClick={() => setMissingBpmOpen(true)}
                  >
                    Enter missing BPM ·{' '}
                    {hppFormatInt(
                      report.omitted
                        .filter((r) => r.missingBpm)
                        .reduce((sum, r) => sum + r.qty, 0)
                    )}{' '}
                    bottles excluded
                  </button>
                ) : null}
                {(() => {
                  const unconfirmed = new Set(
                    dailyDetails.events.filter((d) => d.run.kind === 'unknown').map((d) => d.run)
                  ).size;
                  return unconfirmed ? (
                    <button
                      type="button"
                      className="check-danger"
                      onClick={() => setClaimsOpen(true)}
                    >
                      {unconfirmed} unconfirmed run{unconfirmed === 1 ? '' : 's'} · Resolve
                    </button>
                  ) : null;
                })()}
                {dailyDetails.overlap.size > 0 ? (
                  <button
                    type="button"
                    className="check-danger"
                    onClick={() => {
                      setAllDays(false);
                      setActiveTab('runs');
                    }}
                  >
                    {[...new Set(dailyDetails.overlap.values())].join(' · ')}
                  </button>
                ) : null}
                <button type="button" onClick={() => setSettingsOpen(true)}>
                  Transfer lag: {report.cfg.lag} min
                </button>
                {(() => {
                  const notes = report.notes.filter((n) => !n.includes('overlapping runs'));
                  return notes.length ? (
                    <button type="button" onClick={() => setChecksOpen(true)}>
                      {notes.length} plan check{notes.length === 1 ? '' : 's'}
                    </button>
                  ) : null;
                })()}
              </div>

              {/* Breaks & Cleaning Bar */}
              <div className="hpp-break-bar" aria-label="Breaks and Cleaning">
                <div className="hpp-break-bar-top">
                  <div className="hpp-break-bar-heading">
                    <h4>Breaks &amp; Cleaning</h4>
                    <span
                      className="hpp-summary-pill"
                      data-deducted={dailyDetails.deducted > 0 ? 'true' : 'false'}
                    >
                      {dailyDetails.activeBlocks.length
                        ? `${dailyDetails.deducted}m deducted`
                        : 'No stops today'}
                    </span>
                  </div>
                  <div className="hpp-break-bar-controls">
                    <div className="hpp-break-segment" role="group" aria-label="Stop type">
                      <button
                        type="button"
                        aria-pressed={blockType === 'break'}
                        onClick={() => setBlockType('break')}
                      >
                        Break
                      </button>
                      <button
                        type="button"
                        aria-pressed={blockType === 'clean'}
                        onClick={() => setBlockType('clean')}
                      >
                        Clean
                      </button>
                    </div>
                    <div className="hpp-break-time-pill">
                      <input
                        type="time"
                        aria-label="Stop start time"
                        value={blockStart}
                        onChange={(e) => setBlockStart(e.target.value)}
                      />
                      <span aria-hidden="true">–</span>
                      <input
                        type="time"
                        aria-label="Stop finish time"
                        value={blockFinish}
                        onChange={(e) => setBlockFinish(e.target.value)}
                      />
                    </div>
                    <div className="hpp-break-segment" role="group" aria-label="Stop scope">
                      <button
                        type="button"
                        aria-pressed={blockScope === 'date'}
                        onClick={() => setBlockScope('date')}
                      >
                        This day
                      </button>
                      <button
                        type="button"
                        aria-pressed={blockScope === 'daily'}
                        onClick={() => setBlockScope('daily')}
                      >
                        Daily
                      </button>
                    </div>
                    <button type="button" className="primary" onClick={handleAddBlock}>
                      + Add
                    </button>
                  </div>
                </div>
                <div className="hpp-break-block-list">
                  {dailyDetails.activeBlocks.length ? (
                    dailyDetails.activeBlocks.map((b, i) => (
                      <span key={i} className={`hpp-break-stop-chip ${b.type}`}>
                        <strong>{b.type === 'clean' ? 'Clean' : 'Break'}</strong>
                        <span className="hpp-break-stop-time">{shiftLabel(b)}</span>
                        <span className="hpp-break-stop-meta">
                          {b.end - b.start}m · {b.day === null ? 'Daily' : 'This day'}
                        </span>
                        <button
                          type="button"
                          className="hpp-break-stop-remove"
                          aria-label={`Remove ${b.type} ${shiftLabel(b)}`}
                          onClick={() => handleRemoveBlock(b)}
                        >
                          ×
                        </button>
                      </span>
                    ))
                  ) : (
                    <p className="muted hpp-break-empty">
                      No breaks or cleaning windows scheduled for this day.
                    </p>
                  )}
                </div>
                {blockError ? (
                  <p className="warn hpp-break-error" role="alert">
                    {blockError}
                  </p>
                ) : null}
              </div>

              {/* Daily Timeline */}
              <div className="scroll">
                <div
                  className="hpp-timeline"
                  style={
                    {
                      '--hpp-hour': `${(100 * dailyDetails.hour) / Math.max(1, dailyDetails.to - dailyDetails.from)}%`,
                    } as React.CSSProperties
                  }
                >
                  <div className="hpp-timeline-grid">
                    <div className="hpp-lane-label">Time</div>
                    <div className="hpp-lane-track axis">
                      {dailyDetails.ticks.map((t) => (
                        <span
                          key={t}
                          className="hpp-tick"
                          style={{ left: `${dailyDetails.pct(t)}%` }}
                        >
                          {hppFormatShortTime(t)}
                        </span>
                      ))}
                    </div>
                  </div>

                  {!dailyDetails.lineNames.length ? (
                    <div className="hpp-timeline-grid hpp-compact-lane">
                      <div className="hpp-lane-label">Bottling</div>
                      <div className="hpp-lane-track">
                        <span className="hpp-closed-hours">No runs or releases</span>
                      </div>
                    </div>
                  ) : (
                    dailyDetails.lineNames.map((line) => {
                      const hasOverlap = dailyDetails.runsToday.some(
                        (item) => item.r.line === line && dailyDetails.overlap.has(item.r.row)
                      );
                      const lineEvents = dailyDetails.events.filter((d) => d.run.line === line);
                      const eventBins = new Map<number, typeof lineEvents>();
                      for (const ev of lineEvents) {
                        const slot =
                          Math.floor((ev.arrival ?? 0) / (dailyDetails.res * HPP_MIN)) *
                          dailyDetails.res *
                          HPP_MIN;
                        const arr = eventBins.get(slot) || [];
                        arr.push(ev);
                        eventBins.set(slot, arr);
                      }

                      return (
                        <div
                          key={line}
                          className={`hpp-timeline-grid${hasOverlap ? ' hpp-overlap-lane' : ''}`}
                        >
                          <div className="hpp-lane-label">{line}</div>
                          <div className="hpp-lane-track">
                            {dailyDetails.runsToday
                              .filter((item) => item.r.line === line)
                              .map(({ r, start, end }) => {
                                const issue = dailyDetails.overlap.get(r.row);
                                return (
                                  <React.Fragment key={r.row}>
                                    <span
                                      className={`hpp-activity${
                                        issue || r.kind === 'unknown' ? ' run-conflict' : ''
                                      }`}
                                      style={{
                                        left: `${dailyDetails.pct(start)}%`,
                                        width: `${Math.max(0.25, dailyDetails.pct(end) - dailyDetails.pct(start))}%`,
                                      }}
                                      title={`${r.sku} · ${hppFormatInt(r.qty)} bottles · ${hppFormatClock(
                                        start
                                      )}–${hppFormatClock(end)}${issue ? ` · ${issue}` : ''}`}
                                    >
                                      {r.sku}
                                    </span>
                                    {issue ? (
                                      <span
                                        className="hpp-overlap-badge"
                                        style={{ left: `${dailyDetails.pct(start)}%` }}
                                        title={issue}
                                      >
                                        Overlap
                                      </span>
                                    ) : null}
                                  </React.Fragment>
                                );
                              })}
                            {[...eventBins.entries()].map(([slotStart, group]) => (
                              <span
                                key={slotStart}
                                className="hpp-load-marker"
                                style={{
                                  left: `${dailyDetails.pct(slotStart)}%`,
                                  width: `${
                                    dailyDetails.pct(slotStart + dailyDetails.res * HPP_MIN) -
                                    dailyDetails.pct(slotStart)
                                  }%`,
                                }}
                                title={`${intervalLabel(slotStart, dailyDetails.res)} · ${
                                  group.length
                                } · ${group
                                  .map(
                                    (d) =>
                                      `${d.run.line} · ${d.run.sku} ${d.id} at ${hppFormatClock(d.arrival)}`
                                  )
                                  .join(', ')}`}
                              >
                                {group.length}
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })
                  )}

                  <div className="hpp-timeline-grid hpp-queue-lane">
                    <div className="hpp-lane-label">Staging queue</div>
                    <div className="hpp-lane-track">
                      {dailyDetails.queue.bins
                        .filter(
                          (b) => b.end > dailyDetails.from && b.from < dailyDetails.to && b.waiting > 0
                        )
                        .map((b) => (
                          <span
                            key={b.from}
                            className={`hpp-queue-mark${b.waiting === dailyDetails.queue.peak ? ' peak' : ''}`}
                            style={{
                              left: `${dailyDetails.pct(b.from)}%`,
                              width: `${dailyDetails.pct(b.end) - dailyDetails.pct(b.from)}%`,
                              height: `${
                                12 + (18 * b.waiting) / Math.max(dailyDetails.queue.peak, 1)
                              }px`,
                            }}
                            title={`${intervalLabel(b.from, 60)} · ${
                              b.waiting
                            } waiting at the end of the hour`}
                          >
                            {b.waiting}
                          </span>
                        ))}
                      {!dailyDetails.queue.peak ? (
                        <span className="hpp-closed-hours">No queue</span>
                      ) : null}
                    </div>
                  </div>

                  <div className="hpp-timeline-grid hpp-lane">
                    <div className="hpp-lane-label">HPP hours</div>
                    <div className="hpp-lane-track">
                      {dailyDetails.resolvedShift ? (
                        <>
                          {dailyDetails.resolvedShift.prodEnd > dailyDetails.resolvedShift.prodStart ? (
                            <span
                              className="hpp-activity shift"
                              style={{
                                left: `${dailyDetails.pct(activeDay + dailyDetails.resolvedShift.prodStart * HPP_MIN)}%`,
                                width: `${
                                  dailyDetails.pct(activeDay + dailyDetails.resolvedShift.prodEnd * HPP_MIN) -
                                  dailyDetails.pct(activeDay + dailyDetails.resolvedShift.prodStart * HPP_MIN)
                                }%`,
                              }}
                              title={`HPP net production window ${shiftLabel({
                                start: dailyDetails.resolvedShift.prodStart,
                                end: dailyDetails.resolvedShift.prodEnd,
                              })}`}
                            >
                              Prod{' '}
                              {shiftLabel({
                                start: dailyDetails.resolvedShift.prodStart,
                                end: dailyDetails.resolvedShift.prodEnd,
                              })}
                            </span>
                          ) : null}
                          {dailyDetails.resolvedShift.prodStart > dailyDetails.resolvedShift.start ? (
                            <span
                              className="hpp-activity planned-startup"
                              style={{
                                left: `${dailyDetails.pct(activeDay + dailyDetails.resolvedShift.start * HPP_MIN)}%`,
                                width: `${
                                  dailyDetails.pct(activeDay + dailyDetails.resolvedShift.prodStart * HPP_MIN) -
                                  dailyDetails.pct(activeDay + dailyDetails.resolvedShift.start * HPP_MIN)
                                }%`,
                              }}
                              title={`Shift start-up (${dailyDetails.resolvedShift.startupMin} min) · ${shiftLabel({
                                start: dailyDetails.resolvedShift.start,
                                end: dailyDetails.resolvedShift.prodStart,
                              })}`}
                            >
                              Start-up
                            </span>
                          ) : null}
                          {dailyDetails.resolvedShift.end > dailyDetails.resolvedShift.prodEnd ? (
                            <span
                              className="hpp-activity planned-endclean"
                              style={{
                                left: `${dailyDetails.pct(activeDay + dailyDetails.resolvedShift.prodEnd * HPP_MIN)}%`,
                                width: `${
                                  dailyDetails.pct(activeDay + dailyDetails.resolvedShift.end * HPP_MIN) -
                                  dailyDetails.pct(activeDay + dailyDetails.resolvedShift.prodEnd * HPP_MIN)
                                }%`,
                              }}
                              title={`End-of-shift clean (${dailyDetails.resolvedShift.endCleanMin} min) · ${shiftLabel({
                                start: dailyDetails.resolvedShift.prodEnd,
                                end: dailyDetails.resolvedShift.end,
                              })}`}
                            >
                              End clean
                            </span>
                          ) : null}
                          {dailyDetails.stops.map((s, idx) => (
                            <span
                              key={idx}
                              className={`hpp-activity planned-${s.type}`}
                              style={{
                                left: `${dailyDetails.pct(activeDay + s.start * HPP_MIN)}%`,
                                width: `${
                                  dailyDetails.pct(activeDay + s.end * HPP_MIN) -
                                  dailyDetails.pct(activeDay + s.start * HPP_MIN)
                                }%`,
                              }}
                              title={`${s.type === 'clean' ? 'Clean' : 'Break'} · ${shiftLabel(s)}`}
                            >
                              {s.type === 'clean' ? 'Clean' : 'Break'}
                            </span>
                          ))}
                        </>
                      ) : (
                        <span className="hpp-closed-hours">Closed</span>
                      )}
                    </div>
                  </div>

                  <div className="hpp-timeline-grid hpp-lane">
                    <div className="hpp-lane-label">
                      {dailyDetails.isPreview
                        ? 'What-if schedule'
                        : dailyDetails.manual
                          ? 'Cycle demand'
                          : 'HPP schedule'}
                    </div>
                    <div className="hpp-lane-track">
                      {dailyDetails.manual ? (
                        dailyDetails.demand.length ? (
                          (() => {
                            const demandBins = new Map<number, typeof dailyDetails.demand>();
                            for (const j of dailyDetails.demand) {
                              const slot =
                                Math.floor(j.ready / (dailyDetails.res * HPP_MIN)) *
                                dailyDetails.res *
                                HPP_MIN;
                              const arr = demandBins.get(slot) || [];
                              arr.push(j);
                              demandBins.set(slot, arr);
                            }
                            return [...demandBins.entries()].map(([slotStart, group]) => (
                              <span
                                key={slotStart}
                                className="hpp-load-marker"
                                style={{
                                  left: `${dailyDetails.pct(slotStart)}%`,
                                  width: `${
                                    dailyDetails.pct(slotStart + dailyDetails.res * HPP_MIN) -
                                    dailyDetails.pct(slotStart)
                                  }%`,
                                }}
                                title={`${intervalLabel(slotStart, dailyDetails.res)} · ${
                                  group.length
                                } · ${group
                                  .map((j) => `${hppSkuLabel(j)} ready ${hppFormatClock(j.ready)}`)
                                  .join(', ')}`}
                              >
                                {group.length}
                              </span>
                            ));
                          })()
                        ) : (
                          <span className="hpp-closed-hours">No new cycle demand</span>
                        )
                      ) : (
                        <>
                          {dailyDetails.cycleBlocks.map((block, i) => (
                            <span
                              key={i}
                              className={`hpp-activity ${block.cls}`}
                              style={{
                                left: `${dailyDetails.pct(block.start)}%`,
                                width: `${Math.max(
                                  0.25,
                                  dailyDetails.pct(block.end) - dailyDetails.pct(block.start)
                                )}%`,
                              }}
                              title={`${block.label} · ${block.count} cycle(s) · ${hppFormatClock(
                                block.start
                              )}–${hppFormatClock(block.end)}`}
                            >
                              {block.label}
                            </span>
                          ))}
                          {dailyDetails.cleansToday.map((c, i) => (
                            <span
                              key={`clean-${i}`}
                              className="hpp-activity clean"
                              style={{
                                left: `${dailyDetails.pct(c.start)}%`,
                                width: `${Math.max(
                                  0.25,
                                  dailyDetails.pct(c.end) - dailyDetails.pct(c.start)
                                )}%`,
                              }}
                              title={`Non-vegan 2h CIP block${
                                c.insideProd === false ? ' (end-of-shift clean window)' : ' (inside production)'
                              } · ${hppFormatClock(c.start)}–${hppFormatClock(c.end)}`}
                            >
                              CIP Clean ({Math.round((c.end - c.start) / HPP_MIN)}m)
                            </span>
                          ))}
                          {!dailyDetails.cyclesToday.length && !dailyDetails.cleansToday.length ? (
                            <span className="hpp-closed-hours">No cycles scheduled</span>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="hpp-flow-legend">
                <span className="hpp-legend-swatch bott">Bottling runs &amp; arrivals</span>
                <span className="hpp-legend-swatch staging">Staging queue</span>
                <span className="hpp-legend-swatch shift">HPP shift / vegan cycles</span>
                <span className="hpp-legend-swatch shared">Shared cycles / cycle demand</span>
                <span className="hpp-legend-swatch conflict">Overlap / claim check</span>
              </div>
              <p className="muted hpp-queue-caption">
                {dailyDetails.isPreview
                  ? 'Preview peak'
                  : report.cfg.order === 'manual'
                    ? 'Forecast peak (arrival order)'
                    : 'Peak staging backlog'}
                : {dailyDetails.queue.peak} waiting
                {dailyDetails.queue.peak
                  ? ` at ${hppFormatClock(dailyDetails.queue.peakAt)}`
                  : ''}
                . Hourly bars show arrivals minus fully processed dolavs at the end of each hour.
              </p>
            </section>
          ) : null}

          {/* Operations Workbench */}
          <section aria-label="Operations workbench">
            <div className="hpp-workbench-head">
              <div className="hpp-workbench-tabs" role="tablist" aria-label="Workbench view">
                {(
                  [
                    ['packing', 'Cycle & Basket Packing'],
                    ['runs', 'Bottling Runs & Order'],
                    ['arrivals', 'Dolav Arrivals'],
                    ['intervals', 'Arrivals by Interval'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === key}
                    onClick={() => setActiveTab(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="hpp-row">
                <span className="muted">
                  {allDays ? 'Showing all days' : `Showing ${hppFormatDate(activeDay)}`}
                </span>
                <button type="button" aria-pressed={allDays} onClick={() => setAllDays((v) => !v)}>
                  {allDays ? 'Show selected day' : 'Show all days'}
                </button>
                {workbenchExport ? (
                  <button
                    type="button"
                    onClick={() => {
                      const csv = buildSafeCsv(workbenchExport.headers, workbenchExport.rows);
                      triggerFileDownload(
                        new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }),
                        `${workbenchExport.filename}.csv`
                      );
                    }}
                  >
                    Download CSV
                  </button>
                ) : null}
              </div>
            </div>

            {activeTab === 'packing' ? (
              <div>
                {(() => {
                  const ordered = [...report.jobs].sort(
                    (a, b) => (a.start ?? a.ready) - (b.start ?? b.ready) || a.run.row - b.run.row
                  );
                  const cards = ordered
                    .map((j, i) => ({ j, i }))
                    .filter(({ j }) => allDays || hppDayOf(j.start ?? j.ready) === activeDay);
                  return (
                    <>
                      <p className="muted">
                        {allDays ? 'All days' : hppFormatDate(activeDay)} · {cards.length} cycles ·{' '}
                        {report.cfg.perCycle} basket slots per cycle
                      </p>
                      <div className="hpp-packing-cards">
                        {cards.length ? (
                          cards.map(({ j, i }) => {
                            const statusLabel = hppIsSharedJob(j)
                              ? 'Shared'
                              : ({ unknown: 'Check claim', nonvegan: 'Non-vegan', vegan: 'Vegan' }[
                                  j.run.kind
                                ]);
                            const distinctSkus = [...new Set(j.loads.map((x) => x.run.sku))];
                            return (
                              <article key={i} className="hpp-packing-card">
                                <div className="hpp-packing-head">
                                  <span>
                                    C{String(i + 1).padStart(3, '0')} ·{' '}
                                    {j.start === null
                                      ? `Ready ${hppFormatStamp(j.ready)}`
                                      : `Start ${hppFormatStamp(j.start)}`}
                                  </span>
                                  <span
                                    className={`hpp-packing-status ${
                                      hppIsSharedJob(j) ? 'shared' : j.run.kind
                                    }`}
                                  >
                                    {statusLabel}
                                  </span>
                                </div>
                                <strong>{hppSkuLabel(j)}</strong>
                                <div
                                  className="hpp-basket-slots"
                                  style={{ '--hpp-baskets': report.cfg.perCycle } as React.CSSProperties}
                                >
                                  {Array.from({ length: report.cfg.perCycle }, (_, p) => {
                                    const d = j.loads[p];
                                    const shortSku = d?.run.sku.split('-')[1] || d?.run.sku;
                                    const bg = d
                                      ? BASKET_COLORS[
                                          distinctSkus.indexOf(d.run.sku) % BASKET_COLORS.length
                                        ]
                                      : undefined;
                                    return (
                                      <span
                                        key={p}
                                        className={d ? 'hpp-basket-filled' : 'hpp-basket-empty'}
                                        style={bg ? { background: bg } : undefined}
                                        title={
                                          d
                                            ? `${d.run.sku} · ${d.id} · ${j.quantities[p]} bottles`
                                            : 'Empty basket position'
                                        }
                                      >
                                        {d ? shortSku : '—'}
                                      </span>
                                    );
                                  })}
                                </div>
                              </article>
                            );
                          })
                        ) : (
                          <p>No cycles on this date.</p>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>
            ) : null}

            {activeTab === 'runs' ? (
              <div>
                <div className="hpp-report-head">
                  <p className="muted">
                    Use ↑ and ↓ to set priority. Claim changes recalculate immediately.
                  </p>
                  <button
                    type="button"
                    className="primary"
                    disabled={!sortedRunsForTab.length}
                    onClick={() => {
                      const orderList =
                        runOrderDraft || sortedRunsForTab.map((r) => r.row);
                      const nextMap = new Map<number, HppRunOverride>(hppState.overrides);
                      orderList.forEach((row, idx) => {
                        nextMap.set(row, { ...nextMap.get(row), priority: idx + 1 });
                      });
                      setOrderError('');
                      setRunOrderDraft(null);
                      updateHppState((prev) => ({
                        ...prev,
                        settings: { ...prev.settings, order: 'priority' },
                        overrides: [...nextMap.entries()],
                      }));
                    }}
                  >
                    Apply running order
                  </button>
                </div>
                {orderError ? (
                  <p className="warn" role="alert">
                    {orderError}
                  </p>
                ) : null}
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Priority</th>
                        <th>Move</th>
                        <th>Day</th>
                        <th>Line</th>
                        <th>SKU</th>
                        <th>Batch</th>
                        <th>Bottling start</th>
                        <th>Bottles</th>
                        <th>Claim</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRunsInTab.length ? (
                        visibleRunsInTab.map((r, i) => {
                          const globalIndex = sortedRunsForTab.indexOf(r);
                          return (
                            <tr key={r.row}>
                              <td>{globalIndex + 1}</td>
                              <td>
                                <div className="hpp-order-actions">
                                  <button
                                    type="button"
                                    aria-label={`Move up: ${r.sku} (row ${r.row})`}
                                    disabled={i === 0}
                                    onClick={() => {
                                      const next = sortedRunsForTab.map((x) => x.row);
                                      const toIdx = sortedRunsForTab.indexOf(visibleRunsInTab[i - 1]);
                                      [next[globalIndex], next[toIdx]] = [
                                        next[toIdx],
                                        next[globalIndex],
                                      ];
                                      setRunOrderDraft(next);
                                    }}
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Move down: ${r.sku} (row ${r.row})`}
                                    disabled={i === visibleRunsInTab.length - 1}
                                    onClick={() => {
                                      const next = sortedRunsForTab.map((x) => x.row);
                                      const toIdx = sortedRunsForTab.indexOf(visibleRunsInTab[i + 1]);
                                      [next[globalIndex], next[toIdx]] = [
                                        next[toIdx],
                                        next[globalIndex],
                                      ];
                                      setRunOrderDraft(next);
                                    }}
                                  >
                                    ↓
                                  </button>
                                </div>
                              </td>
                              <td>{hppFormatDate(r.day)}</td>
                              <td>{r.line}</td>
                              <td>{r.sku}</td>
                              <td>{r.batch || '—'}</td>
                              <td>{hppFormatStamp(r.startAt)}</td>
                              <td>{hppFormatInt(r.qty)}</td>
                              <td>
                                <select
                                  aria-label={`Planning claim for ${r.sku} (row ${r.row})`}
                                  value={r.kind}
                                  onChange={(e) => {
                                    const kind = e.target.value as HppClaimKind;
                                    const nextMap = new Map<number, HppRunOverride>(
                                      hppState.overrides
                                    );
                                    nextMap.set(r.row, { ...nextMap.get(r.row), kind });
                                    updateHppState((prev) => ({
                                      ...prev,
                                      overrides: [...nextMap.entries()],
                                    }));
                                  }}
                                >
                                  <option value="vegan">
                                    {!r.claim ? 'Vegan (blank claim)' : 'Vegan'}
                                  </option>
                                  <option value="nonvegan">Non-vegan</option>
                                  <option value="unknown">Check claim</option>
                                </select>
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={9} className="empty">
                            No runs on this date.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {activeTab === 'arrivals' && workbenchExport ? (
              <DataTable headers={workbenchExport.headers} rows={workbenchExport.rows} />
            ) : activeTab === 'arrivals' ? (
              <p className="muted">No entries for this date.</p>
            ) : null}

            {activeTab === 'intervals' && workbenchExport ? (
              <DataTable headers={workbenchExport.headers} rows={workbenchExport.rows} />
            ) : activeTab === 'intervals' ? (
              <p className="muted">No entries for this date.</p>
            ) : null}
          </section>
        </>
      ) : null}

      {/* Shared-week integration records, Capacity, Handovers & Opening Availability */}
      <details className="bot-fold">
        <summary>
          <strong>Shared week HPP records, capacity &amp; carryover</strong>
          <span>
            {hppScheduleRuns.length} synced/manual HPP run{hppScheduleRuns.length === 1 ? '' : 's'} ·{' '}
            {week.opening.length} opening carryover item{week.opening.length === 1 ? '' : 's'}
          </span>
        </summary>
        <div className="bot-fold-body">
          <Capacity week={week} department="HPP" onNavigate={onNavigate} />
          <Handovers week={week} department="HPP" />

          <Panel title="HPP schedule records (shared week)">
            <p>
              Use &ldquo;Sync HPP to week&rdquo; above to push the HPP Workboard schedule here, or add
              manual HPP records below. Completion is not technical release.
            </p>
            <RecordForm
              fields={hppRunFields}
              editingRecord={editingRun as unknown as Record<string, unknown> | null}
              onSubmit={(o) => {
                onStoreRecord('runs', o, editingRun?.id);
                setEditingRun(null);
              }}
              onCancel={() => setEditingRun(null)}
            />
            <DataTable
              headers={[
                ...displayRunFields.map((f) => f.label),
                'Start',
                'Finish',
                'Workload h',
                'Actions',
              ]}
              rows={hppRunRows}
            />
          </Panel>

          <Panel title="Opening availability / carryover">
            <RecordForm
              fields={OPENING_FIELDS}
              editingRecord={editingOpening as unknown as Record<string, unknown> | null}
              onSubmit={(o) => {
                onStoreRecord('opening', o, editingOpening?.id);
                setEditingOpening(null);
              }}
              onCancel={() => setEditingOpening(null)}
            />
            <RecordTable
              fields={OPENING_FIELDS}
              records={week.opening}
              onEdit={(r) => setEditingOpening(r)}
              onDelete={(r) => onDeleteRecord('opening', r.id)}
            />
          </Panel>
        </div>
      </details>

      {/* Modals */}
      <PastePlanDialog
        open={pasteOpen}
        initialText={hppState.paste}
        onBuild={handleBuildPaste}
        onLoadExample={handleLoadExample}
        onClose={() => setPasteOpen(false)}
      />

      <ScadaSettingsDialog
        open={settingsOpen}
        settings={hppState.settings}
        blocks={hppState.blocks}
        onApply={(nextSettings) => {
          updateHppState((prev) => ({ ...prev, settings: nextSettings }));
        }}
        onClose={() => setSettingsOpen(false)}
      />

      {report ? (
        <WhatIfHoursDialog
          open={whatIfOpen}
          day={activeDay}
          currentShift={
            hppShiftFor(activeDay, report.cfg) || {
              start: report.cfg.shiftStart,
              end: report.cfg.shiftEnd,
              startupMin: report.cfg.startupMin,
              endCleanMin: report.cfg.endCleanMin,
            }
          }
          previewWindow={previewWindow}
          onReset={() => setPreviewWindow(null)}
          onApplyWhatIf={(next) => setPreviewWindow(next)}
          onCommitHours={(next) => {
            const nextShifts = new Map<number, HppShiftWindow | null>(hppState.shifts);
            for (const d of next.dates) nextShifts.set(d, next.shift);
            setPreviewWindow(null);
            updateHppState((prev) => ({ ...prev, shifts: [...nextShifts.entries()] }));
          }}
          onClose={() => setWhatIfOpen(false)}
        />
      ) : null}

      {report && dailyDetails ? (
        <CarryoverDialog
          open={carryoverOpen}
          day={activeDay}
          incoming={dailyDetails.carry.incoming}
          outgoing={dailyDetails.carry.outgoing}
          completed={dailyDetails.completed}
          isPreview={dailyDetails.isPreview}
          orderMode={report.cfg.order}
          onClose={() => setCarryoverOpen(false)}
        />
      ) : null}

      <ResolveClaimsDialog
        open={claimsOpen}
        unresolvedRuns={unresolvedRuns}
        onApply={(updates) => {
          const nextMap = new Map<number, HppRunOverride>(hppState.overrides);
          for (const [row, kind] of updates) {
            if (kind === 'unknown') continue;
            nextMap.set(row, { ...nextMap.get(row), kind });
          }
          updateHppState((prev) => ({ ...prev, overrides: [...nextMap.entries()] }));
        }}
        onClose={() => setClaimsOpen(false)}
      />

      <MissingBpmDialog
        open={missingBpmOpen}
        missingRows={report ? report.omitted.filter((r) => r.missingBpm) : []}
        onApply={(updates) => {
          const nextMap = new Map<number, HppRunOverride>(hppState.overrides);
          for (const [row, bpm] of updates) {
            nextMap.set(row, { ...nextMap.get(row), bpm });
          }
          updateHppState((prev) => ({ ...prev, overrides: [...nextMap.entries()] }));
        }}
        onClose={() => setMissingBpmOpen(false)}
      />

      <PrioritySkusDialog
        open={priorityOpen}
        allSkus={allSkus}
        selectedSkus={hppState.prioritySkus}
        onApply={(prioritySkus) => {
          updateHppState((prev) => ({ ...prev, prioritySkus }));
        }}
        onClose={() => setPriorityOpen(false)}
      />

      <PlanChecksDialog
        open={checksOpen}
        notes={report ? report.notes.filter((n) => !n.includes('overlapping runs')) : []}
        onClose={() => setChecksOpen(false)}
      />
    </div>
  );
}
