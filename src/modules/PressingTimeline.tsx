import React, { useState } from 'react';
import { botBreaks, botMinutes } from '../domain/bottling';
import { formatLongDate } from '../domain/calendar';
import {
  prepClosed,
  prepDisplayTime,
  prepGroup,
  prepLineShift,
  prepOffset,
  prepShiftSplit,
} from '../domain/pressing';
import type { PlanningDatabase, PlanningWeek, ScheduleRun } from '../domain/types';
import { fmt } from '../domain/utils';
import type { DragPayload } from './BottlingTimeline';

export function PressingTimeline({
  db,
  week,
  day,
  lines,
  embedded = false,
  activeDrag,
  onStartDrag,
  onEndDrag,
  onDropOnTrack,
  onEditRun,
  onDeleteRun,
  onResolveTiming,
}: {
  db: PlanningDatabase;
  week: PlanningWeek;
  day: string;
  lines: string[];
  embedded?: boolean;
  activeDrag: DragPayload | null;
  onStartDrag: (payload: DragPayload, e: React.DragEvent) => void;
  onEndDrag: () => void;
  onDropOnTrack: (
    drag: DragPayload,
    day: string,
    line: string,
    beforeId: string | null
  ) => void;
  onEditRun: (id: string) => void;
  onDeleteRun: (id: string) => void;
  onResolveTiming: (id: string) => void;
}) {
  const [dropTargetLine, setDropTargetLine] = useState<string | null>(null);

  const all = lines.flatMap((l) => prepGroup(week, day, l));
  const shifts = lines.map((l) => prepLineShift(db, week, day, l));

  const lowCandidates = [
    330,
    ...shifts.map((s) => botMinutes(s.start)).filter((n): n is number => n != null),
    ...all.map((r) => prepOffset(day, r.startAt)).filter((n): n is number => n != null),
  ];
  const highCandidates = [
    1080,
    ...shifts.map((s) => botMinutes(s.end)).filter((n): n is number => n != null),
    ...all.map((r) => prepOffset(day, r.finishAt)).filter((n): n is number => n != null),
  ];

  const low = Math.floor(Math.min(...lowCandidates) / 60) * 60;
  const high = Math.max(low + 60, Math.ceil(Math.max(...highCandidates) / 60) * 60);
  const width = Math.min(30000, Math.max(780, ((high - low) / 60) * 78));

  const pct = (n: number) => ((n - low) / (high - low)) * 100;
  const barStyle = (a: number, b: number): React.CSSProperties => ({
    left: `${pct(a)}%`,
    width: `${Math.max(0, pct(b) - pct(a))}%`,
  });
  const label = (n: number) =>
    `${String(Math.floor((((n % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String(
      ((n % 60) + 60) % 60
    ).padStart(2, '0')}${n >= 1440 ? ' +' + Math.floor(n / 1440) + 'd' : ''}`;

  const ticks = Array.from(
    { length: Math.min(500, Math.ceil((high - low) / 60) + 1) },
    (_, i) => low + i * 60
  );

  const dayClosed = prepClosed(week, day);

  const computeDropBefore = (
    trackEl: HTMLElement,
    clientX: number,
    line: string,
    excludeId: string | null
  ): string | null => {
    const box = trackEl.getBoundingClientRect();
    const minute = low + ((clientX - box.left) / box.width) * (high - low);
    return (
      prepGroup(week, day, line)
        .filter((r) => r.id !== excludeId)
        .find((r) => {
          const a = prepOffset(day, r.startAt);
          const b = prepOffset(day, r.finishAt);
          return a != null && b != null && minute < (a + b) / 2;
        })?.id || null
    );
  };

  return (
    <div className={`bot-timeline-day ${embedded ? 'bot-embedded' : ''}`}>
      {!embedded ? <h2>{formatLongDate(day)}</h2> : null}
      <div className="scroll">
        <div className="bot-timeline-inner" style={{ minWidth: embedded ? 520 : width + 165 }}>
          <div className="bot-timeline-row">
            <div>Time</div>
            <div className="bot-axis">
              {ticks.map((t) => (
                <span key={t} style={{ left: `${pct(t)}%` }}>
                  {label(t)}
                </span>
              ))}
            </div>
          </div>

          {lines.map((line) => {
            const shift = prepLineShift(db, week, day, line);
            const start = botMinutes(shift.start);
            const end = botMinutes(shift.end);
            const rs = prepGroup(week, day, line);

            let parsedBreaks: [number, number][] = [];
            try {
              parsedBreaks = botBreaks(shift.breaks);
            } catch {
              parsedBreaks = [];
            }

            const known = start != null && end != null && end > start;
            const mergedBreaks = parsedBreaks.reduce<[number, number][]>((out, [a, b]) => {
              const last = out.at(-1);
              if (last && a <= last[1]) last[1] = Math.max(last[1], b);
              else out.push([a, b]);
              return out;
            }, []);

            const available = known
              ? end -
                start -
                mergedBreaks.reduce(
                  (s, [a, b]) => s + Math.max(0, Math.min(b, end) - Math.max(a, start)),
                  0
                )
              : null;

            const production = rs.reduce(
              (s, r) =>
                s +
                (r.rateLph != null && r.rateLph > 0 && r.juiceLitres != null
                  ? Math.ceil((r.juiceLitres / r.rateLph) * 60)
                  : 0),
              0
            );

            const util =
              available != null &&
              available > 0 &&
              rs.every((r) => r.rateLph != null && r.rateLph > 0 && r.startAt && r.finishAt)
                ? Math.round((production / available) * 100) + '%'
                : '—';

            let prev: number | null = null;
            const barElements: React.ReactNode[] = [];

            rs.forEach((r: ScheduleRun) => {
              const a = prepOffset(day, r.startAt);
              const b = prepOffset(day, r.finishAt);
              if (a == null || b == null || b < a) {
                prev = null;
                return;
              }
              if (prev != null && a > prev) {
                barElements.push(
                  <span
                    key={`gap-${r.id}`}
                    className="bot-timeline-gap"
                    style={barStyle(prev, a)}
                    title="Elapsed gap (changeover / break)"
                  />
                );
              }
              prev = b;

              let pieces: [number, number][] = [[a, b]];
              for (const [x, y] of r.autoSchedule ? mergedBreaks : []) {
                pieces = pieces.flatMap(([u, v]) =>
                  y <= u || x >= v
                    ? [[u, v]]
                    : [
                        [u, Math.max(u, x)],
                        [Math.min(v, y), v],
                      ].filter(([m, n]) => n > m) as [number, number][]
                );
              }
              if (known) {
                for (const cut of [start, end]) {
                  pieces = pieces.flatMap(([u, v]) =>
                    cut > u && cut < v
                      ? [
                          [u, cut],
                          [cut, v],
                        ]
                      : [[u, v]]
                  );
                }
              }

              const split = prepShiftSplit(db, week, r);
              const removable = week.status === 'Draft' && !r.actualRecord && !dayClosed;

              pieces.forEach(([u, v], i) => {
                const isOverflowPiece = Boolean(
                  split && split.remaining > 0 && known && end != null && u >= end
                );
                const dragKind: DragPayload['kind'] = isOverflowPiece ? 'overflow' : 'run';
                const overShift = known && start != null && end != null && (u < start || v > end);

                const barText =
                  split && split.remaining > 0
                    ? `${r.skuCode || ''} · ${fmt(
                        end != null && u >= end ? split.remaining : split.achievable
                      )}${end != null && u >= end ? ' remaining' : ' achievable'}`
                    : i === 0 || v - u >= 45
                      ? `${r.batchRef || r.skuCode || ''}${
                          v - u >= 90 && r.juiceLitres != null ? ' · ' + fmt(r.juiceLitres) + ' L' : ''
                        }`
                      : '';

                const titleText = `${line} · ${r.skuCode || ''}${
                  r.batchRef ? ' (' + r.batchRef + ')' : ''
                } · ${
                  split && split.remaining > 0
                    ? end != null && u >= end
                      ? fmt(split.remaining) + ' btl remaining — drag to another day or queue'
                      : fmt(split.achievable) + ' btl achievable'
                    : `${fmt(r.unitsPlanned)} btl (${fmt(r.juiceLitres)} L)`
                } · ${prepDisplayTime(day, r.startAt!)}-${prepDisplayTime(day, r.finishAt!)}`;

                barElements.push(
                  <React.Fragment key={`piece-${r.id}-${i}`}>
                    <button
                      type="button"
                      className={`bot-timeline-run ${
                        line === 'Cutting Line' ? 'prep-cutting-bar' : ''
                      } ${r.carryFrom ? 'bot-carry-bar' : ''} ${
                        overShift ? 'bot-timeline-over' : ''
                      }`.trim()}
                      style={barStyle(u, v)}
                      disabled={Boolean(r.actualRecord)}
                      draggable={Boolean(!r.actualRecord && r.autoSchedule)}
                      onDragStart={(e) =>
                        onStartDrag({ kind: dragKind, id: r.id, weekId: week.id }, e)
                      }
                      onDragEnd={onEndDrag}
                      onClick={() => onEditRun(r.id)}
                      title={titleText}
                    >
                      {barText}
                    </button>
                    {removable && i === 0 ? (
                      <button
                        type="button"
                        className="bot-remove-bar"
                        style={{ left: `${pct(v)}%` }}
                        aria-label={`Remove ${r.skuCode} run`}
                        title="Remove this run from the plan"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteRun(r.id);
                        }}
                      >
                        ×
                      </button>
                    ) : null}
                  </React.Fragment>
                );
              });
            });

            const unknown = rs.filter((r) => !r.startAt || !r.finishAt);
            const isDropActive = dropTargetLine === line && activeDrag != null;

            return (
              <div key={line} className="bot-timeline-lane">
                <div className="bot-timeline-row">
                  <div
                    className="bot-line-caption"
                    title={
                      available == null
                        ? 'Unknown available hours'
                        : `${fmt(available / 60)} h available`
                    }
                  >
                    <strong>{line}</strong>
                    <small>
                      {shift.start || '—'}-{shift.end || '—'}
                    </small>
                    <small>{util} production load</small>
                    <small>
                      {available == null ? 'Unknown' : `${fmt(available / 60)} h`} available
                    </small>
                  </div>

                  <div
                    className={`bot-track ${isDropActive ? 'bot-drop-active' : ''}`}
                    data-bot-drop={!dayClosed ? 'true' : undefined}
                    onDragOver={(e) => {
                      if (dayClosed || !activeDrag) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = activeDrag.kind === 'sku' ? 'copy' : 'move';
                      if (dropTargetLine !== line) setDropTargetLine(line);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setDropTargetLine((prevLine) => (prevLine === line ? null : prevLine));
                      }
                    }}
                    onDrop={(e) => {
                      if (dayClosed || !activeDrag) return;
                      e.preventDefault();
                      setDropTargetLine(null);
                      const beforeId = computeDropBefore(
                        e.currentTarget,
                        e.clientX,
                        line,
                        activeDrag.kind === 'run' ? activeDrag.id : null
                      );
                      onDropOnTrack(activeDrag, day, line, beforeId);
                    }}
                  >
                    {ticks.map((t) => (
                      <i key={t} className="bot-tick" style={{ left: `${pct(t)}%` }} />
                    ))}
                    {known ? (
                      <>
                        <span className="bot-closed" style={barStyle(low, start)} />
                        <span className="bot-closed" style={barStyle(end, high)} />
                      </>
                    ) : null}
                    {barElements}
                    {mergedBreaks.map(([a, b], idx) => (
                      <span
                        key={`brk-${idx}`}
                        className="bot-timeline-break"
                        style={barStyle(a, b)}
                        title={`Break ${label(a)}-${label(b)}`}
                      />
                    ))}
                    {!rs.length ? (
                      <span className="bot-no-runs">No production planned</span>
                    ) : null}
                  </div>
                </div>

                {unknown.length > 0 ? (
                  <p className="warn hint">
                    Unresolved timing:{' '}
                    {unknown.map((r) =>
                      r.actualRecord ? (
                        <span key={r.id}>{r.skuCode} </span>
                      ) : (
                        <React.Fragment key={r.id}>
                          <button
                            type="button"
                            draggable={Boolean(r.autoSchedule)}
                            onDragStart={(e) =>
                              onStartDrag({ kind: 'run', id: r.id, weekId: week.id }, e)
                            }
                            onDragEnd={onEndDrag}
                            onClick={() => onResolveTiming(r.id)}
                          >
                            {r.skuCode} · {fmt(r.unitsPlanned)} btl · Resolve timing
                          </button>
                          {week.status === 'Draft' && !dayClosed ? (
                            <>
                              {' '}
                              <button
                                type="button"
                                aria-label={`Remove ${r.skuCode} run`}
                                title="Remove this run from the plan"
                                onClick={() => onDeleteRun(r.id)}
                              >
                                ×
                              </button>
                            </>
                          ) : null}{' '}
                        </React.Fragment>
                      )
                    )}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      <p className="hint">
        Production load excludes changeovers; available time deducts configured breaks. Missing
        L/h rates remain unresolved until set.
      </p>
    </div>
  );
}
