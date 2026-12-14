import React, { useEffect, useState } from 'react';
import { type ConfirmDialogState } from '../components/ModalDialog';
import { DataTable, MetricsGrid, Panel, type TableCell } from '../components/Shared';
import {
  capacityReview,
  handoverReview,
  materialReview,
  parseStockSnapshotInput,
  STAGES,
  stockSnapshots,
  weekWorkloads,
} from '../domain/operations';
import type { Department, PageId, PlanningWeek, SnapshotLine } from '../domain/types';
import { fmt } from '../domain/utils';

export function MaterialReview({ week }: { week: PlanningWeek }) {
  const snapshots = stockSnapshots(week);
  const [selectedId, setSelectedId] = useState<string>(snapshots[0]?.id || '');

  useEffect(() => {
    setSelectedId((prev) => {
      if (prev === '' && snapshots.length > 0) return snapshots[0].id;
      if (prev && snapshots.some((s) => s.id === prev)) return prev;
      return snapshots[0]?.id || '';
    });
  }, [week.id, snapshots]);

  const selected = snapshots.find((x) => x.id === selectedId);
  const rows: TableCell[][] = materialReview(week, selected).map((r) => [
    r.materialCode,
    r.unit,
    fmt(r.required),
    fmt(r.counted),
    fmt(r.eligible),
    fmt(r.unknown),
    fmt(r.shortfall),
    r.shortfall != null && r.shortfall > 0 ? (
      <span className="warn">{r.review}</span>
    ) : (
      r.review
    ),
  ]);

  return (
    <Panel title="Material demand vs dated count">
      <p>
        Weekly demand compared with a single recorded snapshot. Counts are not live stock,
        reserved quantities or technical release. Missing matches remain unknown; units are never
        converted automatically.
      </p>
      <div className="formgrid" style={{ maxWidth: 360 }}>
        <label>
          Count to compare
          <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            <option value="">No count selected</option>
            {snapshots.map((x) => (
              <option key={x.id} value={x.id}>
                {`${x.countedAt} · ${x.source}`}
              </option>
            ))}
          </select>
        </label>
      </div>
      {selected ? (
        <p className="hint">
          Count completeness: {selected.completenessStatus || 'Unknown'}. Review expiry,
          subsequent movements and technical status separately.
        </p>
      ) : null}
      <DataTable
        headers={[
          'Material',
          'Unit',
          'Weekly requirement',
          'Counted',
          'Marked eligible',
          'Eligibility unknown',
          'Indicative shortfall',
          'Review',
        ]}
        rows={rows}
      />
    </Panel>
  );
}

