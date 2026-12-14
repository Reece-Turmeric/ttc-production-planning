import React, { useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { RecordForm, RecordTable } from '../components/RecordCrudSection';
import { DataTable, Panel, type TableCell } from '../components/Shared';
import { weekDays } from '../domain/calendar';
import { configForWeek } from '../domain/configuration';
import { applySimpleDemand, demandProducts } from '../domain/supply';
import type {
  ConfirmationStatus,
  DispatchRecord,
  FieldSpec,
  ManufacturingRecord,
  PlanningDatabase,
  PlanningWeek,
  SimpleDemandRowInput,
  WpvPreview,
} from '../domain/types';
import { fmt, parseWPV } from '../domain/utils';

const MANUFACTURING_FIELDS: FieldSpec[] = [
  { key: 'skuCode', label: 'SKU', type: 'text' },
  { key: 'quantityBottles', label: 'Confirmed bottles', type: 'number' },
];

const DISPATCH_FIELDS: FieldSpec[] = [
  { key: 'skuCode', label: 'SKU', type: 'text' },
  { key: 'quantity', label: 'Dispatch bottles', type: 'number' },
  { key: 'dueAt', label: 'Dispatch deadline', type: 'datetime-local' },
  { key: 'priority', label: 'Priority', type: 'select:High|Normal' },
  { key: 'channel', label: 'Channel', type: 'text' },
  { key: 'source', label: 'Source', type: 'text' },
  { key: 'notes', label: 'Notes', type: 'text' },
];

interface GridRowState {
  skuCode: string;
  description: string;
  nominalMl: number | null;
  status: ConfirmationStatus;
  quantityBottles: string;
  day: string;
  comments: string;
  detailed: boolean;
}

export interface SupplyChainHandle {
  togglePaste: () => void;
  saveRequirements: () => void;
}

function buildInitialRows(db: PlanningDatabase, w: PlanningWeek): GridRowState[] {
  const products = demandProducts(db, w);
  return products.map((p) => {
    const r = w.manufacturing.find((x) => x.skuCode === p.skuCode);
    const d = w.dispatch.find((x) => x.skuCode === p.skuCode && x.source === 'Supply Chain grid');
    const day = d?.dueAt?.slice(0, 10) || '';
    const detailed = Boolean(
      d &&
        ((d.dueAt?.length ?? 0) > 10 ||
          d.priority === 'High' ||
          d.channel ||
          d.quantity !== r?.quantityBottles ||
          !day)
    );
    return {
      skuCode: p.skuCode,
      description: p.description,
      nominalMl: p.nominalMl,
      status: r?.confirmationStatus === 'Confirmed' ? 'Confirmed' : 'Provisional',
      quantityBottles: r?.quantityBottles != null ? String(r.quantityBottles) : '',
      day,
      comments: r?.comments || '',
      detailed,
    };
  });
}

export const SupplyChain = React.forwardRef<
  SupplyChainHandle,
  {
    db: PlanningDatabase;
    week: PlanningWeek;
    storageLabel: string;
    onDirtyChange: (dirty: boolean) => void;
    onSaveWeek: (nextWeek: PlanningWeek) => void;
    onStoreRecord: (key: 'manufacturing' | 'dispatch', o: Record<string, string | number | null>, editingId?: string) => void;
    onDeleteRecord: (key: 'manufacturing' | 'dispatch', id: string) => void;
    onAdoptLatestConfig: () => void;
    onNotify: (title: string, message: string) => void;
  }
>(function SupplyChain(
  {
    db,
    week,
    storageLabel,
    onDirtyChange,
    onSaveWeek,
    onStoreRecord,
    onDeleteRecord,
    onAdoptLatestConfig,
    onNotify,
  },
  ref
) {
  const [rows, setRows] = useState<GridRowState[]>(() => buildInitialRows(db, week));
  const [weekComments, setWeekComments] = useState<string>(week.weekComments || '');
  const [search, setSearch] = useState<string>('');
  const [pasteOpen, setPasteOpen] = useState<boolean>(false);
  const [pasteText, setPasteText] = useState<string>('');
  const [pastePreview, setPastePreview] = useState<WpvPreview | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [editingMfg, setEditingMfg] = useState<ManufacturingRecord | null>(null);
  const [editingDispatch, setEditingDispatch] = useState<DispatchRecord | null>(null);

  useEffect(() => {
    setRows(buildInitialRows(db, week));
    setWeekComments(week.weekComments || '');
    setPastePreview(null);
    setEditingMfg(null);
    setEditingDispatch(null);
  }, [db, week]);

  const days = useMemo(() => weekDays(week), [week]);

  const stats = useMemo(() => {
    let total = 0;
    let litres = 0;
    let unknown = 0;
    let count = 0;
    let dispatches = 0;
    const sizeSet = new Set(rows.map((r) => Number(r.nominalMl)).filter((n) => n > 0));
    const groups = new Map<number, number>([...sizeSet].sort((a, b) => a - b).map((n) => [n, 0]));

    for (const r of rows) {
      const qty = Number(r.quantityBottles) || 0;
      const ml = Number(r.nominalMl) || 0;
      total += qty;
      count += qty > 0 ? 1 : 0;
      if (!r.detailed && qty > 0 && r.day) dispatches += 1;
      if (ml > 0) {
        groups.set(ml, (groups.get(ml) || 0) + qty);
        litres += (qty * ml) / 1000;
      } else {
        unknown += qty;
      }
    }
    const extraDispatches = week.dispatch.filter(
      (d) =>
        d.source !== 'Supply Chain grid' ||
        rows.some((r) => r.skuCode === d.skuCode && r.detailed)
    ).length;

    return {
      total,
      litres,
      unknown,
      count,
      dispatches: dispatches + extraDispatches,
      groups: [...groups.entries()],
    };
  }, [rows, week.dispatch]);

  const handleSaveRequirements = () => {
    try {
      const input: SimpleDemandRowInput[] = rows.map((r) => ({
        skuCode: r.skuCode,
        quantityBottles: r.quantityBottles,
        day: r.day,
        preserveDispatch: r.detailed,
        confirmationStatus: r.status,
        comments: r.comments,
      }));
      const next = applySimpleDemand(week, input);
      if (weekComments !== (week.weekComments || '')) {
        next.weekComments = weekComments;
        next.events.push({
          recordId: week.id,
          oldValue: week.weekComments || '',
          newValue: weekComments,
          reason: 'Week comments',
          timestamp: new Date().toISOString(),
        });
      }
      onSaveWeek(next);
      onDirtyChange(false);
      setStatusMessage(
        storageLabel === 'Saved locally'
          ? 'Requirements saved.'
          : 'Storage unavailable — export a backup.'
      );
    } catch (err) {
      onNotify('Cannot save requirements', err instanceof Error ? err.message : String(err));
    }
  };

  useImperativeHandle(ref, () => ({
    togglePaste: () => {
      setPasteOpen((prev) => !prev);
      setPastePreview(null);
    },
    saveRequirements: handleSaveRequirements,
  }));

  const handlePreviewPaste = () => {
    try {
      const mapping = configForWeek(db, week).mappings.find(
        (m) => m.sourceType === 'WPV extract'
      );
      const preview = parseWPV(pasteText, week.mondayDate, mapping);
      setPastePreview(preview);
    } catch (err) {
      onNotify('Paste preview error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleApplyPaste = () => {
    if (!pastePreview) return;
    setRows((prev) => {
      const next = [...prev];
      for (const incoming of pastePreview.out) {
        const idx = next.findIndex((r) => r.skuCode === incoming.skuCode);
        if (idx >= 0) {
          next[idx] = { ...next[idx], quantityBottles: String(incoming.quantityBottles) };
        } else {
          next.push({
            skuCode: incoming.skuCode,
            description: 'Imported SKU — confirm product settings',
            nominalMl: null,
            status: 'Provisional',
            quantityBottles: String(incoming.quantityBottles),
            day: '',
            comments: '',
            detailed: false,
          });
        }
      }
      return next;
    });
    setPastePreview(null);
    setPasteOpen(false);
    onDirtyChange(true);
  };

  const updateRow = (skuCode: string, patch: Partial<GridRowState>) => {
    setRows((prev) => prev.map((r) => (r.skuCode === skuCode ? { ...r, ...patch } : r)));
    onDirtyChange(true);
    setStatusMessage('');
  };

  const lowerSearch = search.toLowerCase();

  return (
    <>
      {week.manufacturing.some((x) => x.demoSample) ? (
        <p className="warn">SAMPLE DEMAND — testing only.</p>
      ) : null}

      <div className="supply">
        <section className="summary-card">
          <div className="summary-top">
            <div>
              <strong id="demandCount">{stats.count}</strong> SKUs required &nbsp;{' '}
              <strong id="dispatchCount">{stats.dispatches}</strong> dispatches
            </div>
            <div className="supply-tools">
              <input
                id="demandSearch"
                placeholder="Search SKU or product"
                aria-label="Search products"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="summary-body">
            <div id="sizeTotals">
              <table className="size-table">
                <thead>
                  <tr>
                    <th>Bottle size</th>
                    <th>Bottles</th>
                    <th>Litres</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.groups.map(([ml, q]) => (
                    <tr key={ml}>
                      <td>{ml}mL</td>
                      <td>{fmt(q)} btl</td>
                      <td>{fmt((q * ml) / 1000)} L</td>
                    </tr>
                  ))}
                  {stats.unknown > 0 ? (
                    <tr>
                      <td>Unknown size</td>
                      <td>{fmt(stats.unknown)}</td>
                      <td>—</td>
                    </tr>
                  ) : null}
                  <tr className="total-row">
                    <td>Total</td>
                    <td>{fmt(stats.total)} btl</td>
                    <td>
                      {fmt(stats.litres)} L{stats.unknown ? ' known' : ''}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div>
              <label htmlFor="weekComments">
                Week comments <span>Visible across Production &amp; Master Dashboard</span>
              </label>
              <textarea
                id="weekComments"
                placeholder="Optional weekly notes…"
                value={weekComments}
                onChange={(e) => {
                  setWeekComments(e.target.value);
                  onDirtyChange(true);
                }}
              />
            </div>
          </div>
        </section>

        {pasteOpen ? (
          <div id="simplePaste">
            <p>
              Copy WPV rows including dates and headers, or paste two columns headed SKU and
              Quantity. Matches by SKU, never row position.
            </p>
            <textarea
              id="simplePasteText"
              aria-label="Paste WPV cells"
              value={pasteText}
              onChange={(e) => {
                setPasteText(e.target.value);
                setPastePreview(null);
              }}
            />
            <button type="button" onClick={handlePreviewPaste}>
              Preview paste
            </button>
            {pastePreview ? (
              <div id="simplePreview" style={{ marginTop: 12 }}>
                <DataTable
                  headers={['SKU', 'Current', 'Incoming', 'Status']}
                  rows={pastePreview.out.map((r): TableCell[] => {
                    const existing = rows.find((x) => x.skuCode === r.skuCode)?.quantityBottles;
                    return [
                      r.skuCode,
                      existing ? existing : '—',
                      fmt(r.quantityBottles),
                      existing !== undefined ? 'Matched' : 'New SKU — settings required',
                    ];
                  })}
                />
                {pastePreview.warnings.length > 0 ? (
                  <p>{pastePreview.warnings.join('; ')}</p>
                ) : null}
                <p>Unlisted SKUs and dispatch days are retained. Review and save after applying.</p>
                <button type="button" className="primary" onClick={handleApplyPaste}>
                  Apply to grid
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="scroll grid-wrap">
          <table className="demand-grid simple-grid">
            <thead>
              <tr>
                <th>SKU / Product</th>
                <th>Status</th>
                <th>Quantity (bottles)</th>
                <th>Dispatch day</th>
                <th>Comments</th>
              </tr>
            </thead>
            <tbody id="simpleRows">
              {rows.map((r) => {
                const hidden = !(r.skuCode + ' ' + r.description)
                  .toLowerCase()
                  .includes(lowerSearch);
                return (
                  <tr key={r.skuCode} hidden={hidden}>
                    <td>
                      <strong>{r.skuCode}</strong>
                      <small>{r.description}</small>
                      {r.detailed ? (
                        <small className="warn">Detailed commitment retained below</small>
                      ) : null}
                    </td>
                    <td>
                      <div className="status-buttons" role="group" aria-label={`${r.skuCode} status`}>
                        {(['Confirmed', 'Provisional'] as const).map((val) => (
                          <button
                            key={val}
                            type="button"
                            data-status-value={val}
                            aria-pressed={r.status === val}
                            onClick={() => updateRow(r.skuCode, { status: val })}
                          >
                            {val}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td>
                      <input
                        aria-label={`${r.skuCode} quantity`}
                        data-col="quantityBottles"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        step={1}
                        placeholder="—"
                        value={r.quantityBottles}
                        onChange={(e) => updateRow(r.skuCode, { quantityBottles: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.preventDefault();
                        }}
                        onWheel={(e) => {
                          if (document.activeElement === e.currentTarget) e.preventDefault();
                        }}
                        onPaste={(e) => {
                          const text = e.clipboardData?.getData('text/plain') || '';
                          if (/[\r\n\t]/.test(text)) {
                            e.preventDefault();
                            onNotify(
                              'Use Paste from WPV',
                              'Use Paste from WPV with SKU codes and quantities.'
                            );
                          }
                        }}
                      />
                    </td>
                    <td>
                      <select
                        aria-label={`${r.skuCode} dispatch day`}
                        data-col="date"
                        disabled={r.detailed}
                        value={r.day}
                        onChange={(e) => updateRow(r.skuCode, { day: e.target.value })}
                      >
                        <option value="">No fixed day</option>
                        {r.day && !days.some((x) => x[0] === r.day) ? (
                          <option value={r.day}>{r.day}</option>
                        ) : null}
                        {days.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        data-col="comments"
                        aria-label={`${r.skuCode} comments`}
                        placeholder="Optional note…"
                        value={r.comments}
                        onChange={(e) => updateRow(r.skuCode, { comments: e.target.value })}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div id="demandMessage" role="status">
          {statusMessage}
        </div>
      </div>

      <details open={Boolean(editingMfg || editingDispatch)}>
        <summary>Advanced planning / existing detailed commitments</summary>
        <p>Optional: edit existing detailed commitments or adopt the latest catalogue.</p>
        <button type="button" onClick={onAdoptLatestConfig}>
          Use latest product configuration
        </button>

        <Panel title="Confirmed manufacturing demand · WPV">
          <p>
            One quantity per SKU for week commencing {week.mondayDate}. Dispatch demand is managed
            separately.
          </p>
          <RecordForm
            fields={MANUFACTURING_FIELDS}
            editingRecord={editingMfg as unknown as Record<string, unknown> | null}
            onSubmit={(o) => {
              onStoreRecord('manufacturing', o, editingMfg?.id);
              setEditingMfg(null);
            }}
            onCancel={() => setEditingMfg(null)}
          />
          <RecordTable
            fields={MANUFACTURING_FIELDS}
            records={week.manufacturing}
            onEdit={(r) => setEditingMfg(r)}
            onDelete={(r) => onDeleteRecord('manufacturing', r.id)}
          />
        </Panel>

        <Panel title="Priority quantities & dispatch commitments">
          <RecordForm
            fields={DISPATCH_FIELDS}
            editingRecord={editingDispatch as unknown as Record<string, unknown> | null}
            onSubmit={(o) => {
              onStoreRecord('dispatch', o, editingDispatch?.id);
              setEditingDispatch(null);
            }}
            onCancel={() => setEditingDispatch(null)}
          />
          <RecordTable
            fields={DISPATCH_FIELDS}
            records={week.dispatch}
            onEdit={(r) => setEditingDispatch(r)}
            onDelete={(r) => onDeleteRecord('dispatch', r.id)}
          />
        </Panel>
      </details>
    </>
  );
});
