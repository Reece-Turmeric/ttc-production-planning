import React, { useEffect, useState } from 'react';
import { type ConfirmDialogState } from '../components/ModalDialog';
import { RecordForm, RecordTable } from '../components/RecordCrudSection';
import { DataTable, Panel, type TableCell } from '../components/Shared';
import { DEPARTMENT_FIELDS } from '../data/references';
import { parseStockSnapshotInput, stockSnapshots } from '../domain/operations';
import { workload } from '../domain/planner';
import type {
  Department,
  FieldSpec,
  MaterialRecord,
  OpeningRecord,
  PageId,
  PlanningWeek,
  ScheduleRun,
  SnapshotLine,
} from '../domain/types';
import { fmt } from '../domain/utils';
import { Capacity, Handovers, MaterialReview } from './Foundations';

const MATERIAL_FIELDS: FieldSpec[] = [
  { key: 'materialCode', label: 'Material code', type: 'text' },
  { key: 'quantity', label: 'Required quantity', type: 'number' },
  { key: 'unit', label: 'Unit', type: 'select:kg|litres|units' },
  { key: 'requiredDate', label: 'Required date', type: 'date' },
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

const DEPT_INTRO: Record<Department, string> = {
  'Pre-prep': 'Schedule material handling and readiness.',
  Prep: 'Prep leader: schedule pressing, juice and IBC requirements. Batches use the Julian pressing date code (e.g. BEE6334).',
  Bottling: 'Schedule each line and its expected juice availability. Rates are manually confirmed.',
  HPP: 'Plan workload, basket groups and cleaning. Completion is not technical release.',
  Fulfilment: 'Plan packing and dispatch; Retail reservations must be protected.',
};

function PrePrepExtras({
  week,
  onStoreMaterial,
  onDeleteMaterial,
  onSaveSnapshot,
  onConfirm,
  onNotify,
}: {
  week: PlanningWeek;
  onStoreMaterial: (o: Record<string, string | number | null>, editingId?: string) => void;
  onDeleteMaterial: (id: string) => void;
  onSaveSnapshot: (payload: {
    countedAt: string;
    source: string;
    completenessStatus: string;
    lines: SnapshotLine[];
  }) => void;
  onConfirm: (dialog: ConfirmDialogState) => void;
  onNotify: (title: string, message: string) => void;
}) {
  const [editingMaterial, setEditingMaterial] = useState<MaterialRecord | null>(null);
  const [countedAt, setCountedAt] = useState('');
  const [source, setSource] = useState('');
  const [completenessStatus, setCompletenessStatus] = useState('Unconfirmed');
  const [stockText, setStockText] = useState('');

  const handleSnapshotSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = parseStockSnapshotInput({
        countedAt,
        source,
        completenessStatus,
        stockText,
      });
      onConfirm({
        title: 'Save stock snapshot?',
        message: `Save ${payload.lines.length} stock lines for ${payload.countedAt}?`,
        choices: [
          { label: 'Cancel' },
          {
            label: 'Save snapshot',
            primary: true,
            onClick: () => {
              onSaveSnapshot(payload);
              setCountedAt('');
              setSource('');
              setCompletenessStatus('Unconfirmed');
              setStockText('');
            },
          },
        ],
      });
    } catch (err) {
      onNotify('Invalid stock snapshot', err instanceof Error ? err.message : String(err));
    }
  };

  const snapshots = stockSnapshots(week);
  const latestSnapshot = snapshots[0];

  return (
    <>
      <Panel title="Ingredient requirements (manual)">
        <p>
          Enter only manually prepared or Unleashed / Turmeric Planning ingredient totals; not
          calculated from recipes or BOMs.
        </p>
        <RecordForm
          fields={MATERIAL_FIELDS}
          editingRecord={editingMaterial as unknown as Record<string, unknown> | null}
          onSubmit={(o) => {
            onStoreMaterial(o, editingMaterial?.id);
            setEditingMaterial(null);
          }}
          onCancel={() => setEditingMaterial(null)}
        />
        <RecordTable
          fields={MATERIAL_FIELDS}
          records={week.materials}
          onEdit={(r) => setEditingMaterial(r)}
          onDelete={(r) => onDeleteMaterial(r.id)}
        />
      </Panel>

      <Panel title="Raw material stock snapshot">
        <p>
          Manual dated count from RMSL, shared with Goods-In. Paste only the confirmed snapshot,
          with explicit units. Eligibility is not technical release.
        </p>
        <form className="entry" onSubmit={handleSnapshotSubmit}>
          <div className="formgrid">
            <label>
              Count date
              <input
                type="date"
                required
                value={countedAt}
                onChange={(e) => setCountedAt(e.target.value)}
              />
            </label>
            <label>
              Source filename
              <input
                type="text"
                required
                value={source}
                onChange={(e) => setSource(e.target.value)}
              />
            </label>
            <label>
              Completeness
              <select
                value={completenessStatus}
                onChange={(e) => setCompletenessStatus(e.target.value)}
              >
                <option value="Unconfirmed">Unconfirmed</option>
                <option value="Confirmed">Confirmed</option>
              </select>
            </label>
          </div>
          <textarea
            placeholder="Material code, Batch, Best before (ISO), Quantity, Unit, Eligibility"
            value={stockText}
            onChange={(e) => setStockText(e.target.value)}
          />
          <button type="submit" className="primary">
            Save dated snapshot
          </button>
        </form>

        <DataTable
          headers={['Count date', 'Source', 'Completeness', 'Lines']}
          rows={snapshots.map((s) => [
            s.countedAt,
            s.source,
            s.completenessStatus || 'Unknown',
            s.lines.length,
          ])}
        />

        {latestSnapshot ? (
          <div style={{ marginTop: 14 }}>
            <DataTable
              headers={['Material', 'Batch', 'Best before', 'Quantity', 'Unit', 'Eligibility']}
              rows={latestSnapshot.lines.map((r) => [
                r.materialCode,
                r.batch || '—',
                r.bestBefore || '—',
                fmt(r.quantity),
                r.unit,
                r.eligibility || 'Unknown',
              ])}
            />
          </div>
        ) : null}
      </Panel>

      <MaterialReview week={week} />
    </>
  );
}

