import React, { useMemo, useRef, useState } from 'react';
import { Panel, DataTable } from '../components/Shared';
import {
  applyIngredientSheet,
  buildIngredientLines,
  guessHeaderRow,
  guessMapping,
  readSpreadsheetFile,
  removeIngredientSheetLines,
  detectUnleashedProduction,
  buildUnleashedLines,
  unleashedUnit,
  groupCode,
  SHEET_IMPORT_TYPE,
  type IngredientMapping,
  type SheetData,
} from '../domain/ingredientSheet';
import { requirements, materialConfig } from '../domain/materials';
import type { PlanningDatabase, PlanningWeek } from '../domain/types';
import { uid } from '../domain/utils';

type Props = { db: PlanningDatabase; week: PlanningWeek; onSave: (w: PlanningWeek) => void };

const UNIT_KEY = 'ttc-unleashed-unit-overrides';
const loadUnits = (): Record<string, string> => {
  try {
    const v = JSON.parse(localStorage.getItem(UNIT_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};
const saveUnits = (u: Record<string, string>) => {
  try {
    localStorage.setItem(UNIT_KEY, JSON.stringify(u));
  } catch {
    /* storage unavailable: overrides last for this session only */
  }
};
const UNIT_OPTIONS = ['kg', 'g', 'L', 'mL', 'each'];

/** Flags a "kg" material whose week total looks like it is really in grams. */
const largeKg = (lines: { materialCode: string; quantity: number }[], code: string) =>
  lines.filter((l) => l.materialCode === code).some((l) => l.quantity >= 2000);

const colName = (i: number) => {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

export function IngredientSheetImport({ db, week, onSave }: Props) {
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<SheetData[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [headerRow, setHeaderRow] = useState(0);
  const [map, setMap] = useState<IngredientMapping | null>(null);
  const [defaultUnit, setDefaultUnit] = useState('kg');
  const [defaultDate, setDefaultDate] = useState('');
  const [mode, setMode] = useState<'replace' | 'add'>('replace');
  const [manual, setManual] = useState(false);
  const [groups, setGroups] = useState<string[] | null>(null);
  const [units, setUnits] = useState<Record<string, string>>(loadUnits);
  const input = useRef<HTMLInputElement>(null);

  const sheetLines = week.materials.filter((m) => m.importId);
  const lastImport = [...week.imports].reverse().find((x) => x.type === SHEET_IMPORT_TYPE);
  const recipeDemand = requirements(week, materialConfig(db, week)).rows.filter(
    (r) => !week.materials.some((m) => m.id === r.source),
  ).length;

  const sheet = sheets[sheetIdx];
  const width = sheet ? Math.max(0, ...sheet.rows.slice(0, 200).map((r) => r.length)) : 0;
  const headers = sheet
    ? Array.from({ length: width }, (_, i) => (sheet.rows[headerRow]?.[i] || '').trim() || `Column ${colName(i)}`)
    : [];

  const unleashed = useMemo(() => (sheet && !manual ? detectUnleashedProduction(sheet.rows) : null), [sheet, manual]);
  const config = materialConfig(db, week);
  const unitFor = (code: string, description: string, group: string) =>
    units[code] || config.materials.find((m) => m.code === code)?.unit || unleashedUnit(description, group, code);
  const activeGroups = groups ?? unleashed?.groups.map((g) => g.code) ?? [];
  const unleashedBuilt = useMemo(() => {
    if (!sheet || !unleashed) return null;
    const u: Record<string, string> = {};
    for (const m of unleashed.materials) u[m.code] = unitFor(m.code, m.description, m.group);
    return buildUnleashedLines(sheet.rows, unleashed, { groups: activeGroups, units: u }, week);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, unleashed, activeGroups.join(','), units, week, config]);

  const generic = useMemo(
    () =>
      sheet && map
        ? buildIngredientLines(sheet.rows, headerRow, map, { unit: defaultUnit, date: defaultDate || null }, week)
        : null,
    [sheet, map, headerRow, defaultUnit, defaultDate, week],
  );
  const built = unleashed ? unleashedBuilt : generic;

  const pickSheet = (all: SheetData[], idx: number) => {
    const s = all[idx];
    const h = guessHeaderRow(s.rows);
    setSheetIdx(idx);
    setHeaderRow(h);
    setManual(false);
    setGroups(null);
    setMap(guessMapping(s.rows[h] ?? []));
  };

  const load = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setDone('');
    setBusy(true);
    try {
      const all = (await readSpreadsheetFile(file)).filter((s) => s.rows.some((r) => r.some((c) => c)));
      if (!all.length) throw Error('The file has no data');
      setFileName(file.name);
      setSheets(all);
      pickSheet(all, 0);
    } catch (e) {
      setSheets([]);
      setMap(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setSheets([]);
    setMap(null);
    setFileName('');
    if (input.current) input.current.value = '';
  };

  const doImport = () => {
    if (!built || !built.lines.length || !sheet) return;
    const msg =
      mode === 'replace' && sheetLines.length
        ? `Replace the ${sheetLines.length} lines from the previous ingredient sheet with ${built.lines.length} lines from ${fileName}?`
        : `Add ${built.lines.length} ingredient lines from ${fileName} to this week?`;
    if (!window.confirm(msg)) return;
    onSave(applyIngredientSheet(week, built.lines, { importId: uid(), fileName, sheet: sheet.name, mode }));
    setDone(`${built.lines.length} ingredient lines imported from ${fileName}.`);
    reset();
  };

  const colSelect = (key: keyof IngredientMapping, optional: boolean) => (
    <select
      value={map?.[key] ?? ''}
      onChange={(e) => map && setMap({ ...map, [key]: e.target.value === '' ? null : Number(e.target.value) })}
    >
      {optional && <option value="">— Not in sheet —</option>}
      {headers.map((h, i) => (
        <option key={i} value={i}>
          {colName(i)}: {h}
        </option>
      ))}
    </select>
  );

  return (
    <Panel title="Weekly ingredient sheet" className="ingredient-import">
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
            <strong>{busy ? 'Reading file…' : 'Drag the Excel sheet of ingredients for this week here'}</strong>
            <span>or click to choose a file · .xlsx, .xlsm or .csv</span>
          </div>
          <input
            ref={input}
            type="file"
            accept=".xlsx,.xlsm,.csv,.tsv,.txt"
            hidden
            onChange={(e) => void load(e.target.files?.[0])}
          />
          {error && <p className="warn">{error}</p>}
          {done && <p className="good">{done}</p>}
          <p>
            {sheetLines.length
              ? `${sheetLines.length} lines from ${lastImport?.sourceFilename ?? 'an ingredient sheet'}${lastImport ? ` (imported ${lastImport.importedAt.slice(0, 16).replace('T', ' ')})` : ''} are in this week's requirements.`
              : 'No ingredient sheet imported for this week yet.'}{' '}
            Imported lines feed the daily materials plan below and the Pre-prep suggested tasks.
          </p>
          {sheetLines.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm(`Remove all ${sheetLines.length} ingredient sheet lines from this week? Hand-entered requirements are kept.`))
                  onSave(removeIngredientSheetLines(week));
              }}
            >
              Remove imported sheet lines
            </button>
          )}
        </>
      )}

      {sheet && unleashed && built && (
        <div className="entry">
          <p>
            <strong>{fileName}</strong> — Unleashed Production Enquiry: {unleashed.assemblies.length} assemblies,{' '}
            {unleashed.materials.length} materials. Component rows become dated requirements using each row's
            Assemble By date. Finished product rows and Total Cost are not imported.
          </p>
          <div className="formgrid">
            <fieldset className="group-picks">
              <legend>Product groups to include</legend>
              {unleashed.groups.map((g) => (
                <label key={g.code} className="inline">
                  <input
                    type="checkbox"
                    checked={activeGroups.includes(g.code)}
                    onChange={(e) =>
                      setGroups(e.target.checked ? [...activeGroups, g.code] : activeGroups.filter((x) => x !== g.code))
                    }
                  />{' '}
                  {g.name} ({g.rows})
                </label>
              ))}
            </fieldset>
            <label>
              Existing sheet lines
              <select value={mode} onChange={(e) => setMode(e.target.value as 'replace' | 'add')}>
                <option value="replace">Replace previous sheet</option>
                <option value="add">Add to them</option>
              </select>
            </label>
          </div>
          <details open={unleashed.materials.some((m) => !units[m.code] && !config.materials.some((c) => c.code === m.code) && unleashedUnit(m.description, m.group, m.code) === 'kg' && largeKg(unleashedBuilt?.lines ?? [], m.code))}>
            <summary>Check units ({unleashed.materials.filter((m) => activeGroups.includes(groupCode(m.group))).length} materials)</summary>
            <p>
              The export has no unit column. Defaults: confirmed materials (e.g. 02-VITA-MIX → g), description says Gram → g, packaging → each, everything else → kg.
              Changes are remembered in this browser for future imports.
            </p>
            <DataTable
              headers={['Material', 'Description', 'Week total', 'Unit']}
              rows={unleashed.materials
                .filter((m) => activeGroups.includes(groupCode(m.group)))
                .map((m) => {
                  const total = (built.lines ?? []).filter((l) => l.materialCode === m.code).reduce((n, l) => n + l.quantity, 0);
                  const u = unitFor(m.code, m.description, m.group);
                  return [
                    m.code,
                    m.description,
                    { content: total.toLocaleString('en-GB'), className: largeKg(built.lines, m.code) && u === 'kg' ? 'warn' : '' },
                    <select
                      value={u}
                      onChange={(e) => {
                        const next = { ...units, [m.code]: e.target.value };
                        setUnits(next);
                        saveUnits(next);
                      }}
                    >
                      {[...new Set([u, ...UNIT_OPTIONS])].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>,
                  ];
                })}
            />
          </details>
          <p>
            {built.lines.length} requirement lines ready · {built.skipped.length} rows skipped
          </p>
          {built.warnings.map((w) => (
            <p key={w} className="warn">
              {w}
            </p>
          ))}
          {recipeDemand > 0 && (
            <p className="warn">
              This week already has {recipeDemand} requirement lines worked out from recipes and scheduled runs. If the
              export covers the same assemblies they will be counted twice.
            </p>
          )}
          <DataTable
            headers={['Date needed', 'Material', 'Description', 'Quantity', 'Unit', 'Assembly · SKU']}
            rows={built.lines.slice(0, 25).map((l) => [
              l.requiredDate ?? 'Undated',
              l.materialCode,
              l.description || '—',
              l.quantity.toLocaleString('en-GB'),
              l.unit,
              l.reference ?? '—',
            ])}
          />
          {built.lines.length > 25 && <p>…and {built.lines.length - 25} more lines.</p>}
          {built.skipped.length > 0 && (
            <details>
              <summary>{built.skipped.length} skipped rows</summary>
              <DataTable headers={['Sheet row', 'Reason']} rows={built.skipped.slice(0, 100).map((s) => [s.row, s.reason])} />
            </details>
          )}
          <button type="button" className="primary" disabled={!built.lines.length} onClick={doImport}>
            Import {built.lines.length} lines
          </button>{' '}
          <button type="button" onClick={reset}>
            Cancel
          </button>{' '}
          <button type="button" onClick={() => setManual(true)}>
            Map columns by hand instead
          </button>
        </div>
      )}

      {sheet && !unleashed && map && built && (
        <div className="entry">
          <p>
            <strong>{fileName}</strong> — check which columns hold what, then import.
          </p>
          <div className="formgrid">
            {sheets.length > 1 && (
              <label>
                Sheet
                <select value={sheetIdx} onChange={(e) => pickSheet(sheets, Number(e.target.value))}>
                  {sheets.map((s, i) => (
                    <option key={i} value={i}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Header row
              <select
                value={headerRow}
                onChange={(e) => {
                  const h = Number(e.target.value);
                  setHeaderRow(h);
                  setMap(guessMapping(sheet.rows[h] ?? []));
                }}
              >
                {sheet.rows.slice(0, 30).map((r, i) => (
                  <option key={i} value={i}>
                    Row {i + 1}: {r.filter(Boolean).slice(0, 4).join(' | ').slice(0, 60) || '(blank)'}
                  </option>
                ))}
              </select>
            </label>
            <label>Material code {colSelect('code', false)}</label>
            <label>Description {colSelect('description', true)}</label>
            <label>Quantity {colSelect('quantity', false)}</label>
            <label>Unit {colSelect('unit', true)}</label>
            {map.unit === null && (
              <label>
                Unit for every line
                <input value={defaultUnit} onChange={(e) => setDefaultUnit(e.target.value.trim())} />
              </label>
            )}
            <label>Date needed {colSelect('date', true)}</label>
            <label>
              {map.date === null ? 'Date for every line' : 'Date if blank'}
              <input type="date" value={defaultDate} onChange={(e) => setDefaultDate(e.target.value)} />
            </label>
            <label>
              Existing sheet lines
              <select value={mode} onChange={(e) => setMode(e.target.value as 'replace' | 'add')}>
                <option value="replace">Replace previous sheet</option>
                <option value="add">Add to them</option>
              </select>
            </label>
          </div>

          <p>
            {built.lines.length} ingredient lines ready · {built.skipped.length} rows skipped
          </p>
          {built.warnings.map((w) => (
            <p key={w} className="warn">
              {w}
            </p>
          ))}
          {recipeDemand > 0 && (
            <p className="warn">
              This week already has {recipeDemand} requirement lines worked out from recipes and scheduled runs. If the
              sheet covers the same ingredients they will be counted twice.
            </p>
          )}
          <DataTable
            headers={['Material', 'Description', 'Quantity', 'Unit', 'Date needed', 'Sheet rows']}
            rows={built.lines.slice(0, 25).map((l) => [
              l.materialCode,
              l.description || '—',
              l.quantity,
              l.unit,
              l.requiredDate ?? 'Undated',
              l.sourceRows.join(', '),
            ])}
          />
          {built.lines.length > 25 && <p>…and {built.lines.length - 25} more lines.</p>}
          {built.skipped.length > 0 && (
            <details>
              <summary>{built.skipped.length} skipped rows</summary>
              <DataTable
                headers={['Sheet row', 'Reason']}
                rows={built.skipped.slice(0, 100).map((s) => [s.row, s.reason])}
              />
            </details>
          )}
          <button type="button" className="primary" disabled={!built.lines.length} onClick={doImport}>
            Import {built.lines.length} lines
          </button>{' '}
          <button type="button" onClick={reset}>
            Cancel
          </button>
        </div>
      )}
    </Panel>
  );
}
