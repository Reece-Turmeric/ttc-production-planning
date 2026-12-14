import React from 'react';
import { DataTable, MetricsGrid, Panel, type TableCell } from '../components/Shared';
import { DEPARTMENTS } from '../data/references';
import { reconciliation, workload } from '../domain/planner';
import type { PageId, PlanningWeek } from '../domain/types';
import { fmt } from '../domain/utils';

export function Dashboard({
  week,
  onNavigate,
  onLoadHypothetical,
}: {
  week: PlanningWeek;
  onNavigate: (page: PageId) => void;
  onLoadHypothetical?: () => void;
}) {
  const demand = week.manufacturing.reduce((s, r) => s + r.quantityBottles, 0);

  const cards = [
    {
      label: 'Manufacturing demand',
      value: week.manufacturing.length ? fmt(demand) : 'Not entered',
      sub: 'bottles',
    },
    {
      label: 'Dispatch commitments',
      value: fmt(week.dispatch.length),
      sub: 'separate commitments',
    },
    {
      label: 'Scheduled runs',
      value: fmt(week.runs.length),
      sub: 'across five departments',
    },
    {
      label: 'Stock snapshot',
      value: week.snapshots.length ? 'Recorded' : 'Not uploaded',
      sub: 'Friday count / eligibility review',
    },
  ];

  const reconciliationRows: TableCell[][] = week.manufacturing.map((r) => [
    r.skuCode,
    fmt(r.quantityBottles),
    ...DEPARTMENTS.slice(1).map((d) => {
      const n = reconciliation(week, r.skuCode, d);
      if (n == null) return '—';
      return (
        <>
          {fmt(n)}{' '}
          <small className={n < r.quantityBottles ? 'warn' : 'good'}>
            {n < r.quantityBottles ? `−${fmt(r.quantityBottles - n)}` : '✓'}
          </small>
        </>
      );
    }),
  ]);

  const readinessRows: TableCell[][] = DEPARTMENTS.map((d) => {
    const rs = week.runs.filter((r) => r.department === d);
    const known = rs.map(workload).filter((n): n is number => n !== null);
    return [
      <button key={d} type="button" onClick={() => onNavigate(d)}>
        {d}
      </button>,
      rs.length,
      known.length ? fmt(known.reduce((a, b) => a + b, 0)) : '—',
      !rs.length
        ? 'No schedule'
        : known.length !== rs.length
          ? 'Missing timings / rates'
          : 'Capacity not validated',
    ];
  });

  const dispatchRows: TableCell[][] = week.dispatch.map((r) => [
    r.skuCode,
    fmt(r.quantity),
    r.dueAt || 'Unknown',
    r.priority || 'Unknown',
    'Review — allocations not verified',
  ]);

  return (
    <>
      <MetricsGrid cards={cards} />

      <Panel title="Weekly production reconciliation">
        <p>
          Planned bottles by stage (Bottling uses actual output plus open planned quantities);
          stages are never added together. A dash means missing information.
        </p>
        <DataTable
          headers={['SKU', 'WPV', 'Prep', 'Bottling', 'HPP', 'Fulfilment']}
          rows={reconciliationRows}
        />
      </Panel>

      <Panel title="Department readiness">
        <DataTable
          headers={['Department', 'Runs', 'Known workload hours', 'Review']}
          rows={readinessRows}
        />
      </Panel>

      <Panel title="Dispatch commitments & priorities">
        <DataTable
          headers={['SKU', 'Bottles', 'Deadline', 'Priority', 'Readiness']}
          rows={dispatchRows}
        />
      </Panel>

      <Panel title="Operational workflow">
        <p>
          Review dated stock, material requirements and upstream handover candidates across the
          selected week.
        </p>
        <button type="button" onClick={() => onNavigate('Workflow')}>
          Open workflow review
        </button>{' '}
        <button type="button" onClick={() => onNavigate('Goods-In')}>
          Open Goods-In
        </button>
        {onLoadHypothetical ? (
          <>
            {' '}
            <button type="button" onClick={onLoadHypothetical}>
              Load hypothetical week
            </button>
          </>
        ) : null}
      </Panel>

      <Panel title="Planning controls">
        <p>
          Dependency allocations, technical release, and capacity validation are not yet automated.
          Unknown information is not treated as available. Unleashed remains authoritative.
        </p>
      </Panel>
    </>
  );
}