export function DepartmentPlanner({
  department,
  week,
  onStoreRecord,
  onDeleteRecord,
  onSaveSnapshot,
  onNavigate,
  onConfirm,
  onNotify,
}: {
  department: Exclude<Department, 'Bottling' | 'Prep'>;
  week: PlanningWeek;
  onStoreRecord: (
    key: 'runs' | 'materials' | 'opening',
    o: Record<string, string | number | null>,
    editingId?: string
  ) => void;
  onDeleteRecord: (key: 'runs' | 'materials' | 'opening', id: string) => void;
  onSaveSnapshot: (payload: {
    countedAt: string;
    source: string;
    completenessStatus: string;
    lines: SnapshotLine[];
  }) => void;
  onNavigate: (page: PageId) => void;
  onConfirm: (dialog: ConfirmDialogState) => void;
  onNotify: (title: string, message: string) => void;
}) {
  const [editingRun, setEditingRun] = useState<ScheduleRun | null>(null);
  const [editingOpening, setEditingOpening] = useState<OpeningRecord | null>(null);

  useEffect(() => {
    setEditingRun(null);
    setEditingOpening(null);
  }, [department, week.id]);

  const fs: FieldSpec[] = [
    ...DEPARTMENT_FIELDS[department],
    { key: 'startAt', label: 'Start', type: 'datetime-local' },
    { key: 'finishAt', label: 'Finish / ready', type: 'datetime-local' },
    { key: 'status', label: 'Status', type: 'select:Draft|Planned|Complete|Blocked' },
    { key: 'notes', label: 'Notes', type: 'text' },
  ];

  const rs = week.runs.filter((r) => r.department === department);
  const displayFields = fs.slice(0, Math.min(fs.length, 10));

  const runRows: TableCell[][] = rs.map((r) => [
    ...displayFields.map((f) => {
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

  const upstreamRows: TableCell[][] = week.manufacturing.map((r) => [
    r.skuCode,
    fmt(r.quantityBottles),
    week.dispatch
      .filter((x) => x.skuCode === r.skuCode)
      .map((x) => `${x.priority || 'Unknown'}: ${x.quantity} / ${x.dueAt || 'unknown'}`)
      .join('; ') || 'None entered',
  ]);

  return (
    <>
      {department === 'Pre-prep' ? (
        <PrePrepExtras
          week={week}
          onStoreMaterial={(o, id) => onStoreRecord('materials', o, id)}
          onDeleteMaterial={(id) => onDeleteRecord('materials', id)}
          onSaveSnapshot={onSaveSnapshot}
          onConfirm={onConfirm}
          onNotify={onNotify}
        />
      ) : null}

      <Panel title={`${department} schedule`}>
        <p>{DEPT_INTRO[department]}</p>
        <RecordForm
          fields={fs}
          editingRecord={editingRun as unknown as Record<string, unknown> | null}
          onSubmit={(o) => {
            onStoreRecord('runs', o, editingRun?.id);
            setEditingRun(null);
          }}
          onCancel={() => setEditingRun(null)}
        />
        <DataTable
          headers={[
            ...displayFields.map((f) => f.label),
            'Start',
            'Finish',
            'Workload h',
            'Actions',
          ]}
          rows={runRows}
        />
      </Panel>

      <Capacity week={week} department={department} onNavigate={onNavigate} />

      {department === 'HPP' || department === 'Fulfilment' ? (
        <Handovers week={week} department={department} />
      ) : null}

      <Panel title="Shared upstream requirements">
        <DataTable
          headers={['SKU', 'Confirmed bottles', 'Priority / deadlines']}
          rows={upstreamRows}
        />
      </Panel>

      {department === 'Fulfilment' ? (
        <Panel title="E-commerce availability">
          <p>
            Use eligible stock and Retail reservations to assess availability. Automatic
            allocation is not implemented; do not use packing quantities as released inventory.
          </p>
        </Panel>
      ) : null}

      {department === 'HPP' || department === 'Fulfilment' ? (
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
      ) : null}
    </>
  );
}

