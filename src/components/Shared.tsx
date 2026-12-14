import React from 'react';

export interface TableCellObject {
  content: React.ReactNode;
  className?: string;
}

export type TableCell = React.ReactNode | TableCellObject;

function isTableCellObject(cell: TableCell): cell is TableCellObject {
  return (
    typeof cell === 'object' &&
    cell !== null &&
    !React.isValidElement(cell) &&
    'content' in cell
  );
}

export function Panel({
  title,
  children,
  className,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={className}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export interface MetricCardItem {
  label: string;
  value: string;
  sub: string;
}

export function MetricsGrid({ cards }: { cards: MetricCardItem[] }) {
  return (
    <div className="metrics">
      {cards.map((c) => (
        <article key={c.label}>
          <small>{c.label}</small>
          <strong>{c.value}</strong>
          <span>{c.sub}</span>
        </article>
      ))}
    </div>
  );
}

export function DataTable({
  headers,
  rows,
  className,
}: {
  headers: string[];
  rows: TableCell[][];
  className?: string;
}) {
  return (
    <div className="scroll">
      <table className={className}>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length > 0 ? (
            rows.map((r, rowIndex) => (
              <tr key={rowIndex}>
                {r.map((cell, cellIndex) =>
                  isTableCellObject(cell) ? (
                    <td key={cellIndex} className={cell.className || ''}>
                      {cell.content}
                    </td>
                  ) : (
                    <td key={cellIndex}>{cell}</td>
                  )
                )}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={headers.length} className="empty">
                No records entered yet
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function FoldSection({
  id,
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  summary: React.ReactNode;
  open: boolean;
  onToggle: (isOpen: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <details
      className="bot-fold"
      id={id}
      open={open}
      onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        <strong>{title}</strong>
        <span>{summary}</span>
      </summary>
      <div className="bot-fold-body">{children}</div>
    </details>
  );
}
