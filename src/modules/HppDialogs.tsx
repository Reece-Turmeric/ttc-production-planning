import React, { useEffect, useState } from 'react';
import { AppDialog } from '../components/ModalDialog';
import {
  HPP_DAY,
  HPP_MIN,
  HPP_SCADA_SEED,
  HPP_SIZES,
  hppFormatDate,
  hppFormatDuration,
  hppFormatInt,
  hppFormatShortTime,
  hppFormatStamp,
  hppWeekStart,
  parseHppTimeValue,
  type HppBottlingRun,
  type HppDolav,
  type HppOmittedRun,
} from '../domain/hpp';
import type {
  HppClaimKind,
  HppConfigSnapshot,
  HppLoadMode,
  HppOrderMode,
  HppPlannedBlock,
  HppShiftWindow,
  HppSize,
  HppTransferMode,
} from '../domain/types';

const DAY_NAMES: Record<number, string> = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
  0: 'Sun',
};

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export function PastePlanDialog({
  open,
  initialText,
  onBuild,
  onLoadExample,
  onClose,
}: {
  open: boolean;
  initialText: string;
  onBuild: (text: string) => void;
  onLoadExample: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initialText);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setText(initialText);
      setError('');
    }
  }, [open, initialText]);

  return (
    <AppDialog open={open} title="Paste the weekly bottling plan" onClose={onClose} className="hpp-modal">
      <p className="muted">
        On the dated worksheet, copy columns A to P from the top through the last planned day.
        Include the weekday rows and their dates in column E. Paste below and select Build plan.
      </p>
      <textarea
        className="hpp-paste-area"
        aria-label="Bottling plan pasted from Excel"
        spellCheck={false}
        placeholder="Paste the Excel cells here"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="hpp-row">
        <button
          type="button"
          className="primary"
          onClick={() => {
            try {
              setError('');
              onBuild(text);
              onClose();
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          }}
        >
          Build plan
        </button>
        <button
          type="button"
          onClick={() => {
            setText(HPP_SCADA_SEED.examplePaste);
            try {
              setError('');
              onLoadExample();
              onClose();
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          }}
        >
          Load 14 Dec example
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      {error ? (
        <div className="warn hpp-modal-warn" role="alert">
          {error}
        </div>
      ) : null}
    </AppDialog>
  );
}

export function ScadaSettingsDialog({
  open,
  settings,
  blocks,
  onApply,
  onClose,
}: {
  open: boolean;
  settings: HppConfigSnapshot;
  blocks: HppPlannedBlock[];
  onApply: (next: HppConfigSnapshot) => void;
  onClose: () => void;
}) {
  const [transferMode, setTransferMode] = useState<HppTransferMode>(settings.transferMode);
  const [group, setGroup] = useState(String(settings.group));
  const [lag, setLag] = useState(String(settings.lag));
  const [shiftStart, setShiftStart] = useState(hppFormatShortTime(settings.shiftStart * HPP_MIN));
  const [shiftEnd, setShiftEnd] = useState(hppFormatShortTime(settings.shiftEnd * HPP_MIN));
  const [startupMin, setStartupMin] = useState(String(settings.startupMin ?? 60));
  const [endCleanMin, setEndCleanMin] = useState(String(settings.endCleanMin ?? 120));
  const [perCycle, setPerCycle] = useState(String(settings.perCycle));
  const [pace, setPace] = useState(String(settings.pace));
  const [clean, setClean] = useState(String(settings.clean));
  const [loadMode, setLoadMode] = useState<HppLoadMode>(settings.loadMode);
  const [mixWait, setMixWait] = useState(String(settings.mixWait));
  const [days, setDays] = useState<number[]>(settings.days);
  const [caps, setCaps] = useState<Record<HppSize, string>>({
    60: String(settings.cap[60]),
    250: String(settings.cap[250]),
    420: String(settings.cap[420]),
    750: String(settings.cap[750]),
  });
  const [baskets, setBaskets] = useState<Record<HppSize, string>>({
    60: String(settings.basket[60]),
    250: String(settings.basket[250]),
    420: String(settings.basket[420]),
    750: String(settings.basket[750]),
  });
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setTransferMode(settings.transferMode);
      setGroup(String(settings.group));
      setLag(String(settings.lag));
      setShiftStart(hppFormatShortTime(settings.shiftStart * HPP_MIN));
      setShiftEnd(hppFormatShortTime(settings.shiftEnd * HPP_MIN));
      setStartupMin(String(settings.startupMin ?? 60));
      setEndCleanMin(String(settings.endCleanMin ?? 120));
      setPerCycle(String(settings.perCycle));
      setPace(String(settings.pace));
      setClean(String(settings.clean));
      setLoadMode(settings.loadMode);
      setMixWait(String(settings.mixWait));
      setDays([...settings.days]);
      setCaps({
        60: String(settings.cap[60]),
        250: String(settings.cap[250]),
        420: String(settings.cap[420]),
        750: String(settings.cap[750]),
      });
      setBaskets({
        60: String(settings.basket[60]),
        250: String(settings.basket[250]),
        420: String(settings.basket[420]),
        750: String(settings.basket[750]),
      });
      setError('');
    }
  }, [open, settings]);

  const toggleDay = (d: number) => {
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  };

  const handleSave = () => {
    try {
      const readInt = (raw: string, label: string, min: number, max: number): number => {
        const val = Number(raw);
        if (!raw.trim() || !Number.isInteger(val) || val < min || val > max) {
          throw Error(`${label} must be a whole number from ${min} to ${max}.`);
        }
        return val;
      };
      const startMin = parseHppTimeValue(shiftStart);
      const endMin = parseHppTimeValue(shiftEnd);
      if (startMin === null || endMin === null || endMin <= startMin) {
        throw Error('Enter a same-day HPP start and finish time.');
      }

      const nextCap = {
        60: readInt(caps[60], '60 ml bottles per dolav', 1, 100000),
        250: readInt(caps[250], '250 ml bottles per dolav', 1, 100000),
        420: readInt(caps[420], '420 ml bottles per dolav', 1, 100000),
        750: readInt(caps[750], '750 ml bottles per dolav', 1, 100000),
      };
      const nextBasket = {
        60: readInt(baskets[60], '60 ml bottles per basket', 1, 100000),
        250: readInt(baskets[250], '250 ml bottles per basket', 1, 100000),
        420: readInt(baskets[420], '420 ml bottles per basket', 1, 100000),
        750: readInt(baskets[750], '750 ml bottles per basket', 1, 100000),
      };

      onApply({
        ...settings,
        cap: nextCap,
        basket: nextBasket,
        transferMode,
        group: readInt(group, 'Dolavs per transfer group', 1, 100),
        lag: readInt(lag, 'Time from release to HPP', 0, 1440),
        shiftStart: startMin,
        shiftEnd: endMin,
        startupMin: readInt(startupMin, 'Shift start-up minutes', 0, 480),
        endCleanMin: readInt(endCleanMin, 'End-of-shift cleaning minutes', 0, 480),
        perCycle: readInt(perCycle, 'Baskets per cycle', 1, 5),
        pace: readInt(pace, 'Cycle start-to-start seconds', 1, 3600),
        clean: readInt(clean, 'Non-vegan CIP clean minutes', 0, 480),
        loadMode,
        mixWait: readInt(mixWait, 'Max gap between mixed arrivals', 0, 1440),
        days,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <AppDialog
      open={open}
      title="SCADA settings & machine stops"
      onClose={onClose}
      className="hpp-modal hpp-modal-wide"
    >
      <p className="muted">Set transfer rules, cycle assumptions and planned stops.</p>
      <div className="hpp-settings-grid">
        <label>
          Dolav release
          <select value={transferMode} onChange={(e) => setTransferMode(e.target.value as HppTransferMode)}>
            <option value="each">Each dolav when ready</option>
            <option value="group">Groups within each run</option>
            <option value="run">End of bottling run</option>
          </select>
        </label>
        <label>
          Dolavs per transfer group
          <input type="number" min={1} step={1} value={group} onChange={(e) => setGroup(e.target.value)} />
        </label>
        <label>
          Time from release to HPP (min)
          <input type="number" min={0} step={1} value={lag} onChange={(e) => setLag(e.target.value)} />
        </label>
        <label>
          Default HPP start
          <input type="time" value={shiftStart} onChange={(e) => setShiftStart(e.target.value)} />
        </label>
        <label>
          Default HPP finish
          <input type="time" value={shiftEnd} onChange={(e) => setShiftEnd(e.target.value)} />
        </label>
        <label>
          Shift start-up (min)
          <input type="number" min={0} max={480} step={15} value={startupMin} onChange={(e) => setStartupMin(e.target.value)} />
        </label>
        <label>
          End-of-shift cleaning window (min)
          <input type="number" min={0} max={480} step={15} value={endCleanMin} onChange={(e) => setEndCleanMin(e.target.value)} />
        </label>
        <label>
          Baskets per cycle
          <input
            type="number"
            min={1}
            max={5}
            step={1}
            value={perCycle}
            onChange={(e) => setPerCycle(e.target.value)}
          />
        </label>
        <label>
          Cycle start-to-start (seconds)
          <input type="number" min={1} step={1} value={pace} onChange={(e) => setPace(e.target.value)} />
        </label>
        <label>
          Non-vegan CIP block (min, no carryover)
          <input type="number" min={0} max={480} step={15} value={clean} onChange={(e) => setClean(e.target.value)} />
        </label>
        <label>
          Cycle loading
          <select value={loadMode} onChange={(e) => setLoadMode(e.target.value as HppLoadMode)}>
            <option value="mixed">Share spare baskets across vegan SKUs</option>
            <option value="run">Combine baskets within a plan row</option>
            <option value="dolav">Keep each dolav separate</option>
          </select>
        </label>
        <label>
          Max gap between mixed arrivals (min)
          <input
            type="number"
            min={0}
            max={1440}
            step={1}
            value={mixWait}
            onChange={(e) => setMixWait(e.target.value)}
          />
        </label>
      </div>

      <div className="hpp-day-checks" aria-label="Default HPP operating days">
        {WEEKDAY_ORDER.map((d) => (
          <label key={d} className="inline">
            <input type="checkbox" checked={days.includes(d)} onChange={() => toggleDay(d)} />
            {DAY_NAMES[d]}
          </label>
        ))}
      </div>

      <div className="hpp-drawer-stops">
        <h3>Planned breaks &amp; cleans</h3>
        <p className="muted">Add or remove blocks under Daily Flow. They appear here automatically.</p>
        <div className="hpp-block-chips">
          {blocks.length ? (
            blocks.map((b, i) => (
              <span key={i} className={`hpp-block-chip ${b.type}`}>
                {b.type === 'clean' ? 'Clean' : 'Break'}{' '}
                {hppFormatShortTime(b.start * HPP_MIN)}–{hppFormatShortTime(b.end * HPP_MIN)} ·{' '}
                {b.day === null ? 'Daily' : hppFormatDate(b.day)}
              </span>
            ))
          ) : (
            <p className="muted">No planned breaks or cleans.</p>
          )}
        </div>
      </div>

      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Size</th>
              <th>Bottles per dolav</th>
              <th>Bottles per basket</th>
              <th>SCADA inferred dolavs</th>
              <th>SCADA bottles per dolav</th>
              <th>SCADA bottles per basket</th>
            </tr>
          </thead>
          <tbody>
            {HPP_SIZES.map((size) => {
              const stat = HPP_SCADA_SEED.stats[size];
              return (
                <tr key={size}>
                  <td>{size} ml</td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      aria-label={`${size} ml bottles per dolav`}
                      value={caps[size]}
                      onChange={(e) => setCaps((prev) => ({ ...prev, [size]: e.target.value }))}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      aria-label={`${size} ml bottles per basket`}
                      value={baskets[size]}
                      onChange={(e) => setBaskets((prev) => ({ ...prev, [size]: e.target.value }))}
                    />
                  </td>
                  <td>{stat.groups}</td>
                  <td>{stat.dolav}</td>
                  <td>{stat.ratio}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="muted hpp-basis-note">{HPP_SCADA_SEED.basisText}</p>

      {error ? (
        <div className="warn" role="alert">
          {error}
        </div>
      ) : null}

      <div className="bot-dialog-actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
        <button type="button" className="primary" onClick={handleSave}>
          Apply settings
        </button>
      </div>
    </AppDialog>
  );
}

export function WhatIfHoursDialog({
  open,
  day,
  currentShift,
  previewWindow,
  onReset,
  onApplyWhatIf,
  onCommitHours,
  onClose,
}: {
  open: boolean;
  day: number;
  currentShift: HppShiftWindow;
  previewWindow: { scope: 'day' | 'week'; shift: HppShiftWindow; dates: number[] } | null;
  onReset: () => void;
  onApplyWhatIf: (next: { scope: 'day' | 'week'; shift: HppShiftWindow; dates: number[] }) => void;
  onCommitHours: (next: { scope: 'day' | 'week'; shift: HppShiftWindow; dates: number[] }) => void;
  onClose: () => void;
}) {
  const [openStr, setOpenStr] = useState('11:00');
  const [closeStr, setCloseStr] = useState('19:30');
  const [scope, setScope] = useState<'day' | 'week'>('day');

  useEffect(() => {
    if (open) {
      const activeShift = previewWindow?.dates.includes(day) ? previewWindow.shift : currentShift;
      setOpenStr(hppFormatShortTime(activeShift.start * HPP_MIN));
      setCloseStr(hppFormatShortTime(activeShift.end * HPP_MIN));
      setScope(previewWindow?.dates.includes(day) ? previewWindow.scope : 'day');
    }
  }, [open, day, currentShift, previewWindow]);

  const startMin = parseHppTimeValue(openStr);
  const endMin = parseHppTimeValue(closeStr);
  const validShift: HppShiftWindow | null =
    startMin !== null && endMin !== null && endMin > startMin
      ? {
          start: startMin,
          end: endMin,
          startupMin: currentShift.startupMin,
          endCleanMin: currentShift.endCleanMin,
        }
      : null;

  const durationLabel = (() => {
    if (!validShift) return 'Finish must be later than open.';
    const startup = validShift.startupMin ?? 60;
    const endClean = validShift.endCleanMin ?? 120;
    const grossMin = validShift.end - validShift.start;
    const netMin = Math.max(0, grossMin - startup - endClean);
    return `${hppFormatDuration(grossMin * 60)} shift · ${hppFormatDuration(netMin * 60)} net after ${startup}m start-up & ${endClean}m end clean`;
  })();

  const buildNext = () => {
    if (!validShift) return null;
    const monday = hppWeekStart(day);
    const dates = scope === 'week' ? Array.from({ length: 5 }, (_, i) => monday + i * HPP_DAY) : [day];
    return { scope, shift: validShift, dates };
  };

  return (
    <AppDialog open={open} title="What-if HPP hours" onClose={onClose} className="hpp-modal">
      <p className="muted">
        {hppFormatDate(day)} · Weekday scope covers Monday to Friday of this week.
      </p>
      <div className="hpp-row hpp-whatif-presets">
        <button type="button" onClick={() => setOpenStr('08:00')}>
          Start 08:00
        </button>
        <button type="button" onClick={() => setOpenStr('09:00')}>
          Start 09:00
        </button>
        <button type="button" onClick={() => setCloseStr('17:30')}>
          Finish 17:30
        </button>
        <button type="button" onClick={() => setCloseStr('16:00')}>
          Finish 16:00
        </button>
        <button
          type="button"
          onClick={() => {
            setOpenStr('08:00');
            setCloseStr('21:00');
          }}
        >
          Extended 08:00–21:00
        </button>
      </div>
      <div className="hpp-row hpp-whatif-fields">
        <label>
          What-if open
          <input type="time" value={openStr} onChange={(e) => setOpenStr(e.target.value)} />
        </label>
        <label>
          What-if close
          <input type="time" value={closeStr} onChange={(e) => setCloseStr(e.target.value)} />
        </label>
        <div className="hpp-break-segment" role="group" aria-label="What-if scope">
          <button type="button" aria-pressed={scope === 'day'} onClick={() => setScope('day')}>
            This day
          </button>
          <button type="button" aria-pressed={scope === 'week'} onClick={() => setScope('week')}>
            All weekdays
          </button>
        </div>
      </div>
      <p className="hpp-summary-pill" aria-live="polite">
        {durationLabel}
      </p>
      <div className="bot-dialog-actions">
        <button
          type="button"
          disabled={!previewWindow}
          onClick={() => {
            onReset();
            onClose();
          }}
        >
          Reset what-if
        </button>
        <button
          type="button"
          disabled={!validShift}
          onClick={() => {
            const next = buildNext();
            if (next) {
              onApplyWhatIf(next);
              onClose();
            }
          }}
        >
          Apply what-if
        </button>
        <button
          type="button"
          className="primary"
          disabled={!validShift}
          onClick={() => {
            const next = buildNext();
            if (next) {
              onCommitHours(next);
              onClose();
            }
          }}
        >
          Commit to saved hours
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </AppDialog>
  );
}

export function CarryoverDialog({
  open,
  day,
  incoming,
  outgoing,
  completed,
  isPreview,
  orderMode,
  onClose,
}: {
  open: boolean;
  day: number;
  incoming: HppDolav[];
  outgoing: HppDolav[];
  completed: Map<string, number>;
  isPreview: boolean;
  orderMode: HppOrderMode;
  onClose: () => void;
}) {
  const rows = new Map<HppDolav, string>(incoming.map((d) => [d, 'Carried in']));
  for (const d of outgoing) {
    rows.set(d, rows.has(d) ? 'Carried in & out' : 'Carried out');
  }

  return (
    <AppDialog
      open={open}
      title={`${hppFormatDate(day)} · Dolav carryover`}
      onClose={onClose}
      className="hpp-modal hpp-modal-wide"
    >
      <p className="muted">
        {isPreview
          ? 'What-if hours preview. '
          : orderMode === 'manual'
            ? 'Arrival-order forecast. '
            : 'Scheduled plan. '}
        {incoming.length} carried in from earlier dates and {outgoing.length} still open at midnight.
        A dolav stays open until all its baskets finish.
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Carryover</th>
              <th>Dolav</th>
              <th>SKU</th>
              <th>Batch</th>
              <th>HPP arrival</th>
              <th>Bottles in dolav</th>
              <th>Forecast completion</th>
            </tr>
          </thead>
          <tbody>
            {[...rows.entries()].map(([d, label]) => (
              <tr key={d.id}>
                <td>{label}</td>
                <td>{d.id}</td>
                <td>{d.run.sku}</td>
                <td>{d.run.batch || '—'}</td>
                <td>{hppFormatStamp(d.arrival)}</td>
                <td>{hppFormatInt(d.qty)}</td>
                <td>
                  {completed.has(d.id)
                    ? hppFormatStamp(completed.get(d.id) ?? null)
                    : d.run.kind === 'unknown'
                      ? 'Check claim'
                      : 'Awaiting a slot'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="bot-dialog-actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </AppDialog>
  );
}

export function ResolveClaimsDialog({
  open,
  unresolvedRuns,
  onApply,
  onClose,
}: {
  open: boolean;
  unresolvedRuns: HppBottlingRun[];
  onApply: (updates: Map<number, HppClaimKind>) => void;
  onClose: () => void;
}) {
  const [picks, setPicks] = useState<Map<number, HppClaimKind>>(new Map());

  useEffect(() => {
    if (open) {
      setPicks(new Map(unresolvedRuns.map((r) => [r.row, r.kind])));
    }
  }, [open, unresolvedRuns]);

  const resolvedCount = [...picks.values()].filter((k) => k !== 'unknown').length;

  return (
    <AppDialog
      open={open}
      title="Resolve product claims"
      onClose={onClose}
      className="hpp-modal hpp-modal-wide"
    >
      <p className="muted">
        Set the claim for each run you can confirm. Any run left as Check claim stays pending.
      </p>
      {unresolvedRuns.length ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Bottling day</th>
                <th>Line</th>
                <th>SKU</th>
                <th>Batch</th>
                <th>Bottles</th>
                <th>Planning claim</th>
              </tr>
            </thead>
            <tbody>
              {unresolvedRuns.map((run) => (
                <tr key={run.row}>
                  <td>{hppFormatDate(run.day)}</td>
                  <td>{run.line}</td>
                  <td>{run.sku}</td>
                  <td>{run.batch || '—'}</td>
                  <td>{hppFormatInt(run.qty)}</td>
                  <td>
                    <select
                      aria-label={`Planning claim for ${run.sku} (row ${run.row})`}
                      value={picks.get(run.row) ?? 'unknown'}
                      onChange={(e) => {
                        const next = new Map(picks);
                        next.set(run.row, e.target.value as HppClaimKind);
                        setPicks(next);
                      }}
                    >
                      <option value="unknown">Check claim</option>
                      <option value="vegan">Vegan</option>
                      <option value="nonvegan">Non-vegan</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No claims to check.</p>
      )}
      <div className="bot-dialog-actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="primary"
          disabled={resolvedCount === 0}
          onClick={() => {
            onApply(picks);
            onClose();
          }}
        >
          Apply claims
        </button>
      </div>
    </AppDialog>
  );
}

export function MissingBpmDialog({
  open,
  missingRows,
  onApply,
  onClose,
}: {
  open: boolean;
  missingRows: HppOmittedRun[];
  onApply: (updates: Map<number, number>) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Map<number, string>>(new Map());
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setValues(new Map(missingRows.map((r) => [r.row, ''])));
      setError('');
    }
  }, [open, missingRows]);

  return (
    <AppDialog open={open} title="Enter missing Target BPM" onClose={onClose} className="hpp-modal">
      <p className="muted">
        These runs are excluded from the forecast until you enter a speed. Your entries are saved with
        the weekly plan.
      </p>
      <div className="hpp-settings-grid">
        {missingRows.map((run) => (
          <label key={run.row}>
            {run.day !== null ? `${hppFormatDate(run.day)} · ` : ''}
            {run.line} · {run.sku} · {hppFormatInt(run.qty)} bottles
            <input
              type="number"
              min={0.1}
              step="any"
              placeholder="Target BPM"
              value={values.get(run.row) ?? ''}
              onChange={(e) => {
                const next = new Map(values);
                next.set(run.row, e.target.value);
                setValues(next);
              }}
            />
          </label>
        ))}
      </div>
      {error ? (
        <p className="warn" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bot-dialog-actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            const parsed = new Map<number, number>();
            for (const [row, raw] of values) {
              if (!raw.trim()) continue;
              const num = Number(raw);
              if (!Number.isFinite(num) || num <= 0) {
                setError('Enter a positive Target BPM for each run you want to include.');
                return;
              }
              parsed.set(row, num);
            }
            if (!parsed.size) {
              setError('Enter a positive Target BPM for each run you want to include.');
              return;
            }
            onApply(parsed);
            onClose();
          }}
        >
          Apply BPM and recalculate
        </button>
      </div>
    </AppDialog>
  );
}

export function PrioritySkusDialog({
  open,
  allSkus,
  selectedSkus,
  onApply,
  onClose,
}: {
  open: boolean;
  allSkus: string[];
  selectedSkus: string[];
  onApply: (skus: string[]) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(selectedSkus);

  useEffect(() => {
    if (open) {
      setSelected(selectedSkus);
    }
  }, [open, selectedSkus]);

  const toggle = (sku: string) => {
    setSelected((prev) => (prev.includes(sku) ? prev.filter((s) => s !== sku) : [...prev, sku]));
  };

  return (
    <AppDialog open={open} title="Priority SKUs" onClose={onClose} className="hpp-modal">
      <p className="muted">
        Select the SKUs to prioritise. Each selection gets equal priority when ready for an eligible
        cycle.
      </p>
      <div className="hpp-priority-sku-list">
        {allSkus.map((sku) => (
          <label key={sku} className="inline hpp-priority-sku-choice">
            <input type="checkbox" checked={selected.includes(sku)} onChange={() => toggle(sku)} />
            {sku}
          </label>
        ))}
      </div>
      <div className="bot-dialog-actions">
        <button type="button" onClick={() => setSelected([])}>
          Clear all
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            onApply(selected);
            onClose();
          }}
        >
          Apply priorities
        </button>
      </div>
    </AppDialog>
  );
}

export function PlanChecksDialog({
  open,
  notes,
  onClose,
}: {
  open: boolean;
  notes: string[];
  onClose: () => void;
}) {
  return (
    <AppDialog open={open} title="Plan checks" onClose={onClose} className="hpp-modal">
      <ul>
        {notes.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
      <div className="bot-dialog-actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </AppDialog>
  );
}
