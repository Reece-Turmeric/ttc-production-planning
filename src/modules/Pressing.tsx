import {DayCapacitySummary} from '../components/DayCapacitySummary';
import {dayCapacity} from '../domain/dayCapacity';
import React, { useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { type ConfirmDialogState, type DialogChoice } from '../components/ModalDialog';
import { DataTable, FoldSection, MetricsGrid, Panel, type TableCell } from '../components/Shared';
import { botMinutes, botStamp } from '../domain/bottling';
import { bottlingDays, formatLongDate, formatShortDate } from '../domain/calendar';
import { configForWeek } from '../domain/configuration';
import { record } from '../domain/planner';
import {
  prepBalance,
  prepBottlingReview,
  prepCarryQueue,
  prepClosed,
  prepDate,
  prepDisplayTime,
  prepGroup,
  prepHours,
  prepLineName,
  prepLineShift,
  prepMoveOverflow,
  prepMoveRun,
  prepRecalculate,
  prepRequirementSummaryData,
  prepReturnOverflow,
  prepSettings,
} from '../domain/pressing';
import type {
  PageId,
  PlanningDatabase,
  PlanningWeek,
  PressingBalanceItem,
  ScheduleRun,
} from '../domain/types';
import { clone, fmt, formatJulianBatch } from '../domain/utils';
import type { DragPayload } from './BottlingTimeline';
import { Capacity } from './Foundations';
import {
  PressCarryoverDialog,
  PressCloseDayDialog,
  PressResolveTimingDialog,
  PressRunEditorDialog,
  PressShiftEditDialog,
  type PressRunEditorInitialState,
} from './PressingDialogs';
import { PressingTimeline } from './PressingTimeline';

export interface PressingHandle {
  openNewRunForDay: (day?: string) => void;
  recalculatePlan: () => void;
}

function PressTimeCell({
  db,
  week,
  run,
  stamp,
}: {
  db: PlanningDatabase;
  week: PlanningWeek;
  run: ScheduleRun;
  stamp: string | null | undefined;
}) {
  if (!stamp) return <>—</>;
  const day = prepDate(run);
  const shift = prepLineShift(db, week, day, prepLineName(run));
  const start = botMinutes(shift.start);
  const end = botMinutes(shift.end);
  const label = prepDisplayTime(day, stamp);
  const startStamp = botStamp(day, start);
  const endStamp = botStamp(day, end);
  const outside =
    start != null &&
    end != null &&
    end > start &&
    startStamp != null &&
    endStamp != null &&
    (stamp < startStamp || stamp > endStamp);

  if (outside) {
    return (
      <span
        className="bot-outside-hours"
        title={`Outside operating hours (${shift.start}-${shift.end})`}
      >
        {label} <span aria-label="Outside operating hours">!</span>
      </span>
    );
  }
  return <>{label}</>;
}

export const Pressing = React.forwardRef<
  PressingHandle,
  {
    db: PlanningDatabase;
    week: PlanningWeek;
    storageLabel: string;
    temporaryStorage: boolean;
    onSaveWeek: (nextWeek: PlanningWeek) => void;
    onOpenSettings: () => void;
    onNavigate: (page: PageId) => void;
    onConfirm: (dialog: ConfirmDialogState) => void;
    onViewModeChange?: (view: 'plan' | 'timeline') => void;
    onPlanDayChange?: (day: string) => void;
  }
>(function Pressing(
  {
    db,
    week,
    storageLabel,
    temporaryStorage,
    onSaveWeek,
    onOpenSettings,
    onNavigate,
    onConfirm,
    onViewModeChange,
    onPlanDayChange,
  },
  ref
) {
  const days = useMemo(() => bottlingDays(week), [week]);
  const [view, setView] = useState<'plan' | 'timeline'>('plan');
  const [planDay, setPlanDay] = useState<string>(days[0]);
  const [timelineDay, setTimelineDay] = useState<string>(days[0]);
  const [queueLine, setQueueLine] = useState<'Press' | 'Cutting Line'>('Press');
  const [requirementsOpen, setRequirementsOpen] = useState<boolean>(false);
  const [carryOpen, setCarryOpen] = useState<boolean>(false);
  const [capacityOpen, setCapacityOpen] = useState<boolean>(false);
  const [openHoursDays, setOpenHoursDays] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>({
    text: '',
    error: false,
  });

  const [editorOpen, setEditorOpen] = useState<boolean>(false);
  const [editorInitial, setEditorInitial] = useState<PressRunEditorInitialState | null>(null);
  const [shiftTarget, setShiftTarget] = useState<{ day: string; line: string } | null>(null);
  const [resolveRunId, setResolveRunId] = useState<string | null>(null);
  const [closeDayTarget, setCloseDayTarget] = useState<string | null>(null);
  const [carryRunId, setCarryRunId] = useState<string | null>(null);

  const [activeDrag, setActiveDrag] = useState<DragPayload | null>(null);
  const [queueDropActive, setQueueDropActive] = useState<boolean>(false);
  const [dayDropActive, setDayDropActive] = useState<string | null>(null);

  useEffect(() => {
    if (!days.includes(planDay) && planDay !== 'all') {
      setPlanDay(days[0]);
    }
    if (!days.includes(timelineDay) && timelineDay !== 'all') {
      setTimelineDay(days[0]);
    }
  }, [week.id, days]);

  useEffect(() => {
    onViewModeChange?.(view);
  }, [view, onViewModeChange]);

  useEffect(() => {
    onPlanDayChange?.(days.includes(planDay) ? planDay : days[0]);
  }, [planDay, days, onPlanDayChange]);

  useEffect(() => {
    if (activeDrag) {
      document.body.classList.add('bot-dragging');
    } else {
      document.body.classList.remove('bot-dragging');
    }
    return () => {
      document.body.classList.remove('bot-dragging');
    };
  }, [activeDrag]);

  const showFeedback = (text: string, error = false) => setFeedback({ text, error });

  const runs = useMemo(() => week.runs.filter((r) => r.department === 'Prep'), [week.runs]);
  const balance = useMemo(() => prepBalance(db, week), [db, week]);
  const c = useMemo(() => configForWeek(db, week), [db, week]);
  const settings = useMemo(() => prepSettings(db, week), [db, week]);

  const lines = useMemo(
    () => [
      ...new Set([
        'Cutting Line',
        'Press',
        ...Object.keys(settings.lines),
        ...c.resources.filter((x) => x.department === 'Prep' && x.active).map((x) => x.id),
      ]),
    ],
    [settings.lines, c.resources]
  );

  const editorLines = useMemo(
    () => [...new Set([...lines, editorInitial?.resourceId].filter(Boolean) as string[])],
    [lines, editorInitial?.resourceId]
  );

  const editorSkus = useMemo(
    () => [
      ...new Set(
        [
          ...balance.map((x) => x.skuCode),
          ...c.products.filter((p) => p.active).map((p) => p.skuCode),
          editorInitial?.skuCode,
        ].filter(Boolean) as string[]
      ),
    ],
    [balance, c.products, editorInitial?.skuCode]
  );

  const openNewRun = (options?: {
    skuCode?: string;
    day?: string;
    line?: string;
    message?: string;
  }) => {
    const defaultDay =
      options?.day && days.includes(options.day)
        ? options.day
        : days.includes(planDay)
          ? planDay
          : days[0];
    const targetLine = options?.line || queueLine || 'Press';
    const balItem = options?.skuCode
      ? balance.find((x) => x.skuCode === options.skuCode)
      : undefined;
    const rem =
      targetLine === 'Cutting Line' ? balItem?.cutRemaining : balItem?.pressRemaining;

    setEditorInitial({
      editingRun: null,
      skuCode: options?.skuCode || '',
      resourceId: targetLine,
      runDate: defaultDay,
      unitsPlanned: rem != null && rem > 0 ? String(rem) : '',
      batchRef: formatJulianBatch(options?.skuCode, defaultDay) || '',
      asm: '',
      changeOverride: '',
      notes: '',
      initialMessage: options?.message,
    });
    setView('plan');
    setEditorOpen(true);
  };

  const openEditRun = (id: string) => {
    const r = week.runs.find((x) => x.id === id && x.department === 'Prep');
    if (!r) {
      showFeedback('Run no longer exists', true);
      return;
    }
    if (r.actualRecord) {
      showFeedback('Closed run — original plan retained', true);
      return;
    }
    const day = prepDate(r);
    if (planDay !== 'all' && days.includes(day)) setPlanDay(day);
    setView('plan');
    setEditorInitial({
      editingRun: r,
      skuCode: r.skuCode || '',
      resourceId: prepLineName(r),
      runDate: days.includes(day) ? day : days[0],
      unitsPlanned: r.unitsPlanned != null ? String(r.unitsPlanned) : '',
      batchRef: r.batchRef || formatJulianBatch(r.skuCode, day) || '',
      asm: r.asm || '',
      changeOverride: r.changeOverride != null ? String(r.changeOverride) : '',
      notes: r.notes || '',
    });
    setEditorOpen(true);
    showFeedback('Editing pressing / cutting run. Downstream Bottling batches update on save.');
  };

  useImperativeHandle(ref, () => ({
    openNewRunForDay: (day?: string) => {
      const targetDay = day && days.includes(day) ? day : days.includes(planDay) ? planDay : days[0];
      openNewRun({
        day: targetDay,
        line: queueLine,
        message: `Planning for ${targetDay}. Choose a product, machine and bottle equivalent, then Save run.`,
      });
    },
    recalculatePlan: () => {
      const next = clone(week);
      prepRecalculate(db, next);
      onSaveWeek(next);
      showFeedback('Pressing, cutting line, and downstream bottling plans recalculated.');
    },
  }));

  const commitRun = (
    payload: {
      skuCode: string;
      resourceId: string;
      runDate: string;
      unitsPlanned: number;
      batchRef: string | null;
      asm: string | null;
      changeOverride: number | null;
      notes: string | null;
    },
    oldRun: ScheduleRun | null,
    combined = false
  ) => {
    const next = clone(week);
    if (
      oldRun?.carryFrom &&
      (payload.skuCode !== oldRun.skuCode ||
        payload.unitsPlanned !== oldRun.unitsPlanned ||
        payload.runDate <= prepDate(next.runs.find((x) => x.id === oldRun.carryFrom)!))
    ) {
      throw Error('Carryover quantity and SKU are locked; delete and reschedule instead');
    }
    if (next.status !== 'Draft') {
      throw Error('Only draft weeks can edit automatic runs');
    }
    if (!next.pressingSettings) {
      next.pressingSettings = clone(prepSettings(db, next));
    }
    const same =
      oldRun &&
      prepDate(oldRun) === payload.runDate &&
      prepLineName(oldRun) === payload.resourceId;
    const group = prepGroup(next, payload.runDate, payload.resourceId).filter(
      (x) => x.id !== oldRun?.id
    );
    const runData = {
      ...oldRun,
      ...payload,
      department: 'Prep' as const,
      autoSchedule: true,
      sequence:
        same && oldRun?.sequence != null
          ? oldRun.sequence
          : Math.max(-1, ...group.map((x) => x.sequence ?? 0)) + 1,
      startAt: null,
      finishAt: null,
      linkedTo: oldRun?.linkedTo || 'Weekly schedule',
    };
    const savedRun = record(next, runData, oldRun);
    if (oldRun) {
      next.runs = next.runs.map((x) => (x.id === oldRun.id ? savedRun : x));
    } else {
      next.runs.push(savedRun);
    }
    next.events.push({
      recordId: savedRun.id,
      oldValue: oldRun,
      newValue: savedRun,
      timestamp: savedRun.modifiedAt,
    });
    prepRecalculate(db, next);
    if (planDay !== 'all') setPlanDay(payload.runDate);
    onSaveWeek(next);
    setEditorOpen(false);
    setEditorInitial(null);
    const saveHint =
      storageLabel === 'Saved locally'
        ? 'Saved locally.'
        : temporaryStorage
          ? 'Temporary session only — export a backup before closing.'
          : 'Check storage status before leaving.';
    showFeedback(
      `${combined ? 'Runs combined' : oldRun ? 'Run updated' : 'Run added'}: ${
        payload.skuCode
      } · ${fmt(payload.unitsPlanned)} btl · ${payload.resourceId} · ${
        payload.runDate
      }. ${saveHint}`
    );
  };

  const handleDeleteRun = (id: string) => {
    const r = week.runs.find((x) => x.id === id && x.department === 'Prep');
    if (!r) {
      showFeedback('Run no longer exists', true);
      return;
    }
    if (r.actualRecord || prepClosed(week, prepDate(r))) {
      showFeedback('Closed run — original plan retained', true);
      return;
    }
    if (week.status !== 'Draft') {
      showFeedback('Only draft weeks can delete runs', true);
      return;
    }
    onConfirm({
      title: `Delete ${prepLineName(r)} run?`,
      message: `${r.skuCode} · ${fmt(r.unitsPlanned)} btl · ${prepLineName(r)} · ${prepDate(
        r
      )}. The original Supply Chain requirement will remain.`,
      choices: [
        { label: 'Cancel' },
        {
          label: 'Delete run',
          primary: true,
          onClick: () => {
            const next = clone(week);
            next.runs = next.runs.filter((x) => x.id !== id);
            next.events.push({
              recordId: id,
              oldValue: r,
              newValue: null,
              timestamp: new Date().toISOString(),
              reason: 'Delete pressing / cutting run',
            });
            prepRecalculate(db, next);
            onSaveWeek(next);
            showFeedback('Run removed. Outstanding requirements and Bottling links recalculated.');
          },
        },
      ],
    });
  };

  const handleReorder = (id: string, delta: -1 | 1) => {
    try {
      if (week.status !== 'Draft') throw Error('Only draft weeks can reorder');
      const r = week.runs.find((x) => x.id === id && x.department === 'Prep');
      if (!r) return;
      if (r.actualRecord) throw Error('Closed run');
      const line = prepLineName(r);
      const rs = prepGroup(week, prepDate(r), line);
      const i = rs.indexOf(r);
      const j = i + delta;
      if (j < 0 || j >= rs.length) return;
      if (rs.some((x) => !x.autoSchedule)) {
        throw Error('Convert legacy manual runs by editing them before reordering.');
      }
      const next = clone(week);
      const nextRs = prepGroup(next, prepDate(r), line);
      [nextRs[i], nextRs[j]] = [nextRs[j], nextRs[i]];
      nextRs.forEach((x, idx) => {
        const old = clone(x);
        const updated = record(next, { ...x, sequence: idx }, old);
        next.runs = next.runs.map((y) => (y.id === x.id ? updated : y));
        next.events.push({
          recordId: x.id,
          oldValue: old,
          newValue: updated,
          timestamp: updated.modifiedAt,
        });
      });
      prepRecalculate(db, next);
      onSaveWeek(next);
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleStartDrag = (payload: DragPayload, e: React.DragEvent) => {
    e.dataTransfer.setData('text/plain', payload.id);
    e.dataTransfer.effectAllowed = payload.kind === 'sku' ? 'copy' : 'move';
    setActiveDrag(payload);
  };

  const handleEndDrag = () => {
    setActiveDrag(null);
    setQueueDropActive(false);
    setDayDropActive(null);
  };

  const handleDropOnTrack = (
    drag: DragPayload,
    day: string,
    line: string,
    beforeId: string | null
  ) => {
    handleEndDrag();
    try {
      if (drag.weekId !== week.id || week.status !== 'Draft' || prepClosed(week, day)) {
        throw Error('Choose an open draft day first.');
      }
      if (drag.kind === 'overflow') {
        const next = clone(week);
        const n = prepMoveOverflow(db, next, drag.id, day, line, beforeId);
        if (planDay !== 'all') setPlanDay(day);
        onSaveWeek(next);
        showFeedback(
          `${fmt(n)} overflow bottles moved to ${line} on ${day}. Review timing and Bottling readiness.`
        );
        return;
      }
      if (drag.kind === 'sku') {
        const item = balance.find((x) => x.skuCode === drag.id);
        const q = line === 'Cutting Line' ? item?.cutRemaining : item?.pressRemaining;
        if (!(q != null && q > 0)) {
          throw Error(`No outstanding ${line} requirement for this SKU.`);
        }
        openNewRun({
          skuCode: drag.id,
          day,
          line,
          message: `Confirm ${line} volume and Save run.`,
        });
        return;
      }
      const next = clone(week);
      prepMoveRun(db, next, drag.id, day, line, beforeId);
      onSaveWeek(next);
      showFeedback('Run moved. Machine sequence and downstream Bottling batches recalculated.');
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleDropOverflowToQueue = (drag: DragPayload) => {
    handleEndDrag();
    try {
      if (drag.kind !== 'overflow' || drag.weekId !== week.id) return;
      const next = clone(week);
      const n = prepReturnOverflow(db, next, drag.id);
      onSaveWeek(next);
      showFeedback(`${fmt(n)} bottle equivalents returned to outstanding pressing demand.`);
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleDropOverflowToDay = (drag: DragPayload, targetDay: string) => {
    handleEndDrag();
    try {
      if (drag.kind !== 'overflow' || drag.weekId !== week.id) return;
      const original = week.runs.find((r) => r.id === drag.id);
      const destLine = original ? prepLineName(original) : 'Press';
      const next = clone(week);
      const n = prepMoveOverflow(db, next, drag.id, targetDay, destLine, null);
      if (planDay !== 'all') setPlanDay(targetDay);
      onSaveWeek(next);
      showFeedback(
        `${fmt(n)} overflow bottles moved to ${destLine} on ${targetDay}.`
      );
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : String(err), true);
    }
  };

  const buildRunRows = (rs: ScheduleRun[]): TableCell[][] =>
    rs.map((x) => {
      const line = prepLineName(x);
      const hours = prepHours(x);
      const conflicts = runs.some(
        (y) =>
          y.id !== x.id &&
          prepLineName(y) === line &&
          x.startAt &&
          x.finishAt &&
          y.startAt &&
          y.finishAt &&
          x.startAt < y.finishAt &&
          y.startAt < x.finishAt
      );
      const warningFlag =
        conflicts ||
        /Beyond shift|Cutting not finished at start|Target L\/h missing/i.test(
          x.planningWarning || ''
        );

      return [
        line,
        fmt(x.productionOperators),
        fmt(x.leadOperators),
        <PressTimeCell key="start" db={db} week={week} run={x} stamp={x.startAt} />,
        <PressTimeCell key="finish" db={db} week={week} run={x} stamp={x.finishAt} />,
        <>
          {x.skuCode}
          {x.carryFrom ? (
            <>
              {' '}
              <small className="warn">Carryover</small>
            </>
          ) : null}
        </>,
        x.claim || 'Unknown',
        x.batchRef || '—',
        x.bbd || '—',
        <>
          {fmt(x.unitsPlanned)}
          {x.actualRecord ? (
            <small style={{ display: 'block' }}>
              Actual {fmt(x.actualRecord.actualQuantity)}
            </small>
          ) : null}
        </>,
        fmt(x.juiceLitres),
        fmt(x.ibcs),
        x.asm || '—',
        fmt(x.rateLph),
        fmt(x.changeover),
        fmt(hours),
        x.actualRecord
          ? `Actual: ${fmt(x.actualRecord.actualQuantity)} btl`
          : {
              content: conflicts ? 'Overlap' : x.planningWarning || 'Manual timing',
              className: warningFlag ? 'bot-outside-hours' : '',
            },
        x.actualRecord ? (
          'Closed'
        ) : (
          <>
            <button type="button" onClick={() => openEditRun(x.id)}>
              Edit
            </button>{' '}
            <button type="button" onClick={() => handleDeleteRun(x.id)}>
              Delete
            </button>{' '}
            <button type="button" onClick={() => handleReorder(x.id, -1)}>
              ↑
            </button>{' '}
            <button type="button" onClick={() => handleReorder(x.id, 1)}>
              ↓
            </button>
          </>
        ),
      ];
    });

  const renderBottlingNeedCell = (sku: string) => {
    const check = prepBottlingReview(week, sku);
    if (check.state === 'none') return '—';
    const cls =
      check.state === 'late' || check.state === 'short'
        ? 'bot-dispatch-short'
        : check.state === 'unknown'
          ? 'warn'
          : 'good';
    const when = check.earliestBottlingStart
      ? `${formatShortDate(check.earliestBottlingStart.slice(0, 10))} ${check.earliestBottlingStart.slice(11, 16)}`
      : 'Timing unresolved';
    const note =
      check.state === 'short'
        ? `${fmt(check.bottlingQty - check.pressQty)} btl short vs Bottling`
        : check.state === 'late'
          ? `Press finishes ${check.earliestPressFinish?.slice(11, 16) || '—'} (after Bottling start)`
          : check.state === 'unknown'
            ? 'Pressing timing unresolved'
            : 'Press ready before Bottling';
    return (
      <div className={`bot-dispatch ${cls}`}>
        {when} · {fmt(check.bottlingQty)} btl
        <small>{note}</small>
      </div>
    );
  };

  if (view === 'timeline') {
    const visibleTimelineDays = timelineDay === 'all' ? days : [timelineDay];
    return (
      <>
        <div className="bot-day-head">
          <button type="button" onClick={() => setView('plan')}>
            Weekly plan
          </button>{' '}
          <button type="button" onClick={onOpenSettings}>
            Pressing settings
          </button>
        </div>
        <div
          id="botFeedback"
          className={`bot-feedback ${feedback.error ? 'warn' : 'good'}`}
          role="status"
          aria-live="polite"
        >
          {feedback.text}
        </div>
        <p>
          Timeline of Cutting Line and Press across the week. Click an open run to edit it, or drag
          bars to reorder.
        </p>
        <div className="bot-timeline-nav">
          {days.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={timelineDay === d}
              onClick={() => setTimelineDay(d)}
            >
              {formatShortDate(d)}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={timelineDay === 'all'}
            onClick={() => setTimelineDay('all')}
          >
            Full week
          </button>
        </div>
        <div className="bot-timeline-legend">
          <span>Press</span>
          <span>Changeover / planned gap</span>
          <span>Break</span>
          <span>Outside shift</span>
          <span style={{ background: '#e9a324', color: '#432900' }}>Carryover</span>
          <span style={{ background: '#dce8db', color: '#1e4b28' }}>Cutting Line</span>
        </div>
        {visibleTimelineDays.map((day) => (
          <PressingTimeline
            key={day}
            db={db}
            week={week}
            day={day}
            lines={lines}
            activeDrag={activeDrag}
            onStartDrag={handleStartDrag}
            onEndDrag={handleEndDrag}
            onDropOnTrack={handleDropOnTrack}
            onEditRun={openEditRun}
            onDeleteRun={handleDeleteRun}
            onResolveTiming={(id) => setResolveRunId(id)}
          />
        ))}
      </>
    );
  }

  const reqSummary = prepRequirementSummaryData(week, balance);
  const carryItems = prepCarryQueue(week);
  const visiblePlanDays = days.includes(planDay) ? [planDay] : days;
  const outOfWeekRuns = runs.filter((x) => !days.includes(prepDate(x)));

  const pressRuns = runs.filter((r) => prepLineName(r) !== 'Cutting Line');
  const cutRuns = runs.filter((r) => prepLineName(r) === 'Cutting Line');

  const totalReqLitres = balance.reduce((s, x) => s + (x.requiredLitres ?? 0), 0);
  const totalPressLitres = pressRuns.reduce((s, r) => s + (r.juiceLitres ?? 0), 0);
  const totalPressIbcs =
    settings.ibcLitres && settings.ibcLitres > 0 ? totalPressLitres / settings.ibcLitres : null;
  const pressShortLitres = balance.reduce((s, x) => {
    const rem = Math.max(0, x.pressRemaining ?? 0);
    return s + (x.fillMl ? (rem * x.fillMl) / 1000 : 0);
  }, 0);

  const kpiCards = [
    {
      label: 'Required juice',
      value: week.manufacturing.length ? `${fmt(totalReqLitres)} L` : '—',
      sub: `${balance.filter((x) => (x.requirement?.quantityBottles ?? 0) > 0).length} active SKUs`,
    },
    {
      label: 'Press planned',
      value: fmt(
        balance.some((x) => x.pressPlanned == null)
          ? null
          : balance.reduce((s, x) => s + (x.pressPlanned ?? 0), 0)
      ),
      sub: `${fmt(totalPressLitres)} L · ${fmt(totalPressIbcs)} IBCs`,
    },
    {
      label: 'SKUs remaining',
      value: `${balance.filter((x) => (x.pressRemaining ?? 0) > 0).length} / ${balance.filter((x) => (x.cutRemaining ?? 0) > 0).length}`,
      sub: `${fmt(pressShortLitres)} L press outstanding`,
    },
    {
      label: 'Planned runs',
      value: String(runs.length),
      sub: `${cutRuns.length} Cutting · ${pressRuns.length} Press`,
    },
  ];

  const reqRows: TableCell[][] = balance.map((x: PressingBalanceItem) => [
    x.skuCode,
    x.requirement?.confirmationStatus || 'Unknown',
    fmt(x.requirement?.quantityBottles),
    fmt(x.requiredLitres),
    fmt(x.cutPlanned),
    fmt(x.pressPlanned),
    fmt(x.pressRemaining),
    renderBottlingNeedCell(x.skuCode),
    <>
      <button
        key={`cut-${x.skuCode}`}
        type="button"
        onClick={() =>
          openNewRun({
            skuCode: x.skuCode,
            line: 'Cutting Line',
            message: 'Product selected for Cutting Line. Choose a day and Save run.',
          })
        }
      >
        Plan Cut
      </button>{' '}
      <button
        key={`press-${x.skuCode}`}
        type="button"
        onClick={() =>
          openNewRun({
            skuCode: x.skuCode,
            line: 'Press',
            message: 'Product selected for Press. Choose a day and Save run.',
          })
        }
      >
        Plan Press
      </button>
    </>,
  ]);

  const queueItems = balance.filter((x) =>
    queueLine === 'Cutting Line' ? (x.cutRemaining ?? 0) > 0 : (x.pressRemaining ?? 0) > 0
  );

  const runTableHeaders = [
    'Machine',
    'Prod OP',
    'Lead OP',
    'Start',
    'Finish',
    'Product code',
    'Claim',
    'Batch',
    'BBD',
    'Bottles eq.',
    'Juice L',
    'IBCs',
    'ASM',
    'Target L/h',
    'Changeover min',
    'Hours',
    'Review',
    'Actions',
  ];

  return (
    <div className="bot-compact">
      <div className="bot-compact-tools">
        <span className="warn">
          {settings.validated ? 'Validated rates' : 'Provisional pressing settings'}
        </span>
        <details className="bot-more">
          <summary>More</summary>
          <button type="button" onClick={() => setView('timeline')}>
            Timeline-only view
          </button>{' '}
          <button type="button" onClick={onOpenSettings}>
            Pressing settings
          </button>
        </details>
      </div>

      <MetricsGrid cards={kpiCards} />

      <FoldSection
        id="prepRequirementsFold"
        title="Production requirements"
        open={requirementsOpen}
        onToggle={setRequirementsOpen}
        summary={
          <>
            {fmt(reqSummary.pressPlanned)} / {fmt(reqSummary.required)} press ·{' '}
            {fmt(reqSummary.cutPlanned)} cut · {fmt(reqSummary.short)} short{' '}
            {reqSummary.late || reqSummary.shortBot ? (
              <span className="bot-dispatch-short">
                {reqSummary.late + reqSummary.shortBot} bottling risks
              </span>
            ) : null}
          </>
        }
      >
        <p className="hint">
          Compares Supply Chain weekly bottle demand against Cutting Line and Press runs. Julian
          pressing batches (e.g. BEE6334) flow downstream to Bottling.
        </p>
        <DataTable
          headers={[
            'SKU',
            'Status',
            'Required btl',
            'Est. juice L',
            'Cutting planned',
            'Press planned',
            'Press remaining',
            'Bottling need',
            'Actions',
          ]}
          rows={reqRows}
        />
      </FoldSection>

      {carryItems.length > 0 ? (
        <FoldSection
          id="prepCarryFold"
          title="Carryover queue"
          open={carryOpen}
          onToggle={setCarryOpen}
          summary={`${fmt(carryItems.reduce((s, x) => s + x.quantity, 0))} bottle eq.`}
        >
          <p>
            Unfinished Cutting Line or Press quantities from closed days. Review raw material status
            and reschedule onto an open day.
          </p>
          <DataTable
            headers={['Original day', 'Machine', 'SKU', 'Batch', 'Outstanding', 'Action']}
            rows={carryItems.map(({ run: r, quantity }) => [
              prepDate(r),
              prepLineName(r),
              r.skuCode || '—',
              r.batchRef || '—',
              fmt(quantity),
              <button key={r.id} type="button" onClick={() => setCarryRunId(r.id)}>
                Reschedule
              </button>,
            ])}
          />
        </FoldSection>
      ) : null}

      <section
        className={`bot-queue ${queueDropActive ? 'bot-drop-active' : ''}`}
        data-bot-return
        onDragOver={(e) => {
          if (activeDrag?.kind !== 'overflow') return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (!queueDropActive) setQueueDropActive(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setQueueDropActive(false);
          }
        }}
        onDrop={(e) => {
          if (activeDrag?.kind !== 'overflow') return;
          e.preventDefault();
          handleDropOverflowToQueue(activeDrag);
        }}
      >
        <div className="prep-queue-head">
          <div>
            <h2>Planned pressing queue</h2>
            <p className="hint">
              Drag onto Cutting Line or Press track, or click a SKU to plan. Drag existing runs to
              reorder; drag red overflow onto another day or back here.
            </p>
          </div>
          <div className="status-buttons" role="group" aria-label="Queue lane filter">
            <button
              type="button"
              aria-pressed={queueLine === 'Press'}
              data-status-value={queueLine === 'Press' ? 'Confirmed' : undefined}
              onClick={() => setQueueLine('Press')}
            >
              Need Press ({balance.filter((x) => (x.pressRemaining ?? 0) > 0).length})
            </button>
            <button
              type="button"
              aria-pressed={queueLine === 'Cutting Line'}
              data-status-value={queueLine === 'Cutting Line' ? 'Confirmed' : undefined}
              onClick={() => setQueueLine('Cutting Line')}
            >
              Need Cutting ({balance.filter((x) => (x.cutRemaining ?? 0) > 0).length})
            </button>
          </div>
        </div>
        <div className="bot-queue-items">
          {queueItems.length > 0 ? (
            queueItems.map((x) => {
              const rem =
                queueLine === 'Cutting Line' ? x.cutRemaining : x.pressRemaining;
              const litres =
                rem != null && x.fillMl ? (rem * x.fillMl) / 1000 : null;
              return (
                <button
                  key={x.skuCode}
                  type="button"
                  className="bot-queue-item"
                  draggable
                  onDragStart={(e) =>
                    handleStartDrag({ kind: 'sku', id: x.skuCode, weekId: week.id }, e)
                  }
                  onDragEnd={handleEndDrag}
                  onClick={() =>
                    openNewRun({
                      skuCode: x.skuCode,
                      line: queueLine,
                      message: `Product selected for ${queueLine}. Choose day and Save run.`,
                    })
                  }
                >
                  <strong>{x.skuCode}</strong>
                  <small>
                    {fmt(rem)} btl{litres != null ? ` · ${fmt(litres)} L` : ''}
                  </small>
                </button>
              );
            })
          ) : (
            <span className="good">No outstanding {queueLine} requirements.</span>
          )}
        </div>
      </section>

      <div
        id="botFeedback"
        className={`bot-feedback ${feedback.error ? 'warn' : 'good'}`}
        role="status"
        aria-live="polite"
      >
        {feedback.text}
      </div>

      <div className="bot-timeline-nav capacity-day-nav" aria-label="Planning day filter">
        <button
          type="button"
          aria-pressed={!days.includes(planDay)}
          onClick={() => setPlanDay('all')}
        >
          Full week
        </button>
        {days.map((d) => (
          <button
            key={d}
            type="button"
            data-bot-overflow-day={d}
            className={'capacity-day-button'+(dayDropActive === d ? ' bot-drop-active' : '')}
            title="Drop red overflow here to move it to this day on the same machine"
            aria-pressed={planDay === d}
            onClick={() => setPlanDay(d)}
            onDragOver={(e) => {
              if (activeDrag?.kind !== 'overflow') return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dayDropActive !== d) setDayDropActive(d);
            }}
            onDragLeave={() => setDayDropActive((prev) => (prev === d ? null : prev))}
            onDrop={(e) => {
              if (activeDrag?.kind !== 'overflow') return;
              e.preventDefault();
              handleDropOverflowToDay(activeDrag, d);
            }}
          >
            <strong>{formatShortDate(d)}</strong>
            <DayCapacitySummary rows={dayCapacity(d,lines,runs.filter(r=>prepDate(r)===d),line=>prepLineShift(db,week,d,line),prepLineName)}/>
          </button>
        ))}
      </div>

      <div className="bot-timeline-legend">
        <span>Press</span>
        <span>Changeover / gap</span>
        <span>Break</span>
        <span>Outside shift</span>
        <span style={{ background: '#e9a324', color: '#432900' }}>Carryover</span>
        <span style={{ background: '#dce8db', color: '#1e4b28' }}>Cutting Line</span>
      </div>

      {visiblePlanDays.map((day) => {
        const dayRuns = runs
          .filter((x) => prepDate(x) === day)
          .sort(
            (a, b) =>
              prepLineName(a).localeCompare(prepLineName(b)) ||
              (a.sequence ?? 1e9) - (b.sequence ?? 1e9) ||
              (a.startAt || '').localeCompare(b.startAt || '')
          );
        const dayPressRuns = dayRuns.filter((x) => prepLineName(x) !== 'Cutting Line');
        const dayCutRuns = dayRuns.filter((x) => prepLineName(x) === 'Cutting Line');
        const dayClosed = prepClosed(week, day);
        const hoursKey = `${week.id}|${day}`;
        const hoursOpen = Boolean(openHoursDays[hoursKey]);

        const dayPressLitres = dayPressRuns.reduce((s, x) => s + (x.juiceLitres ?? 0), 0);
        const dayCutLitres = dayCutRuns.reduce((s, x) => s + (x.juiceLitres ?? 0), 0);

        return (
          <section key={day} className="bot-day">
            <div className="bot-day-head">
              <h2>{formatLongDate(day)}</h2>
              <span>
                {fmt(dayPressLitres)} L Press · {fmt(dayCutLitres)} L Cutting Line
                {dayClosed
                  ? ` · ${fmt(
                      dayPressRuns.reduce((s, x) => s + (x.actualRecord?.actualQuantity ?? 0), 0)
                    )} actual press btl`
                  : ''}
              </span>
              <button
                type="button"
                onClick={() =>
                  setOpenHoursDays((prev) => ({ ...prev, [hoursKey]: !prev[hoursKey] }))
                }
              >
                Line hours / staffing
              </button>
              {dayClosed ? (
                <strong>Closed</strong>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (!dayRuns.length) {
                      showFeedback('No runs to close', true);
                      return;
                    }
                    setCloseDayTarget(day);
                  }}
                >
                  Close day
                </button>
              )}
            </div>

            {hoursOpen ? (
              <div className="bot-shifts" aria-label="Daily machine shifts">
                {lines.map((line) => {
                  const l = prepLineShift(db, week, day, line);
                  const custom = Boolean(week.pressingShifts?.[day]?.[line]);
                  return (
                    <div key={line} className="bot-shift">
                      <strong>{line}</strong>
                      <span>
                        {l.start || '—'} - {l.end || '—'}
                      </span>
                      <small>
                        Lead OP: {l.lead ?? '—'} · {custom ? 'Day override' : 'Default'}
                      </small>
                      {week.status === 'Draft' && !dayClosed ? (
                        <button
                          type="button"
                          onClick={() => setShiftTarget({ day, line })}
                        >
                          Edit shift
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}

            <PressingTimeline
              db={db}
              week={week}
              day={day}
              lines={lines}
              embedded
              activeDrag={activeDrag}
              onStartDrag={handleStartDrag}
              onEndDrag={handleEndDrag}
              onDropOnTrack={handleDropOnTrack}
              onEditRun={openEditRun}
              onDeleteRun={handleDeleteRun}
              onResolveTiming={(id) => setResolveRunId(id)}
            />

            <details className="bot-run-details">
              <summary>Run details · {dayRuns.length} runs</summary>
              <DataTable headers={runTableHeaders} rows={buildRunRows(dayRuns)} />
            </details>
          </section>
        );
      })}

      {outOfWeekRuns.length > 0 ? (
        <Panel title="Unallocated / outside week">
          <DataTable headers={runTableHeaders} rows={buildRunRows(outOfWeekRuns)} />
        </Panel>
      ) : null}

      <FoldSection
        id="prepCapacityFold"
        title="Daily resource workload"
        open={capacityOpen}
        onToggle={setCapacityOpen}
        summary="Cutting Line & Press capacity check"
      >
        <Capacity week={week} department="Prep" onNavigate={onNavigate} />
      </FoldSection>

      <PressRunEditorDialog
        open={editorOpen}
        db={db}
        week={week}
        skus={editorSkus}
        lines={editorLines}
        initial={editorInitial}
        onClose={() => {
          setEditorOpen(false);
          setEditorInitial(null);
        }}
        onSaveRun={(payload) => commitRun(payload, editorInitial?.editingRun || null, false)}
        onDuplicateFound={(payload, target) => {
          const choices: DialogChoice[] = [
            { label: 'Cancel' },
            {
              label: 'Keep separate',
              onClick: () => commitRun(payload, null, false),
            },
          ];
          if (
            target &&
            Number.isSafeInteger((target.unitsPlanned || 0) + payload.unitsPlanned)
          ) {
            choices.push({
              label: 'Combine runs',
              primary: true,
              onClick: () =>
                commitRun(
                  {
                    ...payload,
                    unitsPlanned: (target.unitsPlanned || 0) + payload.unitsPlanned,
                    notes: [target.notes, payload.notes].filter(Boolean).join(' / ') || null,
                  },
                  target,
                  true
                ),
            });
          }
          onConfirm({
            title: 'Same SKU already planned',
            message: target
              ? `${payload.skuCode} on ${payload.resourceId}: combine ${fmt(
                  target.unitsPlanned
                )} + ${fmt(payload.unitsPlanned)} = ${fmt(
                  (target.unitsPlanned || 0) + payload.unitsPlanned
                )} bottle eq. at the existing run position, or keep separate.`
              : 'An existing run has different changeover override or manual timing. Keep separate to preserve its details.',
            choices,
          });
        }}
      />

      <PressShiftEditDialog
        target={shiftTarget}
        db={db}
        week={week}
        onClose={() => setShiftTarget(null)}
        onSaved={(nextWeek) => onSaveWeek(nextWeek)}
      />

      <PressResolveTimingDialog
        runId={resolveRunId}
        db={db}
        week={week}
        onClose={() => setResolveRunId(null)}
        onEditFullRun={(id) => openEditRun(id)}
        onSaved={(nextWeek, msg, isWarn) => {
          onSaveWeek(nextWeek);
          showFeedback(msg, isWarn);
        }}
      />

      <PressCloseDayDialog
        day={closeDayTarget}
        week={week}
        onClose={() => setCloseDayTarget(null)}
        onSaved={(nextWeek) => onSaveWeek(nextWeek)}
      />

      <PressCarryoverDialog
        runId={carryRunId}
        db={db}
        week={week}
        onClose={() => setCarryRunId(null)}
        onSaved={(nextWeek) => onSaveWeek(nextWeek)}
      />
    </div>
  );
});
