import React, { useMemo, useRef, useState } from 'react';
import { Panel, DataTable } from '../components/Shared';
import {
  applyPlanningWorkbook,
  readPlanningWorkbook,
  WORKBOOK_IMPORT_TYPE,
  WORKBOOK_SHEETS,
  type WorkbookExtract,
} from '../domain/planningWorkbook';
import { materialConfig } from '../domain/materials';
import type { PlanningDatabase, PlanningWeek } from '../domain/types';
import { uid } from '../domain/utils';

type Props = { db: PlanningDatabase; week: PlanningWeek; onSaveDb: (db: PlanningDatabase) => void };

const fmtDate = (d: string) =>
  new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function PlanningWorkbookImport({ db, week, onSaveDb }: Props) {
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [fileName, setFileName] = useState('');
  const [x, setX] = useState<WorkbookExtract | null>(null);
  const [parts, setParts] = useState({ materials: true, recipes: true, stock: true, plan: true });
  const input = useRef<HTMLInputElement>(null);

  const config = materialConfig(db, week);
  const last = [...week.imports].reverse().find((i) => i.type === WORKBOOK_IMPORT_TYPE);

  const diff = useMemo(() => {
    if (!x) return null;
    const have = new Map(config.materials.map((m) => [m.code, m]));
    const added = x.materials.filter((m) => !have.has(m.code));
    const unitChanges = x.materials
      .filter((m) => have.has(m.code) && have.get(m.code)!.unit !== m.unit)
      .map((m) => ({ code: m.code, from: have.get(m.code)!.unit, to: m.unit, source: m.unitSource }));
    const plan = (x.plan ?? []).map((p) => {
      const old = week.manufacturing.find((m) => m.skuCode === p.sku);
      return { ...p, old: old?.quantityBottles ?? null };
    });
    const notInWpv = week.manufacturing.filter((m) => !(x.plan ?? []).some((p) => p.sku === m.skuCode));
    const bottlingRuns = week.runs.filter((r) => r.department === 'Bottling' && r.status !== 'Blocked').length;
    const sheetLines = week.materials.filter((m) => m.importId).length;
    return { added, unitChanges, plan, notInWpv, bottlingRuns, sheetLines };
  }, [x, config, week]);

  const load = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setDone('');
    setBusy(true);
    try {
      if (!/\.(xlsx|xlsm)$/i.test(file.name)) throw Error('Drop the planning workbook as an .xlsx or .xlsm file.');
      const extract = await readPlanningWorkbook(new Uint8Array(await file.arrayBuffer()), week.mondayDate);
      if (!extract.found.length) throw Error(`This doesn't look like the planning workbook: none of the sheets ${WORKBOOK_SHEETS.join(', ')} were found.`);
      setFileName(file.name);
      setX(extract);
      setParts({ materials: extract.materials.length > 0, recipes: extract.recipes.length > 0, stock: !!extract.stock, plan: !!extract.plan?.length });
    } catch (e) {
      setX(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setX(null);
    setFileName('');
    if (input.current) input.current.value = '';
  };

  const doImport = () => {
    if (!x) return;
    const list = [
      parts.materials && `${x.materials.length} materials (units, descriptions, reorder info)`,
      parts.recipes && `${x.recipes.length} Bottling recipes`,
      parts.stock && x.stock && `stock count for ${fmtDate(x.stock.countedAt)}`,
      parts.plan && x.plan && `${x.plan.length} SKU volumes in Production Requirements`,
    ].filter(Boolean);
    if (!list.length) return;
    if (!window.confirm(`Update from ${fileName}:\n• ${list.join('\n• ')}\n\nMaterial settings change for this week and new weeks.`)) return;
    const result = applyPlanningWorkbook(db, week, x, { ...parts, importId: uid(), fileName });
    onSaveDb(result.db);
    setDone(`Updated from ${fileName}: ${list.join('; ')}.`);
    reset();
  };

  const tick = (key: keyof typeof parts, label: React.ReactNode, enabled: boolean) => (
    <label className="inline">
      <input type="checkbox" disabled={!enabled} checked={enabled && parts[key]} onChange={(e) => setParts({ ...parts, [key]: e.target.checked })} /> {label}
    </label>
  );

  return (
    <Panel title="Planning workbook" className="ingredient-import workbook-import">
      {!x && (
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
            <strong>{busy ? 'Reading workbook…' : 'Drag the Turmeric Planning workbook here'}</strong>
            <span>Material units, recipes (BOM), stock (RMSL) and this week's volumes (WPV) · .xlsx or .xlsm</span>
          </div>
          <input ref={input} type="file" accept=".xlsx,.xlsm" hidden onChange={(e) => void load(e.target.files?.[0])} />
          {error && <p className="warn">{error}</p>}
          {done && <p className="good">{done}</p>}
          {last && !done && (
            <p>
              Last updated from {last.sourceFilename} on {last.importedAt.slice(0, 16).replace('T', ' ')}: {last.status}.
            </p>
          )}
        </>
      )}

      {x && diff && (
        <div className="entry">
          <p>
            <strong>{fileName}</strong> — read {x.found.join(', ')}
            {x.missing.length ? `; not found: ${x.missing.join(', ')}` : ''}. Costs are not read.
          </p>
          <div className="workbook-parts">
            <div>
              {tick('materials', <strong>Material settings: {x.materials.length} materials</strong>, x.materials.length > 0)}
              <p>
                {diff.added.length} new · {diff.unitChanges.length} unit changes · units from Unleashed's product list
                {x.materials.some((m) => m.unitSource !== 'Unleashed product list')
                  ? ` (${x.materials.filter((m) => m.unitSource !== 'Unleashed product list').map((m) => `${m.code}: ${m.unitSource}`).join(', ')})`
                  : ''}
                . Lead times for {x.materials.filter((m) => m.leadTimeDays != null).length}, min stock for{' '}
                {x.materials.filter((m) => m.minStock != null).length}. Preparation routes you've set are kept.
              </p>
              {diff.unitChanges.length > 0 && (
                <DataTable headers={['Material', 'Unit now', 'Unit from workbook', 'Source']} rows={diff.unitChanges.map((u) => [u.code, u.from, u.to, u.source])} />
              )}
            </div>
            <div>
              {tick('recipes', <strong>Recipes: {x.recipes.length} SKUs from the BOM</strong>, x.recipes.length > 0)}
              <p>
                Saved as Bottling recipes using Plan qty per bottle (Qty per bottle × Uplift)
                {x.obsoleteSkus ? `; ${x.obsoleteSkus} obsolete SKUs skipped` : ''}. They turn scheduled Bottling runs into
                ingredient requirements.
              </p>
              {x.recipeWarnings.map((w) => (
                <p key={w} className="warn">
                  {w}
                </p>
              ))}
              {diff.bottlingRuns > 0 && diff.sheetLines > 0 && (
                <p className="warn">
                  This week has {diff.bottlingRuns} Bottling runs and {diff.sheetLines} imported ingredient sheet lines. With
                  recipes, the same ingredients would be counted twice — remove one or the other.
                </p>
              )}
            </div>
            <div>
              {tick('stock', <strong>Stock: {x.stock ? `RMSL count for ${fmtDate(x.stock.countedAt)}` : 'none found'}</strong>, !!x.stock)}
              <p>
                {x.stock
                  ? `${x.stock.lines.length} batch lines${x.stock.merged ? `, ${x.stock.merged} repeated batches added together` : ''}${x.stock.expired ? `, ${x.stock.expired} expired batches kept as not eligible` : ''}. Saved as a full count; replaces an earlier stock import for the same date.`
                  : x.stockNote}
              </p>
            </div>
            <div>
              {tick('plan', <strong>Production plan: {x.plan ? `${x.plan.length} SKUs from WPV` : 'none found'}</strong>, !!x.plan?.length)}
              {x.plan ? (
                <>
                  <DataTable
                    headers={['SKU', 'Bottles (WPV)', 'In the app now']}
                    rows={diff.plan.map((p) => [
                      p.sku,
                      p.quantity.toLocaleString('en-GB'),
                      p.old === null ? 'New' : p.old === p.quantity ? 'Same' : <span className="warn">{p.old.toLocaleString('en-GB')}</span>,
                    ])}
                  />
                  {diff.notInWpv.length > 0 && (
                    <p>Not in WPV, left as they are: {diff.notInWpv.map((m) => `${m.skuCode} (${m.quantityBottles})`).join(', ')}.</p>
                  )}
                </>
              ) : (
                <p>{x.planNote}</p>
              )}
            </div>
          </div>
          <button type="button" className="primary" disabled={!Object.values(parts).some(Boolean)} onClick={doImport}>
            Update from workbook
          </button>{' '}
          <button type="button" onClick={reset}>
            Cancel
          </button>
        </div>
      )}
    </Panel>
  );
}
