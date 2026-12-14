import React, { useMemo, useRef, useState } from 'react';
import { Panel, DataTable } from '../components/Shared';
import { readSpreadsheetFile, type SheetData } from '../domain/ingredientSheet';
import {
  applyStockCount,
  buildStockCount,
  detectStockCount,
  resolveStockUnit,
  STOCK_IMPORT_SOURCE,
} from '../domain/stockCount';
import { materialConfig, openingSnapshot, midWeekCounts, dateShift } from '../domain/materials';
import type { PlanningDatabase, PlanningWeek } from '../domain/types';
import { uid } from '../domain/utils';
import { loadUnitPrefs, saveUnitPrefs, UNIT_OPTIONS } from './unitPrefs';

type Props = { db: PlanningDatabase; week: PlanningWeek; onSave: (w: PlanningWeek) => void };

const fmtDate = (d: string) =>
  new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function StockCountImport({ db, week, onSave }: Props) {
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<SheetData[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [dateOverride, setDateOverride] = useState('');
  const [complete, setComplete] = useState(true);
  const [units, setUnits] = useState<Record<string, string>>(loadUnitPrefs);
  const input = useRef<HTMLInputElement>(null);

  const config = materialConfig(db, week);
  const sheet = sheets[sheetIdx];
  const layout = useMemo(() => (sheet ? detectStockCount(sheet.rows) : null), [sheet]);
  const unitInfo = (code: string, sheetUnit = '') =>
    resolveStockUnit(code, { saved: units, settings: config.materials, week, sheetUnit });
  const built = useMemo(
    () =>
      sheet && layout
        ? buildStockCount(sheet.rows, layout, (code, su) => unitInfo(code, su).unit, { countedAt: dateOverride || null })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sheet, layout, units, dateOverride, week, config],
  );

  const current = openingSnapshot(week);
  const recounts = midWeekCounts(week);

  const load = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setDone('');
    setBusy(true);
    try {
      const all = (await readSpreadsheetFile(file)).filter((s) => s.rows.some((r) => r.some((c) => c)));
      if (!all.length) throw Error('The file has no data');
      const first = all.findIndex((s) => detectStockCount(s.rows));
      if (first < 0) throw Error('Could not find a header row with a product code and a quantity column.');
      setFileName(file.name);
      setSheets(all);
      setSheetIdx(first);
      setDateOverride('');
    } catch (e) {
      setSheets([]);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setSheets([]);
    setFileName('');
    if (input.current) input.current.value = '';
  };

  const countedAt = built?.countedAt ?? null;
  const sunday = dateShift(week.mondayDate, 6);
  const midWeek = !!countedAt && countedAt > week.mondayDate && countedAt <= sunday;
  const afterWeek = !!countedAt && countedAt > sunday;

  const doImport = () => {
    if (!built || !countedAt || !built.lines.length || !sheet) return;
    const same = week.snapshots.some((s) => s.importType === STOCK_IMPORT_SOURCE && s.countedAt === countedAt);
    const msg = `${same ? 'Replace the earlier stock import' : 'Save a stock count'} for ${fmtDate(countedAt)} with ${built.lines.length} batch lines from ${fileName}?`;
    if (!window.confirm(msg)) return;
    onSave(applyStockCount(week, { lines: built.lines, countedAt }, { importId: uid(), fileName, sheet: sheet.name, complete }));
    setDone(`Stock count for ${fmtDate(countedAt)} saved: ${built.lines.length} batch lines, ${built.materials.length} materials.`);
    reset();
  };

  return (
    <Panel title="Stock on site" className="ingredient-import">
      {!sheets.length && (
        <>
          <div
            className={`drop-zone${dragging ? ' dragging' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => input.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void load(e.dataTransfer.files[0]);
            }}
          >
            <strong>{busy ? 'Reading file…' : 'Drag the stock count sheet here'}</strong>
            <span>or click to choose a file · .xlsx, .xlsm or .csv</span>
          </div>
          <input ref={input} type="file" accept=".xlsx,.xlsm,.csv,.tsv,.txt" hidden onChange={(e) => void load(e.target.files?.[0])} />
          {error && <p className="warn">{error}</p>}
          {done && <p className="good">{done}</p>}
          <p>
            {current
              ? `Opening stock for this week comes from the count on ${fmtDate(current.countedAt)} (${current.source}, ${current.lines.length} lines${current.completenessStatus === 'Confirmed' ? ', full count' : ', not confirmed as complete'}).`
              : 'No stock count on or before Monday yet, so opening stock shows as Unknown.'}
            {recounts.length
              ? ` Mid-week ${recounts.length > 1 ? 'counts' : 'count'} in use from ${recounts.map((r) => fmtDate(r.countedAt)).join(', ')}.`
              : ' Use this for a mid-week recount: the daily balance restarts from it on its count date.'}
          </p>
        </>
      )}

      {sheet && layout && built && (
        <div className="entry">
          <p>
            <strong>{fileName}</strong> — {built.lines.length} batch lines, {built.materials.length} materials
            {built.skipped.length ? `, ${built.skipped.length} rows skipped` : ''}.
          </p>
          <div className="formgrid">
            {sheets.length > 1 && (
              <label>
                Sheet
                <select value={sheetIdx} onChange={(e) => setSheetIdx(Number(e.target.value))}>
                  {sheets.map((s, i) => (
                    <option key={i} value={i}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Count date
              <input
                type="date"
                value={dateOverride || built.countDates[built.countDates.length - 1] || ''}
                onChange={(e) => setDateOverride(e.target.value)}
              />
            </label>
            <label className="inline">
              <input type="checkbox" checked={complete} onChange={(e) => setComplete(e.target.checked)} /> This is a full
              count of everything on site
            </label>
          </div>
          {!complete && (
            <p className="warn">Opening stock stays Unknown until a count is confirmed as complete.</p>
          )}
          {midWeek && complete && (
            <p className="good">
              Mid-week count: from {fmtDate(countedAt!)} the daily balance restarts from this count (taken as counted at
              the start of that day). Earlier days keep using the Monday count.
            </p>
          )}
          {afterWeek && (
            <p className="warn">
              The count date is after this week, so it won't change this week's balances. Switch to that week to use it.
            </p>
          )}
          {built.warnings.map((w) => (
            <p key={w} className="warn">
              {w}
            </p>
          ))}
          {built.expired.length > 0 && (
            <DataTable
              headers={['Expired batch', 'Material', 'Expiry', 'Quantity']}
              rows={built.expired.map((l) => [l.batch || '—', l.materialCode, l.bestBefore || '—', `${l.quantity.toLocaleString('en-GB')} ${l.unit}`])}
            />
          )}
          <details open={built.materials.some((m) => unitInfo(m.code).source === 'Default rule' && m.unit === 'kg' && m.quantity >= 2000)}>
            <summary>Check units ({built.materials.length} materials)</summary>
            <p>
              The sheet has no unit column. Units are matched to this week's imported ingredients where possible so stock
              and requirements line up. Changes are shared with the ingredient import and remembered in this browser.
            </p>
            <DataTable
              headers={['Material', 'Total counted', 'Unit', 'Unit from']}
              rows={built.materials.map((m) => {
                const info = unitInfo(m.code);
                return [
                  m.code,
                  {
                    content: m.quantity.toLocaleString('en-GB'),
                    className: info.source === 'Default rule' && m.unit === 'kg' && m.quantity >= 2000 ? 'warn' : '',
                  },
                  <select
                    value={info.unit}
                    onChange={(e) => {
                      const next = { ...units, [m.code]: e.target.value };
                      setUnits(next);
                      saveUnitPrefs(next);
                    }}
                  >
                    {[...new Set([info.unit, ...UNIT_OPTIONS])].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>,
                  info.source,
                ];
              })}
            />
          </details>
          <DataTable
            headers={['Material', 'Batch', 'Expiry', 'Quantity', 'Unit', 'Status']}
            rows={built.lines.slice(0, 25).map((l) => [
              l.materialCode,
              l.batch || '—',
              l.bestBefore || '—',
              l.quantity.toLocaleString('en-GB'),
              l.unit,
              l.eligibility === 'Eligible' ? 'Usable' : <span className="warn">Expired</span>,
            ])}
          />
          {built.lines.length > 25 && <p>…and {built.lines.length - 25} more lines.</p>}
          {built.skipped.length > 0 && (
            <details>
              <summary>{built.skipped.length} skipped rows</summary>
              <DataTable headers={['Sheet row', 'Reason']} rows={built.skipped.slice(0, 100).map((s) => [s.row, s.reason])} />
            </details>
          )}
          <button type="button" className="primary" disabled={!countedAt || !built.lines.length} onClick={doImport}>
            Save stock count ({built.lines.length} lines)
          </button>{' '}
          <button type="button" onClick={reset}>
            Cancel
          </button>
        </div>
      )}
    </Panel>
  );
}
