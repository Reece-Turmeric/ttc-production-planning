import {DayCapacitySummary} from '../components/DayCapacitySummary';
import {dayCapacity} from '../domain/dayCapacity';
import React, { useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { type ConfirmDialogState, type DialogChoice } from '../components/ModalDialog';
import { DataTable, FoldSection, MetricsGrid, Panel, type TableCell } from '../components/Shared';
import { BOTTLING_DEMO_DEMAND } from '../data/references';
import {
  botCarryQueue,
  botClosed,
  botDate,
  botDispatchReview,
  botDisplayTime,
  botGroup,
  botLineShift,
  botMinutes,
  botMoveOverflow,
  botMoveRun,
  botRecalculate,
  botRequirementSummaryData,
  botReturnOverflow,
  botSettings,
  bottlingBalance,
  bottlingHours,
  botStamp,
} from '../domain/bottling';
import { bottlingDays, formatLongDate, formatShortDate } from '../domain/calendar';
import { configForWeek } from '../domain/configuration';
import { record } from '../domain/planner';
import type {
  BottlingBalanceItem,
  PlanningDatabase,
  PlanningWeek,
  ScheduleRun,
} from '../domain/types';
import { clone, fmt } from '../domain/utils';
import {
  CarryoverDialog,
  CloseDayDialog,
  ResolveTimingDialog,
  RunEditorDialog,
  ShiftEditDialog,
  type RunEditorInitialState,
} from './BottlingDialogs';
import { BottlingTimeline, type DragPayload } from './BottlingTimeline';

export interface BottlingHandle {
  openNewRunForDay: (day?: string) => void;
  recalculatePlan: () => void;
}

function TimeCell({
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
  const day = botDate(run);
  const shift = botLineShift(db, week, day, run.resourceId || '');
  const start = botMinutes(shift.start);
  const end = botMinutes(shift.end);
  const label = botDisplayTime(day, stamp);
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

export const Bottling = React.forwardRef<
  BottlingHandle,
  {
    db: PlanningDatabase;
    week: PlanningWeek;
    storageLabel: string;
    temporaryStorage: boolean;
    onSaveWeek: (nextWeek: PlanningWeek) => void;
    onOpenSettings: () => void;
    onConfirm: (dialog: ConfirmDialogState) => void;
    onViewModeChange?: (view: 'plan' | 'timeline') => void;
    onPlanDayChange?: (day: string) => void;
  }
>(function Bottling(
  {
    db,
    week,
    storageLabel,
    temporaryStorage,
    onSaveWeek,
    onOpenSettings,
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
  const [requirementsOpen, setRequirementsOpen] = useState<boolean>(false);
  const [carryOpen, setCarryOpen] = useState<boolean>(false);
  const [openHoursDays, setOpenHoursDays] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>({
    text: '',
    error: false,
  });

  const [editorOpen, setEditorOpen] = useState<boolean>(false);
  const [editorInitial, setEditorInitial] = useState<RunEditorInitialState | null>(null);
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

  const runs = useMemo(
    () => week.runs.filter((r) => r.department === 'Bottling'),
    [week.runs]
  );
  const balance = useMemo(() => bottlingBalance(week), [week]);
  const c = useMemo(() => configForWeek(db, week), [db, week]);
  const settings = useMemo(() => botSettings(db, week), [db, week]);

  const lines = useMemo(
    () => [
      ...new Set([
        ...Object.keys(settings.lines),
        ...c.resources.filter((x) => x.department === 'Bottling' && x.active).map((x) => x.id),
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
      ...new Set([
        ...balance.map((x) => x.skuCode),
        ...c.products.filter((p) => p.active).map((p) => p.skuCode),
        editorInitial?.skuCode,
      ].filter(Boolean) as string[]),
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
    const rem = options?.skuCode
      ? balance.find((x) => x.skuCode === options.skuCode)?.remaining
      : null;

    setEditorInitial({
      editingRun: null,
      skuCode: options?.skuCode || '',
      resourceId: options?.line || '',
      runDate: defaultDay,
      quantityBottles: rem != null && rem > 0 ? String(rem) : '',
      changeOverride: '',
      notes: '',
      prepRunId: '',
      initialMessage: options?.message,
    });
    setView('plan');
    setEditorOpen(true);
  };

  const openEditRun = (id: string) => {
    const r = week.runs.find((x) => x.id === id && x.department === 'Bottling');
    if (!r) {
      showFeedback('Run no longer exists', true);
      return;
    }
    if (r.actualRecord) {
      showFeedback('Closed run — original plan retained', true);
      return;
    }
    const day = botDate(r);
    if (planDay !== 'all') setPlanDay(day);
    setView('plan');
    setEditorInitial({
      editingRun: r,
      skuCode: r.skuCode || '',
      resourceId: r.resourceId || '',
      runDate: days.includes(day) ? day : days[0],
      quantityBottles: r.quantityBottles != null ? String(r.quantityBottles) : '',
      changeOverride: r.changeOverride != null ? String(r.changeOverride) : '',
      notes: r.notes || '',
      prepRunId: r.prepRunId || '',
    });
    setEditorOpen(true);
    showFeedback(
      'Editing existing run. Production requirements remain unchanged until and after saving.'
    );
  };

  useImperativeHandle(ref, () => ({
    openNewRunForDay: (day?: string) => {
      const targetDay = day && days.includes(day) ? day : days.includes(planDay) ? planDay : days[0];
      openNewRun({
        day: targetDay,
        message: `Planning for ${targetDay}. Choose a product, line and volume, then click Save run.`,
      });
    },
    recalculatePlan: () => {
      const next = clone(week);
      botRecalculate(db, next);
      onSaveWeek(next);
    },
  }));

  const commitRun = (
    payload: {
      skuCode: string;
      resourceId: string;
      runDate: string;
      quantityBottles: number;
      changeOverride: number | null;
      notes: string | null;
      prepRunId: string | null;
    },
    oldRun: ScheduleRun | null,
    combined = false
  ) => {
    const next = clone(week);
    if (
      oldRun?.carryFrom &&
      (payload.skuCode !== oldRun.skuCode ||
        payload.quantityBottles !== oldRun.quantityBottles ||
        payload.prepRunId !== (oldRun.prepRunId || null) ||
        payload.runDate <=
          botDate(next.runs.find((x) => x.id === oldRun.carryFrom)!))
    ) {
      throw Error(
        'Carryover quantity, SKU and allocation are locked; delete and reschedule instead'
      );
    }
    if (next.status !== 'Draft') {
      throw Error('Only draft weeks can edit automatic runs');
    }
    if (!next.bottlingSettings) {
      next.bottlingSettings = clone(botSettings(db, next));
    }
    const same =
      oldRun && botDate(oldRun) === payload.runDate && oldRun.resourceId === payload.resourceId;
    const group = botGroup(next, payload.runDate, payload.resourceId).filter(
      (x) => x.id !== oldRun?.id
    );
    const runData = {
      ...oldRun,
      ...payload,
      department: 'Bottling' as const,
      autoSchedule: true,
      sequence:
        same && oldRun?.sequence != null
          ? oldRun.sequence
          : Math.max(-1, ...group.map((x) => x.sequence ?? 0)) + 1,
      startAt: null,
      finishAt: null,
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
    botRecalculate(db, next);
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
      } · ${fmt(payload.quantityBottles)} bottles · ${payload.resourceId} · ${
        payload.runDate
      }. ${saveHint}`
    );
  };

  const handleDeleteRun = (id: string) => {
    const r = week.runs.find((x) => x.id === id && x.department === 'Bottling');
    if (!r) {
      showFeedback('Run no longer exists', true);
      return;
    }
    if (r.actualRecord || botClosed(week, botDate(r))) {
      showFeedback('Closed run — original plan retained', true);
      return;
    }
    if (week.status !== 'Draft') {
      showFeedback('Only draft weeks can delete runs', true);
      return;
    }
    onConfirm({
      title: 'Delete bottling run?',
      message: `${r.skuCode} · ${fmt(r.quantityBottles)} bottles · ${r.resourceId} · ${botDate(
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
              reason: 'Delete bottling run',
            });
            botRecalculate(db, next);
            onSaveWeek(next);
            showFeedback('Run removed. Outstanding requirements and carryover recalculated.');
          },
        },
      ],
    });
  };

  const handleReorder = (id: string, delta: -1 | 1) => {
    try {
      if (week.status !== 'Draft') throw Error('Only draft weeks can reorder');
      const r = week.runs.find((x) => x.id === id);
      if (!r) return;
      if (r.actualRecord) throw Error('Closed run');
      const rs = botGroup(week, botDate(r), r.resourceId || '');
      const i = rs.indexOf(r);
      const j = i + delta;
      if (j < 0 || j >= rs.length) return;
      if (rs.some((x) => !x.autoSchedule)) {
        throw Error('Convert legacy manual runs by editing them before reordering.');
      }
      const next = clone(week);
      const nextRs = botGroup(next, botDate(r), r.resourceId || '');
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
      botRecalculate(db, next);
      onSaveWeek(next);
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleLoadSample = () => {
    try {
      if (week.status !== 'Draft') throw Error('Only draft weeks can load samples');
      if (week.manufacturing.length) {
        throw Error('Sample demand can only be loaded into an empty requirements week.');
      }
      const next = clone(week);
      for (const [skuCode, quantityBottles] of Object.entries(BOTTLING_DEMO_DEMAND)) {
        next.manufacturing.push(
          record(next, {
            skuCode,
            quantityBottles,
            confirmationStatus: 'Provisional',
            comments: 'SAMPLE — testing only',
            demoSample: true,
          })
        );
      }
      onSaveWeek(next);
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleClearSample = () => {
    if (week.status !== 'Draft') {
      showFeedback('Only draft weeks can remove samples', true);
      return;
    }
    onConfirm({
      title: 'Remove sample requirements?',
      message: 'Remove marked sample demand only? Existing runs remain.',
      choices: [
        { label: 'Cancel' },
        {
          label: 'Remove samples',
          primary: true,
          onClick: () => {
            const next = clone(week);
            next.manufacturing = next.manufacturing.filter((x) => !x.demoSample);
            next.dispatch = next.dispatch.filter((x) => !x.demoSample);
            onSaveWeek(next);
          },
        },
      ],
    });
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
      if (drag.weekId !== week.id || week.status !== 'Draft' || botClosed(week, day)) {
        throw Error('Choose an open draft day first.');
      }
      if (drag.kind === 'overflow') {
        const next = clone(week);
        const n = botMoveOverflow(db, next, drag.id, day, line, beforeId);
        if (planDay !== 'all') setPlanDay(day);
        onSaveWeek(next);
        showFeedback(
          `${fmt(n)} overflow bottles moved to ${line} on ${day}. Review timing and dispatch warnings.`
        );
        return;
      }
      if (drag.kind === 'sku') {
        const q = balance.find((x) => x.skuCode === drag.id)?.remaining;
        if (!(q != null && q > 0)) throw Error('No outstanding requirement for this SKU.');
        openNewRun({
          skuCode: drag.id,
          day,
          line,
          message: 'Confirm volume and Save run. New runs append to the selected line.',
        });
        return;
      }
      const next = clone(week);
      botMoveRun(db, next, drag.id, day, line, beforeId);
      onSaveWeek(next);
      showFeedback('Run moved. Both line sequences recalculated; review timing and dispatch warnings.');
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleDropOverflowToQueue = (drag: DragPayload) => {
    handleEndDrag();
    try {
      if (drag.kind !== 'overflow' || drag.weekId !== week.id) return;
      const next = clone(week);
      const n = botReturnOverflow(db, next, drag.id);
      onSaveWeek(next);
      showFeedback(`${fmt(n)} bottles returned to outstanding demand.`);
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleDropOverflowToDay = (drag: DragPayload, targetDay: string) => {
    handleEndDrag();
    try {
      if (drag.kind !== 'overflow' || drag.weekId !== week.id) return;
      const original = week.runs.find((r) => r.id === drag.id);
      const destLine = original?.resourceId || '';
      const next = clone(week);
      const n = botMoveOverflow(db, next, drag.id, targetDay, destLine, null);
      if (planDay !== 'all') setPlanDay(targetDay);
      onSaveWeek(next);
      showFeedback(
        `${fmt(n)} overflow bottles moved to ${destLine} on ${targetDay}. Review timing and dispatch warnings.`
      );
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : String(err), true);
    }
  };

  const buildRunRows = (rs: ScheduleRun[]): TableCell[][] =>
    rs.map((x) => {
      const hours = bottlingHours(x);
      const ibc =
        x.fillMl && x.fillMl > 0 && x.ibcLitres && x.ibcLitres > 0 && x.quantityBottles != null
          ? (x.quantityBottles * x.fillMl) / 1000 / x.ibcLitres
          : null;
      const conflicts = runs.some(
        (y) =>
          y.id !== x.id &&
          y.resourceId === x.resourceId &&
          x.startAt &&
          x.finishAt &&
          y.startAt &&
          y.finishAt &&
          x.startAt < y.finishAt &&
          y.startAt < x.finishAt
      );
      const warningFlag =
        conflicts ||
        /Beyond shift|Juice not ready at start|Target BPM missing/i.test(x.planningWarning || '');

      return [
        x.resourceId || '—',
        fmt(x.productionOperators),
        fmt(x.leadOperators),
        <TimeCell key="start" db={db} week={week} run={x} stamp={x.startAt} />,
        <TimeCell key="finish" db={db} week={week} run={x} stamp={x.finishAt} />,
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
          {fmt(x.quantityBottles)}
          {x.actualRecord ? (
            <small style={{ display: 'block' }}>
              Actual {fmt(x.actualRecord.actualQuantity)}
            </small>
          ) : null}
        </>,
        x.pressingDate || '—',
        fmt(x.fillMl && x.fillMl > 0 && x.quantityBottles != null ? (x.quantityBottles * x.fillMl) / 1000 : null),
        fmt(ibc),
        fmt(x.bpm),
        fmt(x.changeover),
        fmt(hours),
        x.actualRecord
          ? `Actual: ${fmt(x.actualRecord.actualQuantity)} btl`
          : {
              content: conflicts ? 'Overlap' : x.planningWarning || 'Legacy manual run',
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

  const renderDispatchCell = (sku: string) => {
    const items = botDispatchReview(week, sku);
    if (!items.length) return '—';
    return items.map((d) => {
      const dayLabel = d.cutoff ? formatLongDate(d.cutoff.slice(0, 10)) : 'Date unknown';
      const when =
        dayLabel + (d.cutoff && d.dueAt && d.dueAt.length > 10 ? ' ' + d.dueAt.slice(11, 16) : '');
      const cls =
        d.state === 'short'
          ? 'bot-dispatch-short'
          : d.state === 'unknown'
            ? 'warn'
            : d.margin === 0
              ? 'bot-dispatch-short'
              : d.margin === 1
                ? 'bot-dispatch-close'
                : 'good';
      const note =
        d.state === 'short'
          ? `${fmt(d.short)} short by deadline`
          : d.state === 'covered'
            ? d.margin === 0
              ? 'Bottling quantity covered — same day'
              : d.margin === 1
                ? 'Bottling quantity covered — day before'
                : 'Bottling quantity covered'
            : 'Deadline or quantity unconfirmed';
      return (
        <div key={d.id} className={`bot-dispatch ${cls}`}>
          {when} · {fmt(d.quantity)} btl
          <small>{note}</small>
        </div>
      );
    });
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
            Bottling settings
          </button>
        </div>
        <div id="botFeedback" className={`bot-feedback ${feedback.error ? 'warn' : 'good'}`} role="status" aria-live="polite">
          {feedback.text}
        </div>
        <p>
          Timeline of the saved plan. Production, breaks and elapsed gaps use the same calculated
          timestamps as the weekly table. Click an open run to edit it. Closed days show the
          original planned timings, not actual timings.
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
          <span>Production</span>
          <span>Changeover / planned gap</span>
          <span>Break</span>
          <span>Outside shift</span>
          <span style={{ background: '#e9a324', color: '#432900' }}>Carryover</span>
        </div>
        {visibleTimelineDays.map((day) => (
          <BottlingTimeline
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

  const reqSummary = botRequirementSummaryData(week, balance);
  const carryItems = botCarryQueue(week);
  const visiblePlanDays = days.includes(planDay) ? [planDay] : days;
  const outOfWeekRuns = runs.filter((x) => !days.includes(botDate(x)));

  const kpiCards = [
    {
      label: 'Required bottles',
      value: fmt(
        week.manufacturing.length
          ? week.manufacturing.reduce((s, x) => s + x.quantityBottles, 0)
          : null
      ),
      sub: `${balance.filter((x) => (x.requirement?.quantityBottles ?? 0) > 0).length} active SKUs`,
    },
    {
      label: 'Actual + future planned',
      value: fmt(
        balance.some((x) => x.planned == null)
          ? null
          : balance.reduce((s, x) => s + (x.planned ?? 0), 0)
      ),
      sub: 'Weekly target coverage',
    },
    {
      label: 'SKUs short',
      value: String(balance.filter((x) => (x.remaining ?? 0) > 0).length),
      sub: `${fmt(balance.reduce((s, x) => s + Math.max(0, x.remaining || 0), 0))} btl outstanding`,
    },
    {
      label: 'Planned runs',
      value: String(runs.length),
      sub: `Across ${lines.length} lines`,
    },
  ];

  const reqRows: TableCell[][] = balance.map((x: BottlingBalanceItem) => [
    x.skuCode,
    x.requirement?.confirmationStatus || 'Unknown',
    fmt(x.requirement?.quantityBottles),
    fmt(x.produced),
    fmt(x.futurePlanned),
    fmt(x.remaining),
    renderDispatchCell(x.skuCode),
    <button
      key={`plan-${x.skuCode}`}
      type="button"
      onClick={() =>
        openNewRun({
          skuCode: x.skuCode,
          message: 'Product selected. Choose a line and day, then click Save run.',
        })
      }
    >
      Plan run
    </button>,
  ]);

  return (
    <div className="bot-compact">
      <div className="bot-compact-tools">
        <span className="warn">
          {week.manufacturing.some((x) => x.demoSample) ? 'SAMPLE · ' : ''}Provisional settings
        </span>
        <details className="bot-more">
          <summary>More</summary>
          <button type="button" onClick={() => setView('timeline')}>
            Timeline-only view
          </button>{' '}
          <button type="button" onClick={handleLoadSample}>
            Load sample requirements
          </button>{' '}
          <button type="button" onClick={handleClearSample}>
            Remove sample requirements
          </button>
        </details>
      </div>

      <MetricsGrid cards={kpiCards} />

      <FoldSection
        id="botRequirementsFold"
        title="Production requirements"
        open={requirementsOpen}
        onToggle={setRequirementsOpen}
        summary={
          <>
            {fmt(reqSummary.planned)} / {fmt(reqSummary.required)} actual + future ·{' '}
            {fmt(reqSummary.short)} short{' '}
            {reqSummary.red ? (
              <span className="bot-dispatch-short">{reqSummary.red} dispatch risks</span>
            ) : null}{' '}
            {reqSummary.amber ? (
              <span className="bot-dispatch-close">{reqSummary.amber} day-before</span>
            ) : null}
          </>
        }
      >
        <p className="hint">
          Dispatch check: cumulative actual bottles with recorded finish and future bottles planned
          to finish by the stated deadline. Date-only commitments use end of day. Orange = day
          before; red = same day or short by deadline. HPP, packing and opening stock are not
          included.
        </p>
        <DataTable
          headers={[
            'SKU',
            'Status',
            'Required',
            'Produced',
            'Future planned',
            'Remaining (+ short / − excess)',
            'Dispatch commitments',
            'Action',
          ]}
          rows={reqRows}
        />
      </FoldSection>

      {carryItems.length > 0 ? (
        <FoldSection
          id="botCarryFold"
          title="Carryover queue"
          open={carryOpen}
          onToggle={setCarryOpen}
          summary={`${fmt(carryItems.reduce((s, x) => s + x.quantity, 0))} bottles`}
        >
          <p>
            Unfinished quantities are not counted as produced or future planned. Review batch age and
            juice availability before rescheduling.
          </p>
          <DataTable
            headers={['Original day', 'SKU', 'Batch', 'Outstanding', 'Action']}
            rows={carryItems.map(({ run: r, quantity }) => [
              botDate(r),
              r.skuCode || '—',
              r.batchRef || 'Awaiting Pressing',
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
        <h2>Planned bottles queue</h2>
        <p className="hint">
          Drag onto a line or click a SKU to plan. Drag existing runs to reorder; drag red overflow
          onto another line, day button or back here.
        </p>
        <div className="bot-queue-items">
          {balance.filter((x) => (x.remaining ?? 0) > 0).length > 0 ? (
            balance
              .filter((x) => (x.remaining ?? 0) > 0)
              .map((x) => (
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
                      message: 'Product selected. Choose a line and day, then click Save run.',
                    })
                  }
                >
                  <strong>{x.skuCode}</strong>
                  <small>{fmt(x.remaining)} btl</small>
                </button>
              ))
          ) : (
            <span className="good">No outstanding requirements.</span>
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
            title="Drop red overflow here to move it to this day on the same line"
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
            <DayCapacitySummary rows={dayCapacity(d,lines,runs.filter(r=>botDate(r)===d),line=>botLineShift(db,week,d,line),r=>r.resourceId||'Unassigned')}/>
          </button>
        ))}
      </div>

      <div className="bot-timeline-legend">
        <span>Production</span>
        <span>Changeover / gap</span>
        <span>Break</span>
        <span>Outside shift</span>
        <span style={{ background: '#e9a324', color: '#432900' }}>Carryover</span>
      </div>

      {visiblePlanDays.map((day) => {
        const dayRuns = runs
          .filter((x) => botDate(x) === day)
          .sort(
            (a, b) =>
              (a.resourceId || '').localeCompare(b.resourceId || '') ||
              (a.sequence ?? 1e9) - (b.sequence ?? 1e9) ||
              (a.startAt || '').localeCompare(b.startAt || '')
          );
        const dayClosed = botClosed(week, day);
        const hoursKey = `${week.id}|${day}`;
        const hoursOpen = Boolean(openHoursDays[hoursKey]);

        return (
          <section key={day} className="bot-day">
            <div className="bot-day-head">
              <h2>{formatLongDate(day)}</h2>
              <span>
                {fmt(
                  dayRuns.some((x) => x.quantityBottles == null)
                    ? null
                    : dayRuns.reduce((s, x) => s + (x.quantityBottles ?? 0), 0)
                )}{' '}
                planned
                {dayClosed
                  ? ' · ' +
                    fmt(dayRuns.reduce((s, x) => s + (x.actualRecord?.actualQuantity ?? 0), 0)) +
                    ' actual'
                  : ''}{' '}
                bottles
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
              <div className="bot-shifts" aria-label="Daily line shifts">
                {lines.map((line) => {
                  const l = botLineShift(db, week, day, line);
                  const custom = Boolean(week.bottlingShifts?.[day]?.[line]);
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

            <BottlingTimeline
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
              <DataTable
                headers={[
                  'Line',
                  'Prod OP',
                  'Lead OP',
                  'Start',
                  'Finish',
                  'Product code',
                  'Claim',
                  'Batch',
                  'BBD',
                  'Volume planned',
                  'Pressing date',
                  'Juice L',
                  'IBCs',
                  'Target BPM',
                  'Changeover min',
                  'Bottling hours',
                  'Review',
                  'Actions',
                ]}
                rows={buildRunRows(dayRuns)}
              />
            </details>
          </section>
        );
      })}

      {outOfWeekRuns.length > 0 ? (
        <Panel title="Unallocated / outside week">
          <DataTable
            headers={[
              'Line',
              'Prod OP',
              'Lead OP',
              'Start',
              'Finish',
              'Product code',
              'Claim',
              'Batch',
              'BBD',
              'Volume planned',
              'Pressing date',
              'Juice L',
              'IBCs',
              'Target BPM',
              'Changeover min',
              'Bottling hours',
              'Review',
              'Actions',
            ]}
            rows={buildRunRows(outOfWeekRuns)}
          />
        </Panel>
      ) : null}

      <RunEditorDialog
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
          if (target && Number.isSafeInteger((target.quantityBottles || 0) + payload.quantityBottles)) {
            choices.push({
              label: 'Combine runs',
              primary: true,
              onClick: () =>
                commitRun(
                  {
                    ...payload,
                    quantityBottles: (target.quantityBottles || 0) + payload.quantityBottles,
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
                  target.quantityBottles
                )} + ${fmt(payload.quantityBottles)} = ${fmt(
                  (target.quantityBottles || 0) + payload.quantityBottles
                )} bottles at the existing run position, or keep a separate run.`
              : 'An existing run has different pressing allocation, changeover override or manual timing. Keep separate to preserve its information.',
            choices,
          });
        }}
      />

      <ShiftEditDialog
        target={shiftTarget}
        db={db}
        week={week}
        onClose={() => setShiftTarget(null)}
        onSaved={(nextWeek) => onSaveWeek(nextWeek)}
      />

      <ResolveTimingDialog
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

      <CloseDayDialog
        day={closeDayTarget}
        week={week}
        onClose={() => setCloseDayTarget(null)}
        onSaved={(nextWeek) => onSaveWeek(nextWeek)}
      />

      <CarryoverDialog
        runId={carryRunId}
        db={db}
        week={week}
        onClose={() => setCarryRunId(null)}
        onSaved={(nextWeek) => onSaveWeek(nextWeek)}
      />
    </div>
  );
});
