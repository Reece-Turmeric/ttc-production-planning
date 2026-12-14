import React, { useEffect, useState } from 'react';
import { AppDialog } from '../components/ModalDialog';
import { DataTable, type TableCell } from '../components/Shared';
import { botChangeover, botMinutes, botSettings } from '../domain/bottling';
import { bottlingDays, formatLongDate } from '../domain/calendar';
import { record } from '../domain/planner';
import {
  prepCarryQueue,
  prepCarrySchedule,
  prepCloseDay,
  prepClosed,
  prepDate,
  prepGroup,
  prepLineName,
  prepLineShift,
  prepRecalculate,
  prepSetShift,
  prepSettings,
} from '../domain/pressing';
import type { PlanningDatabase, PlanningWeek, ScheduleRun } from '../domain/types';
import { clone, fmt, formatJulianBatch } from '../domain/utils';

export interface PressRunEditorInitialState {
  editingRun: ScheduleRun | null;
  skuCode: string;
  resourceId: string;
  runDate: string;
  unitsPlanned: string;
  batchRef: string;
  asm: string;
  changeOverride: string;
  notes: string;
  initialMessage?: string;
}

export function PressRunEditorDialog({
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
  initial: PressRunEditorInitialState | null;
  onClose: () => void;
  onSaveRun: (payload: {
    skuCode: string;
    resourceId: string;
    runDate: string;
    unitsPlanned: number;
    batchRef: string | null;
    asm: string | null;
    changeOverride: number | null;
    notes: string | null;
  }) => void;
  onDuplicateFound: (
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
    target: ScheduleRun | undefined
  ) => void;
}) {
  const days = bottlingDays(week);
  const [skuCode, setSkuCode] = useState('');
  const [resourceId, setResourceId] = useState('Press');
  const [runDate, setRunDate] = useState(days[0]);
  const [unitsPlanned, setUnitsPlanned] = useState('');
  const [batchRef, setBatchRef] = useState('');
  const [asm, setAsm] = useState('');
  const [changeOverride, setChangeOverride] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open && initial) {
      const nextDay = days.includes(initial.runDate) ? initial.runDate : days[0];
      setSkuCode(initial.skuCode);
      setResourceId(initial.resourceId || 'Press');
      setRunDate(nextDay);
      setUnitsPlanned(initial.unitsPlanned);
      setBatchRef(
        initial.batchRef || formatJulianBatch(initial.skuCode, nextDay) || ''
      );
      setAsm(initial.asm);
      setChangeOverride(initial.changeOverride);
      setNotes(initial.notes);
      setError(initial.initialMessage || '');
    }
  }, [open, initial]);

  if (!open || !initial) return null;

  const s = prepSettings(db, week);
  const b = botSettings(db, week);
  const p = b.products[skuCode] || {};
  const rateLph = s.rates[`${resourceId}|${skuCode}`];
  const qty = Number(unitsPlanned);
  const juiceLitres = qty > 0 && p.fillMl ? (qty * p.fillMl) / 1000 : null;
  const ibcs = juiceLitres != null && s.ibcLitres ? juiceLitres / s.ibcLitres : null;

  const group = prepGroup(week, runDate, resourceId);
  const old = initial.editingRun;
  const prior =
    old && group.some((x) => x.id === old.id)
      ? group[group.findIndex((x) => x.id === old.id) - 1]
      : group.at(-1);
  const shift = prepLineShift(db, week, runDate, resourceId);
  const base = botChangeover(
    { change: shift.change ?? null, nonvegan: shift.nonvegan ?? null, format: shift.change ?? null },
    prior,
    { skuCode, claim: p.claim, fillMl: p.fillMl }
  );
  const effective =
    changeOverride === ''
      ? base
      : { minutes: Number(changeOverride), source: 'Manual override' };

  const bbdPreview =
    resourceId !== 'Cutting Line' && p.bbdDays != null && Number.isInteger(p.bbdDays)
      ? new Date(Date.parse(runDate) + p.bbdDays * 86400000).toISOString().slice(0, 10)
      : null;

  const updateAutoBatch = (nextSku: string, nextDay: string, currentBatch: string) => {
    const prevAuto = formatJulianBatch(skuCode, runDate);
    const nextAuto = formatJulianBatch(nextSku, nextDay);
    if (!currentBatch.trim() || (prevAuto && currentBatch.trim().toUpperCase() === prevAuto)) {
      setBatchRef(nextAuto || '');
    }
  };

  const handleSubmit = () => {
    setError('');
    if (!skuCode) {
      setError('Select a product code.');
      return;
    }
    if (!resourceId) {
      setError('Select Cutting Line or Press.');
      return;
    }
    if (!days.includes(runDate)) {
      setError('Select a run date within this week.');
      return;
    }
    const parsedQty = Number(unitsPlanned);
    if (!Number.isSafeInteger(parsedQty) || parsedQty <= 0) {
      setError('Enter a positive whole bottle quantity.');
      return;
    }
    const chg = changeOverride.trim() === '' ? null : Number(changeOverride);
    if (chg !== null && (!Number.isFinite(chg) || chg < 0)) {
      setError('Invalid changeover override.');
      return;
    }
    if (prepClosed(week, runDate)) {
      setError('Choose an open day.');
      return;
    }

    const payload = {
      skuCode,
      resourceId,
      runDate,
      unitsPlanned: parsedQty,
      batchRef: batchRef.trim().toUpperCase() || formatJulianBatch(skuCode, runDate) || null,
      asm: asm.trim() || null,
      changeOverride: chg,
      notes: notes.trim() || null,
    };

    const matches = prepGroup(week, runDate, resourceId).filter(
      (x) => x.skuCode === skuCode && !x.carryFrom && x.id !== old?.id
    );
    if (!old && matches.length > 0) {
      const target = matches.find(
        (x) =>
          x.autoSchedule &&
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
      title={old ? 'Edit pressing / cutting run' : 'Plan pressing / cutting run'}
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
                const nextSku = e.target.value;
                updateAutoBatch(nextSku, runDate, batchRef);
                setSkuCode(nextSku);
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
            Line / machine
            <select
              name="resourceId"
              value={resourceId}
              onChange={(e) => setResourceId(e.target.value)}
            >
              {lines.map((lItem) => (
                <option key={lItem} value={lItem}>
                  {lItem}
                </option>
              ))}
            </select>
          </label>

          <label>
            Pressing date
            <select
              name="runDate"
              value={runDate}
              onChange={(e) => {
                const nextDay = e.target.value;
                updateAutoBatch(skuCode, nextDay, batchRef);
                setRunDate(nextDay);
              }}
            >
              {days.map((d) => (
                <option key={d} value={d}>
                  {formatLongDate(d)}
                </option>
              ))}
            </select>
          </label>

          <label>
            Bottles equivalent
            <input
              name="unitsPlanned"
              type="number"
              min={0}
              step={1}
              value={unitsPlanned}
              onChange={(e) => setUnitsPlanned(e.target.value)}
            />
          </label>

          <label>
            Julian batch code
            <input
              name="batchRef"
              type="text"
              placeholder={formatJulianBatch(skuCode, runDate) || 'Auto e.g. BEE6334'}
              value={batchRef}
              onChange={(e) => setBatchRef(e.target.value)}
            />
          </label>

          <label>
            ASM reference
            <input
              name="asm"
              type="text"
              placeholder="e.g. ASM-2401"
              value={asm}
              onChange={(e) => setAsm(e.target.value)}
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
        </div>

        <div id="botReference" className="hint">
          {`Target rate: ${rateLph ?? 'Unknown'} L/h · Claim: ${p.claim || 'Unknown'} · Fill: ${
            p.fillMl ?? 'Unknown'
          } ml · Juice: ${juiceLitres != null ? fmt(juiceLitres) + ' L' : '—'} · IBCs: ${
            ibcs != null ? fmt(ibcs) : '—'
          } · Changeover: ${effective.minutes ?? 'Unknown'} min (${effective.source})${
            bbdPreview ? ` · BBD: ${bbdPreview}` : ''
          }`}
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

export function PressShiftEditDialog({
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
      const l = prepLineShift(db, week, target.day, target.line);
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
      prepSetShift(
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
    <AppDialog open={!!target} title={`${target.line} · ${target.day}`} onClose={onClose}>
      <p>
        Changes apply only to this machine on this date. Runs recalculate automatically; exceeding
        the shift finish is flagged, not deleted.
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

export function PressResolveTimingDialog({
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
  const r = runId ? week.runs.find((x) => x.id === runId && x.department === 'Prep') || null : null;

  const [rateVal, setRateVal] = useState('');
  const [durationVal, setDurationVal] = useState('');
  const [changeVal, setChangeVal] = useState('');
  const [startVal, setStartVal] = useState('');
  const [mode, setMode] = useState<'rate' | 'duration'>('rate');
  const [error, setError] = useState('');

  useEffect(() => {
    if (r) {
      const settings = prepSettings(db, week);
      const b = botSettings(db, week);
      const line = prepLineName(r);
      const sku = r.skuCode || '';
      const rate = settings.rates[`${line}|${sku}`];
      const fillMl = b.products[sku]?.fillMl ?? r.fillMl ?? 62;
      const litres =
        r.juiceLitres ?? (r.unitsPlanned != null ? (r.unitsPlanned * fillMl) / 1000 : 0);
      setRateVal(rate != null ? String(rate) : '');
      setDurationVal(
        rate != null && rate > 0 && litres > 0 ? String(Math.ceil((litres / rate) * 60)) : ''
      );
      setChangeVal(r.changeOverride != null ? String(r.changeOverride) : '');
      setStartVal('');
      setMode('rate');
      setError('');
    }
  }, [r?.id]);

  if (!r) return null;

  const day = prepDate(r);
  const line = prepLineName(r);
  const sku = r.skuCode || '';
  const b = botSettings(db, week);
  const fillMl = b.products[sku]?.fillMl ?? r.fillMl ?? 62;
  const qty = r.unitsPlanned || 0;
  const litres = r.juiceLitres ?? (qty * fillMl) / 1000;
  const group = prepGroup(week, day, line);
  const prior = group[group.indexOf(r) - 1];
  const settings = prepSettings(db, week);
  const rate = settings.rates[`${line}|${sku}`];
  const shift = prepLineShift(db, week, day, line);
  const base = botChangeover(
    { change: shift.change ?? null, nonvegan: shift.nonvegan ?? null, format: shift.change ?? null },
    prior,
    {
      ...r,
      changeOverride: null,
      claim: b.products[sku]?.claim,
      fillMl,
    }
  );
  const needShiftStart = botMinutes(shift.start) == null;

  const parsedRate = Number(rateVal);
  const previewText =
    parsedRate > 0 && litres > 0
      ? `Equivalent target: ${fmt(parsedRate)} L/h · ${fmt(
          Math.ceil((litres / parsedRate) * 60)
        )} production minutes`
      : '';

  const handleSave = () => {
    setError('');
    try {
      const minutes = Number(durationVal);
      const rateLph = mode === 'duration' ? (litres * 60) / minutes : Number(rateVal);
      if (
        !Number.isFinite(rateLph) ||
        rateLph <= 0 ||
        rateLph > 100000 ||
        (mode === 'duration' && (!Number.isSafeInteger(minutes) || minutes <= 0))
      ) {
        throw Error('Enter a positive L/h rate or whole production minutes.');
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
      const s = clone(prepSettings(db, next));
      s.rates[`${line}|${sku}`] = Math.round(rateLph * 100) / 100;
      next.pressingSettings = s;
      next.events.push({
        recordId: week.id,
        oldValue: rate ?? null,
        newValue: s.rates[`${line}|${sku}`],
        resourceId: line,
        skuCode: sku,
        reason: 'Quick timing resolution — week target L/h',
        timestamp: new Date().toISOString(),
      });

      const old = next.runs.find((x) => x.id === r.id)!;
      const updated = record(next, { ...old, changeOverride: override }, old);
      next.runs = next.runs.map((x) => (x.id === r.id ? updated : x));
      next.events.push({
        recordId: r.id,
        oldValue: old,
        newValue: updated,
        reason: 'Resolve pressing run changeover',
        timestamp: updated.modifiedAt,
      });

      if (needShiftStart) {
        prepSetShift(db, next, day, line, {
          start: startVal,
          end: shift.end || '17:00',
          lead: shift.lead ?? null,
        });
      }
      prepRecalculate(db, next);
      const resolved = next.runs.find((x) => x.id === r.id)!;
      const ok = Boolean(resolved.startAt && resolved.finishAt);
      onSaved(
        next,
        ok
          ? 'Timing resolved. Matching pressing and bottling runs recalculated.'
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
    <AppDialog open={!!r} title="Resolve pressing timing" onClose={onClose}>
      <p>
        <strong>{sku}</strong> · {fmt(qty)} btl ({fmt(litres)} L) · {line} · {day}
      </p>
      <p className="warn">{r.planningWarning || 'Timing unresolved'}</p>
      <p>
        Enter target L/h or estimated production minutes (excluding breaks and changeovers). This
        saves for {line} and {sku} in this week and recalculates open runs.
      </p>
      <div className="formgrid">
        <label>
          Target L/h
          <input
            type="number"
            min={0.1}
            step="any"
            value={rateVal}
            onChange={(e) => {
              const val = e.target.value;
              setMode('rate');
              setRateVal(val);
              const n = Number(val);
              setDurationVal(n > 0 && litres > 0 ? String(Math.ceil((litres / n) * 60)) : '');
            }}
          />
        </label>
        <label>
          Production minutes
          <input
            type="number"
            min={1}
            step={1}
            placeholder="e.g. 90"
            value={durationVal}
            onChange={(e) => {
              const val = e.target.value;
              setMode('duration');
              setDurationVal(val);
              const n = Number(val);
              setRateVal(
                n > 0 && litres > 0 ? String(Math.round(((litres * 60) / n) * 100) / 100) : ''
              );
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

export function PressCloseDayDialog({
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
  const rs = day ? week.runs.filter((r) => r.department === 'Prep' && prepDate(r) === day) : [];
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
    `${prepLineName(r)} / ${r.skuCode || ''}`,
    fmt(r.unitsPlanned),
    <input
      key={`act-${r.id}`}
      type="number"
      min={0}
      step={1}
      data-actual={i}
      placeholder="Required"
      aria-label={`Actual bottle equivalents ${i + 1}`}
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
      prepCloseDay(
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
    <AppDialog open={!!day} title={`Close pressing day · ${day}`} onClose={onClose}>
      <p>
        Enter actual bottle equivalents completed for every Cutting Line and Press run (zero if
        none). Actual finish is optional; closing locks the original plan.
      </p>
      <DataTable
        headers={['Machine / SKU', 'Planned btl', 'Actual btl eq.', 'Actual finish']}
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

export function PressCarryoverDialog({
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
  const item = runId ? prepCarryQueue(week).find((x) => x.run.id === runId) || null : null;
  const days = item
    ? bottlingDays(week).filter((d) => d > prepDate(item.run) && !prepClosed(week, d))
    : [];
  const lines = Object.keys(prepSettings(db, week).lines);

  const [day, setDay] = useState(days[0] || '');
  const [line, setLine] = useState(item ? prepLineName(item.run) : lines[0] || 'Press');
  const [error, setError] = useState('');

  useEffect(() => {
    if (item) {
      const availableDays = bottlingDays(week).filter(
        (d) => d > prepDate(item.run) && !prepClosed(week, d)
      );
      setDay(availableDays[0] || '');
      setLine(prepLineName(item.run));
      setError('');
    }
  }, [runId]);

  if (!item) return null;

  const handleConfirm = () => {
    setError('');
    try {
      const next = clone(week);
      prepCarrySchedule(db, next, item.run.id, day, line);
      onSaved(next);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <AppDialog open={!!item} title="Reschedule pressing carryover" onClose={onClose}>
      <p>
        {item.run.skuCode} · {fmt(item.quantity)} bottle equivalents on{' '}
        {prepLineName(item.run)}. Adds to the end of the chosen day.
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
          Machine / line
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
