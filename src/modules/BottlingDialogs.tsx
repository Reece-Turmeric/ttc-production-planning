import React, { useEffect, useState } from 'react';
import { AppDialog } from '../components/ModalDialog';
import { DataTable, type TableCell } from '../components/Shared';
import {
  botCarryQueue,
  botCarrySchedule,
  botChangeover,
  botCloseDay,
  botClosed,
  botDate,
  botGroup,
  botLineShift,
  botMinutes,
  botRecalculate,
  botSetShift,
  botSettings,
} from '../domain/bottling';
import { bottlingDays, formatLongDate } from '../domain/calendar';
import { record } from '../domain/planner';
import type { PlanningDatabase, PlanningWeek, ScheduleRun } from '../domain/types';
import { clone, fmt } from '../domain/utils';

export interface RunEditorInitialState {
  editingRun: ScheduleRun | null;
  skuCode: string;
  resourceId: string;
  runDate: string;
  quantityBottles: string;
  changeOverride: string;
  notes: string;
  prepRunId: string;
  initialMessage?: string;
}

export function RunEditorDialog({
  open,
  db,
  week,
  skus,
  lines,
  initial,
  onClose,
  onSaveRun,
  onDuplicateFound,
}: {
  open: boolean;
  db: PlanningDatabase;
  week: PlanningWeek;
  skus: string[];
  lines: string[];
  initial: RunEditorInitialState | null;
  onClose: () => void;
  onSaveRun: (payload: {
    skuCode: string;
    resourceId: string;
    runDate: string;
    quantityBottles: number;
    changeOverride: number | null;
    notes: string | null;
    prepRunId: string | null;
  }) => void;
  onDuplicateFound: (
    payload: {
      skuCode: string;
      resourceId: string;
      runDate: string;
      quantityBottles: number;
      changeOverride: number | null;
      notes: string | null;
      prepRunId: string | null;
    },
    target: ScheduleRun | undefined
  ) => void;
}) {
  const days = bottlingDays(week);
  const [skuCode, setSkuCode] = useState('');
  const [resourceId, setResourceId] = useState('');
  const [runDate, setRunDate] = useState(days[0]);
  const [quantityBottles, setQuantityBottles] = useState('');
  const [changeOverride, setChangeOverride] = useState('');
  const [notes, setNotes] = useState('');
  const [prepRunId, setPrepRunId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open && initial) {
      setSkuCode(initial.skuCode);
      setResourceId(initial.resourceId);
      setRunDate(days.includes(initial.runDate) ? initial.runDate : days[0]);
      setQuantityBottles(initial.quantityBottles);
      setChangeOverride(initial.changeOverride);
      setNotes(initial.notes);
      setPrepRunId(initial.prepRunId);
      setError(initial.initialMessage || '');
    }
  }, [open, initial]);

  if (!open || !initial) return null;

  const s = botSettings(db, week);
  const p = s.products[skuCode] || {};
  const bpm = s.rates[resourceId + '|' + skuCode];
  const q = Number(quantityBottles);
  const group = botGroup(week, runDate, resourceId);
  const old = initial.editingRun;
  const prior =
    old && group.some((x) => x.id === old.id)
      ? group[group.findIndex((x) => x.id === old.id) - 1]
      : group.at(-1);
  const base = botChangeover(botLineShift(db, week, runDate, resourceId), prior, {
    skuCode,
    claim: p.claim,
    fillMl: p.fillMl,
  });
  const effective =
    changeOverride === ''
      ? base
      : { minutes: Number(changeOverride), source: 'Manual override' };

  const matchingPrep = week.runs.filter(
    (x) =>
      x.department === 'Prep' &&
      x.resourceId !== 'Cutting Line' &&
      x.skuCode === skuCode
  );

  const handleSubmit = () => {
    setError('');
    if (!skuCode) {
      setError('Select a product code.');
      return;
    }
    if (!resourceId) {
      setError('Select a line before adding the run.');
      return;
    }
    if (!days.includes(runDate)) {
      setError('Select a run date within this week.');
      return;
    }
    const qty = Number(quantityBottles);
    if (!Number.isSafeInteger(qty) || qty <= 0) {
      setError('Enter a positive whole bottle quantity.');
      return;
    }
    const chg = changeOverride.trim() === '' ? null : Number(changeOverride);
    if (chg !== null && (!Number.isFinite(chg) || chg < 0)) {
      setError('Invalid changeover override.');
      return;
    }
    if (
      prepRunId &&
      !week.runs.some(
        (x) =>
          x.department === 'Prep' &&
          x.resourceId !== 'Cutting Line' &&
          x.id === prepRunId &&
          x.skuCode === skuCode
      )
    ) {
      setError('Choose a matching Pressing run.');
      return;
    }
    if (botClosed(week, runDate)) {
      setError('Choose an open day.');
      return;
    }

    const payload = {
      skuCode,
      resourceId,
      runDate,
      quantityBottles: qty,
      changeOverride: chg,
      notes: notes.trim() || null,
      prepRunId: prepRunId || null,
    };

    const matches = botGroup(week, runDate, resourceId).filter(
      (x) => x.skuCode === skuCode && !x.carryFrom && x.id !== old?.id
    );
    if (!old && matches.length > 0) {
      const target = matches.find(
        (x) =>
          x.autoSchedule &&
          (x.prepRunId || null) === (payload.prepRunId || null) &&
          (x.changeOverride ?? null) === (payload.changeOverride ?? null)
      );
      onDuplicateFound(payload, target);
      return;
    }

    try {
      onSaveRun(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <AppDialog
      open={open}
      title={old ? 'Edit bottling run' : 'Plan bottling run'}
      className="bot-run-dialog"
      onClose={onClose}
    >
      <form
        id="bottlingEditor"
        className="entry"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
      >
        <div className="formgrid">
          <label>
            Product code
            <select
              name="skuCode"
              value={skuCode}
              onChange={(e) => {
                setSkuCode(e.target.value);
                setPrepRunId('');
              }}
            >
              <option value="">Select SKU</option>
              {skus.map((sItem) => (
                <option key={sItem} value={sItem}>
                  {sItem}
                </option>
              ))}
            </select>
          </label>

          <label>
            Line
            <select
              name="resourceId"
              value={resourceId}
              onChange={(e) => setResourceId(e.target.value)}
            >
              <option value="">Select line</option>
              {lines.map((lItem) => (
                <option key={lItem} value={lItem}>
                  {lItem}
                </option>
              ))}
            </select>
          </label>

          <label>
            Run date
            <select
              name="runDate"
              value={runDate}
              onChange={(e) => setRunDate(e.target.value)}
            >
              {days.map((d) => (
                <option key={d} value={d}>
                  {formatLongDate(d)}
                </option>
              ))}
            </select>
          </label>

          <label>
            Volume planned (bottles)
            <input
              name="quantityBottles"
              type="number"
              min={0}
              step={1}
              value={quantityBottles}
              onChange={(e) => setQuantityBottles(e.target.value)}
            />
          </label>

          <label>
            Changeover override (min)
            <input
              name="changeOverride"
              type="number"
              min={0}
              step="any"
              placeholder={base.minutes == null ? 'Not configured' : String(base.minutes)}
              value={changeOverride}
              onChange={(e) => setChangeOverride(e.target.value)}
            />
          </label>

          <label>
            Notes
            <input
              name="notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>

          <label>
            Pressing allocation
            <select
              name="prepRunId"
              value={matchingPrep.some((x) => x.id === prepRunId) ? prepRunId : ''}
              onChange={(e) => setPrepRunId(e.target.value)}
            >
              <option value="">Awaiting Pressing</option>
              {matchingPrep.map((x) => (
                <option key={x.id} value={x.id}>
                  {`${x.skuCode} / ${x.batchRef || 'No batch'} / ${x.startAt || 'No date'}`}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div id="botReference" className="hint">
          {`Target: ${bpm ?? 'Unknown'} BPM · Claim: ${p.claim || 'Unknown'} · Fill: ${
            p.fillMl ?? 'Unknown'
          } ml · Juice: ${q > 0 && p.fillMl ? fmt((q * p.fillMl) / 1000) + ' L' : '—'} · Changeover: ${
            effective.minutes ?? 'Unknown'
          } min (${effective.source}) · Shelf life: ${p.bbdDays ?? 'Unknown'} days`}
        </div>

        <button className="primary" type="submit">
          {old ? 'Save changes' : 'Save run'}
        </button>{' '}
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </form>
      <p className="bot-editor-feedback warn" role="alert">
        {error}
      </p>
    </AppDialog>
  );
}

export function ShiftEditDialog({
  target,
  db,
  week,
  onClose,
  onSaved,
}: {
  target: { day: string; line: string } | null;
  db: PlanningDatabase;
  week: PlanningWeek;
  onClose: () => void;
  onSaved: (nextWeek: PlanningWeek) => void;
}) {
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [lead, setLead] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (target) {
      const l = botLineShift(db, week, target.day, target.line);
      setStart(l.start || '');
      setEnd(l.end || '');
      setLead(l.lead != null ? String(l.lead) : '');
      setError('');
    }
  }, [target, db, week]);

  if (!target) return null;

  const applyShift = (reset: boolean) => {
    setError('');
    try {
      const next = clone(week);
      botSetShift(
        db,
        next,
        target.day,
        target.line,
        reset
          ? null
          : {
              start,
              end,
              lead: lead === '' ? null : Number(lead),
            }
      );
      onSaved(next);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <AppDialog
      open={!!target}
      title={`${target.line} · ${target.day}`}
      onClose={onClose}
    >
      <p>
        Changes apply only to this line on this date. Runs recalculate automatically; exceeding the
        shift finish is flagged, not deleted.
      </p>
      <div className="formgrid">
        <label>
          Shift start
          <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          Shift finish
          <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label>
          Lead operators (count)
          <input
            type="number"
            min={0}
            step={1}
            value={lead}
            onChange={(e) => setLead(e.target.value)}
          />
        </label>
      </div>
      {error ? (
        <p className="warn" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bot-dialog-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" onClick={() => applyShift(true)}>
          Use defaults
        </button>
        <button type="button" className="primary" onClick={() => applyShift(false)}>
          Save shift
        </button>
      </div>
    </AppDialog>
  );
}

export function ResolveTimingDialog({
  runId,
  db,
  week,
  onClose,
  onEditFullRun,
  onSaved,
}: {
  runId: string | null;
  db: PlanningDatabase;
  week: PlanningWeek;
  onClose: () => void;
  onEditFullRun: (id: string) => void;
  onSaved: (nextWeek: PlanningWeek, feedbackMessage: string, isWarn: boolean) => void;
}) {
  const r = runId
    ? week.runs.find((x) => x.id === runId && x.department === 'Bottling') || null
    : null;

  const [rateVal, setRateVal] = useState('');
  const [durationVal, setDurationVal] = useState('');
  const [changeVal, setChangeVal] = useState('');
  const [startVal, setStartVal] = useState('');
  const [mode, setMode] = useState<'rate' | 'duration'>('rate');
  const [error, setError] = useState('');

  useEffect(() => {
    if (r) {
      const settings = botSettings(db, week);
      const line = r.resourceId || '';
      const sku = r.skuCode || '';
      const rate = settings.rates[line + '|' + sku];
      const qty = r.quantityBottles || 0;
      setRateVal(rate != null ? String(rate) : '');
      setDurationVal(rate != null && rate > 0 ? String(Math.ceil(qty / rate)) : '');
      setChangeVal(r.changeOverride != null ? String(r.changeOverride) : '');
      setStartVal('');
      setMode('rate');
      setError('');
    }
  }, [r?.id]);

  if (!r) return null;

  const day = botDate(r);
  const line = r.resourceId || '';
  const sku = r.skuCode || '';
  const qty = r.quantityBottles || 0;
  const group = botGroup(week, day, line);
  const prior = group[group.indexOf(r) - 1];
  const settings = botSettings(db, week);
  const rate = settings.rates[line + '|' + sku];
  const shift = botLineShift(db, week, day, line);
  const base = botChangeover(shift, prior, {
    ...r,
    changeOverride: null,
    claim: settings.products[sku]?.claim,
    fillMl: settings.products[sku]?.fillMl,
  });
  const needShiftStart = botMinutes(shift.start) == null;

  const parsedRate = Number(rateVal);
  const previewText =
    parsedRate > 0
      ? `Equivalent target: ${fmt(parsedRate)} BPM · ${fmt(
          Math.ceil(qty / parsedRate)
        )} production minutes`
      : '';

  const handleSave = () => {
    setError('');
    try {
      const minutes = Number(durationVal);
      const bpm = mode === 'duration' ? qty / minutes : Number(rateVal);
      if (
        !Number.isFinite(bpm) ||
        bpm <= 0 ||
        bpm > 10000 ||
        (mode === 'duration' && (!Number.isSafeInteger(minutes) || minutes <= 0))
      ) {
        throw Error('Enter a positive BPM or whole production minutes.');
      }
      const override = prior
        ? changeVal.trim() === ''
          ? null
          : Number(changeVal)
        : r.changeOverride ?? null;
      if (override !== null && (!Number.isFinite(override) || override < 0 || override > 1440)) {
        throw Error('Enter a changeover between 0 and 1440 minutes.');
      }

      const next = clone(week);
      const s = clone(botSettings(db, next));
      s.rates[line + '|' + sku] = bpm;
      next.bottlingSettings = s;
      next.events.push({
        recordId: week.id,
        oldValue: rate ?? null,
        newValue: bpm,
        resourceId: line,
        skuCode: sku,
        reason: 'Quick timing resolution — week target BPM',
        timestamp: new Date().toISOString(),
      });

      const old = next.runs.find((x) => x.id === r.id)!;
      const updated = record(next, { ...old, changeOverride: override }, old);
      next.runs = next.runs.map((x) => (x.id === r.id ? updated : x));
      next.events.push({
        recordId: r.id,
        oldValue: old,
        newValue: updated,
        reason: 'Resolve run changeover',
        timestamp: updated.modifiedAt,
      });

      if (needShiftStart) {
        botSetShift(db, next, day, line, {
          start: startVal,
          end: shift.end || '16:30',
          lead: shift.lead ?? null,
        });
      }
      botRecalculate(db, next);
      const resolved = next.runs.find((x) => x.id === r.id)!;
      const ok = Boolean(resolved.startAt && resolved.finishAt);
      onSaved(
        next,
        ok
          ? 'Timing resolved. Matching open runs recalculated.'
          : 'Settings saved. Timing still unresolved: ' +
              (resolved.planningWarning || 'Review earlier runs.'),
        !ok
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <AppDialog open={!!r} title="Resolve timing" onClose={onClose}>
      <p>
        <strong>{sku}</strong> · {fmt(qty)} bottles · {line} · {day}
      </p>
      <p className="warn">{r.planningWarning || 'Timing unresolved'}</p>
      <p>
        Enter target BPM or estimated production minutes (excluding breaks and changeovers). The
        equivalent target is saved for this SKU and line in this week, recalculating all matching
        open runs. Future week defaults are unchanged.
      </p>
      <div className="formgrid">
        <label>
          Target BPM
          <input
            type="number"
            min={0.001}
            step="any"
            value={rateVal}
            onChange={(e) => {
              const val = e.target.value;
              setMode('rate');
              setRateVal(val);
              const n = Number(val);
              setDurationVal(n > 0 ? String(Math.ceil(qty / n)) : '');
            }}
          />
        </label>
        <label>
          Production minutes
          <input
            type="number"
            min={1}
            step={1}
            placeholder="e.g. 120"
            value={durationVal}
            onChange={(e) => {
              const val = e.target.value;
              setMode('duration');
              setDurationVal(val);
              const n = Number(val);
              setRateVal(n > 0 ? String(qty / n) : '');
            }}
          />
        </label>
        {prior ? (
          <label>
            Changeover override (min)
            <input
              type="number"
              min={0}
              step="any"
              value={changeVal}
              placeholder={base.minutes == null ? 'Not configured' : String(base.minutes)}
              onChange={(e) => setChangeVal(e.target.value)}
            />
            <small>
              Automatic: {base.minutes ?? 'Unknown'} min · {base.source}. Leave blank to inherit.
            </small>
          </label>
        ) : null}
        {needShiftStart ? (
          <label>
            Line start time
            <input
              type="time"
              value={startVal}
              onChange={(e) => setStartVal(e.target.value)}
            />
          </label>
        ) : null}
      </div>

      {prior && !prior.finishAt ? (
        <p className="warn">
          Earlier run {prior.skuCode} has unresolved timing. Resolve it before this run can be
          positioned.
        </p>
      ) : null}

      <p className="hint">{previewText}</p>
      {error ? (
        <p className="warn" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bot-dialog-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          onClick={() => {
            const id = r.id;
            onClose();
            onEditFullRun(id);
          }}
        >
          Edit full run
        </button>
        <button type="button" className="primary" onClick={handleSave}>
          Save &amp; recalculate
        </button>
      </div>
    </AppDialog>
  );
}

export function CloseDayDialog({
  day,
  week,
  onClose,
  onSaved,
}: {
  day: string | null;
  week: PlanningWeek;
  onClose: () => void;
  onSaved: (nextWeek: PlanningWeek) => void;
}) {
  const rs = day ? week.runs.filter((r) => r.department === 'Bottling' && botDate(r) === day) : [];
  const [entries, setEntries] = useState<{ quantity: string; finish: string }[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (day) {
      setEntries(rs.map(() => ({ quantity: '', finish: '' })));
      setError('');
    }
  }, [day]);

  if (!day) return null;

  const rows: TableCell[][] = rs.map((r, i) => [
    `${r.resourceId || ''} / ${r.skuCode || ''}`,
    fmt(r.quantityBottles),
    <input
      key={`act-${r.id}`}
      type="number"
      min={0}
      step={1}
      data-actual={i}
      placeholder="Required"
      aria-label={`Actual bottles ${i + 1}`}
      value={entries[i]?.quantity ?? ''}
      onChange={(e) => {
        const val = e.target.value;
        setEntries((prev) =>
          prev.map((item, idx) => (idx === i ? { ...item, quantity: val } : item))
        );
      }}
    />,
    <input
      key={`fin-${r.id}`}
      type="datetime-local"
      data-finish={i}
      aria-label={`Actual finish ${i + 1}`}
      value={entries[i]?.finish ?? ''}
      onChange={(e) => {
        const val = e.target.value;
        setEntries((prev) =>
          prev.map((item, idx) => (idx === i ? { ...item, finish: val } : item))
        );
      }}
    />,
  ]);

  const handleConfirm = () => {
    setError('');
    try {
      const next = clone(week);
      botCloseDay(
        next,
        day,
        rs.map((r, i) => ({
          id: r.id,
          quantity: entries[i]?.quantity === '' ? null : Number(entries[i]?.quantity),
          finish: entries[i]?.finish || '',
        }))
      );
      onSaved(next);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <AppDialog open={!!day} title={`Close day · ${day}`} onClose={onClose}>
      <p>
        Enter actual bottles for every run (zero if none). Actual finish is optional; missing
        finish cannot cover a dispatch deadline. Closing locks the original plan.
      </p>
      <DataTable
        headers={['Line / SKU', 'Original plan', 'Actual bottles', 'Actual finish']}
        rows={rows}
      />
      {error ? (
        <p className="warn" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bot-dialog-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={handleConfirm}>
          Confirm
        </button>
      </div>
    </AppDialog>
  );
}

export function CarryoverDialog({
  runId,
  db,
  week,
  onClose,
  onSaved,
}: {
  runId: string | null;
  db: PlanningDatabase;
  week: PlanningWeek;
  onClose: () => void;
  onSaved: (nextWeek: PlanningWeek) => void;
}) {
  const item = runId ? botCarryQueue(week).find((x) => x.run.id === runId) || null : null;
  const days = item
    ? bottlingDays(week).filter((d) => d > botDate(item.run) && !botClosed(week, d))
    : [];
  const lines = Object.keys(botSettings(db, week).lines);

  const [day, setDay] = useState(days[0] || '');
  const [line, setLine] = useState(item?.run.resourceId || lines[0] || '');
  const [error, setError] = useState('');

  useEffect(() => {
    if (item) {
      const availableDays = bottlingDays(week).filter(
        (d) => d > botDate(item.run) && !botClosed(week, d)
      );
      setDay(availableDays[0] || '');
      setLine(item.run.resourceId || lines[0] || '');
      setError('');
    }
  }, [runId]);

  if (!item) return null;

  const handleConfirm = () => {
    setError('');
    try {
      const next = clone(week);
      botCarrySchedule(db, next, item.run.id, day, line);
      onSaved(next);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <AppDialog open={!!item} title="Reschedule carryover" onClose={onClose}>
      <p>
        {item.run.skuCode} · {fmt(item.quantity)} bottles. Adds to the end of the chosen line. Check
        juice and batch suitability.
      </p>
      <div className="formgrid">
        <label>
          Day
          <select value={day} onChange={(e) => setDay(e.target.value)}>
            {days.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label>
          Line
          <select value={line} onChange={(e) => setLine(e.target.value)}>
            {lines.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error ? (
        <p className="warn" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bot-dialog-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={handleConfirm}>
          Confirm
        </button>
      </div>
    </AppDialog>
  );
}