export function GoodsIn({
  week,
  onSaveSnapshot,
  onNavigate,
  onConfirm,
  onNotify,
}: {
  week: PlanningWeek;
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
  const snapshots = stockSnapshots(week);
  const [countedAt, setCountedAt] = useState('');
  const [source, setSource] = useState('');
  const [completenessStatus, setCompletenessStatus] = useState('Unconfirmed');
  const [stockText, setStockText] = useState('');

  useEffect(() => {
    setCountedAt('');
    setSource('');
    setCompletenessStatus('Unconfirmed');
    setStockText('');
  }, [week.id]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = parseStockSnapshotInput({
        countedAt,
        source,
        completenessStatus,
        stockText,
      });
      onConfirm({
        title: 'Save dated count?',
        message: `Save ${payload.lines.length} stock lines for ${payload.countedAt}?`,
        choices: [
          { label: 'Cancel' },
          {
            label: 'Save dated count',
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

  const cards = [
    {
      label: 'Material requirements',
      value: String(week.materials.length),
      sub: 'Manually entered in Pre-prep',
    },
    {
      label: 'Dated counts',
      value: String(snapshots.length),
      sub: 'Shared with Pre-prep',
    },
    {
      label: 'Latest count',
      value: snapshots[0]?.countedAt || 'Unknown',
      sub: 'Not live stock',
    },
    {
      label: 'Stock source',
      value: 'Manual',
      sub: 'Unleashed remains authoritative',
    },
  ];

  const latest = snapshots[0];

  return (
    <>
      <MetricsGrid cards={cards} />

      <Panel title="Goods-In stock snapshot">
        <p>
          Record a dated count from the existing stock source. Paste rows separated by commas or
          tabs; eligibility is a planning indicator, not a release decision. The same snapshot is
          visible in Pre-prep.
        </p>
        <form className="entry" onSubmit={handleSubmit}>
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
              Source filename / reference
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
            Save dated count
          </button>
        </form>

        <DataTable
          headers={['Count date', 'Source', 'Completeness', 'Lines']}
          rows={snapshots.map((x) => [
            x.countedAt,
            x.source,
            x.completenessStatus || 'Unknown',
            x.lines.length,
          ])}
        />
      </Panel>

      <MaterialReview week={week} />

      <Panel title="Latest count detail">
        <DataTable
          headers={['Material', 'Batch', 'Best before', 'Quantity', 'Unit', 'Eligibility']}
          rows={(latest?.lines || []).map((x) => [
            x.materialCode,
            x.batch || '—',
            x.bestBefore || '—',
            fmt(x.quantity),
            x.unit,
            x.eligibility || 'Unknown',
          ])}
        />
      </Panel>

      <Panel title="Next step">
        <p>
          Use the daily material plan and delivery schedule above. Stock movements and purchasing remain in Unleashed.
        </p>
        <button type="button" onClick={() => onNavigate('Pre-prep')}>
          Open Pre-prep
        </button>
      </Panel>
    </>
  );
}

export function Capacity({
  week,
  department,
  onNavigate,
}: {
  week: PlanningWeek;
  department: Department;
  onNavigate: (page: PageId) => void;
}) {
  const workloads = weekWorkloads(week);
  const rows: TableCell[][] = capacityReview(week, workloads, department).map((x) => [
    x.date,
    x.resource,
    x.runs,
    fmt(x.knownHours),
    x.unknownRuns,
    fmt(x.net),
    fmt(x.variance),
    <span key={`${x.date}-${x.resource}`} className={x.variance !== null && x.variance < 0 ? 'warn' : undefined}>
      {x.review}
    </span>,
  ]);

  return (
    <Panel title="Daily resource workload">
      <p>
        Known planned workload compared with manually entered daily available hours less downtime.
        Missing timings, cross-day runs and duplicate settings prevent a complete comparison. This
        is not a staffing or sequencing validation.
      </p>
      <div style={{ marginBottom: 12 }}>
        <button type="button" onClick={() => onNavigate('Settings')}>
          Enter resource hours
        </button>
      </div>
      <DataTable
        headers={[
          'Date',
          'Resource',
          'Runs',
          'Known workload h',
          'Unresolved runs',
          'Net hours',
          'Hours remaining',
          'Review',
        ]}
        rows={rows}
      />
    </Panel>
  );
}

export function Handovers({
  week,
  department,
}: {
  week: PlanningWeek;
  department: Department;
}) {
  const rows: TableCell[][] = handoverReview(week, department).map((x) => [
    x.skuCode,
    x.resource,
    x.upstream,
    x.start || '—',
    x.candidates,
    fmt(x.quantity),
    x.earliest || '—',
    x.latest || '—',
    x.review,
  ]);

  return (
    <Panel title={`Upstream handover review · ${department}`}>
      <p>
        Matching SKU runs are candidates, not reserved stock or batch allocations. Quantities are
        shown once per downstream run for review only; do not sum them. Opening stock and
        cross-week runs are not included.
      </p>
      <DataTable
        headers={[
          'SKU',
          'Resource',
          'Upstream stage',
          'Start',
          'Matching runs',
          'Candidate bottles',
          'Earliest finish',
          'Latest finish',
          'Review',
        ]}
        rows={rows}
      />
    </Panel>
  );
}

export function Workflow({
  week,
  onNavigate,
}: {
  week: PlanningWeek;
  onNavigate: (page: PageId) => void;
}) {
  const tiles: { page: PageId; summary: string }[] = [
    { page: 'Production Requirements', summary: `${week.manufacturing.length} SKU requirements` },
    { page: 'Goods-In', summary: `${week.snapshots.length} dated counts` },
    {
      page: 'Pre-prep',
      summary: `${week.runs.filter((r) => r.department === 'Pre-prep').length} runs`,
    },
    ...STAGES.map((stage) => ({
      page: stage as PageId,
      summary: `${week.runs.filter((r) => r.department === stage).length} runs`,
    })),
  ];

  return (
    <>
      <Panel title="Weekly operational flow">
        <p>
          One shared planning week. Each department retains its own plan; quantities are not
          automatically allocated or moved. Use the links below to work through the stages.
        </p>
        <div className="workflow-grid">
          {tiles.map((t) => (
            <button key={t.page} type="button" onClick={() => onNavigate(t.page)}>
              <strong>{t.page === 'Prep' ? 'Prep (Pressing)' : t.page}</strong>
              <small>{t.summary}</small>
            </button>
          ))}
        </div>
      </Panel>

      <MaterialReview week={week} />

      {STAGES.slice(1).map((stage) => (
        <Handovers key={stage} week={week} department={stage} />
      ))}

      <Panel title="Planning boundaries">
        <p>
          Opening balances, supplier deliveries, batch allocations, shelf-life limits, release
          status and shared stock transactions will need agreed rules before they can affect
          automatic scheduling. No changes are made to existing production records by this review.
        </p>
      </Panel>
    </>
  );
}
