import React, { useEffect, useState } from 'react';
import { DataTable, Panel, type TableCell } from '../components/Shared';
import { botBreaks, botMinutes, botSettings } from '../domain/bottling';
import { configForWeek } from '../domain/configuration';
import { prepRecalculate, prepSettings } from '../domain/pressing';
import type {
  PlanningDatabase,
  PlanningWeek,
  PressingLineSetting,
  PressingSettings as PressingSettingsModel,
} from '../domain/types';
import { clone } from '../domain/utils';

export function PressingSettings({
  db,
  week,
  onBack,
  onSave,
  onNotify,
}: {
  db: PlanningDatabase;
  week: PlanningWeek;
  onBack: () => void;
  onSave: (nextWeek: PlanningWeek, nextDefaults: PressingSettingsModel) => void;
  onNotify: (title: string, message: string) => void;
}) {
  const initial = prepSettings(db, week);
  const c = configForWeek(db, week);
  const b = botSettings(db, week);

  const lines = [
    ...new Set([
      'Cutting Line',
      'Press',
      ...Object.keys(initial.lines),
      ...c.resources.filter((x) => x.department === 'Prep' && x.active).map((x) => x.id),
    ]),
  ];
  const skus = [
    ...new Set([
      ...Object.keys(b.products),
      ...c.products.filter((x) => x.active).map((x) => x.skuCode),
      ...week.manufacturing.map((x) => x.skuCode),
    ]),
  ].sort();

  const [draft, setDraft] = useState<PressingSettingsModel>(() => clone(initial));

  useEffect(() => {
    setDraft(clone(prepSettings(db, week)));
  }, [db, week]);

  const setLineField = (
    line: string,
    key: keyof PressingLineSetting,
    raw: string,
    isNumeric: boolean
  ) => {
    setDraft((prev) => {
      const next = clone(prev);
      next.lines[line] ??= {
        start: line === 'Cutting Line' ? '05:30' : '06:00',
        end: line === 'Cutting Line' ? '16:30' : '17:00',
        change: 15,
        nonvegan: 30,
        staff: 2,
        lead: 1,
        breaks: '',
      };
      if (isNumeric) {
        (next.lines[line] as unknown as Record<string, unknown>)[key] =
          raw.trim() === '' ? null : Number(raw);
      } else {
        (next.lines[line] as unknown as Record<string, unknown>)[key] = raw;
      }
      return next;
    });
  };

  const setRate = (line: string, sku: string, raw: string) => {
    setDraft((prev) => {
      const next = clone(prev);
      next.rates[`${line}|${sku}`] = raw.trim() === '' ? null : Number(raw);
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (week.status !== 'Draft') throw Error('Only draft weeks can change settings');
      const s = clone(draft);
      for (const l of Object.values(s.lines)) {
        botBreaks(l.breaks);
        if (l.start && l.end && (botMinutes(l.end) ?? 0) <= (botMinutes(l.start) ?? 0)) {
          throw Error('End must follow start');
        }
        for (const numKey of ['change', 'nonvegan', 'staff', 'lead'] as const) {
          const val = l[numKey];
          if (val !== null && (!Number.isFinite(val) || val < 0)) {
            throw Error('Invalid machine setting');
          }
        }
        for (const intKey of ['staff', 'lead'] as const) {
          const val = l[intKey];
          if (val !== null && !Number.isSafeInteger(val)) {
            throw Error('Staff counts must be whole numbers');
          }
        }
      }
      for (const rVal of Object.values(s.rates)) {
        if (rVal != null && (!Number.isFinite(rVal) || rVal < 0)) {
          throw Error('Invalid target L/h rate');
        }
      }
      if (s.ibcLitres != null && (!Number.isFinite(s.ibcLitres) || s.ibcLitres < 0)) {
        throw Error('Invalid IBC litres');
      }

      const nextWeek = clone(week);
      const old = nextWeek.pressingSettings || null;
      nextWeek.pressingSettings = s;
      nextWeek.events.push({
        recordId: nextWeek.id,
        oldValue: old,
        newValue: clone(s),
        reason: 'Week Pressing settings',
        timestamp: new Date().toISOString(),
      });
      prepRecalculate(db, nextWeek);
      onSave(nextWeek, clone(s));
      onBack();
    } catch (err) {
      onNotify('Invalid settings', err instanceof Error ? err.message : String(err));
    }
  };

  const lineRows: TableCell[][] = lines.map((l) => {
    const x = draft.lines[l] || ({} as Partial<PressingLineSetting>);
    const cols: [keyof PressingLineSetting, 'time' | 'text' | 'number'][] = [
      ['start', 'time'],
      ['end', 'time'],
      ['change', 'number'],
      ['nonvegan', 'number'],
      ['staff', 'number'],
      ['lead', 'number'],
      ['breaks', 'text'],
    ];
    return [
      l,
      ...cols.map(([k, t]) => (
        <input
          key={`${l}-${k}`}
          aria-label={`press-line|${l}|${k}`}
          type={t}
          min={t === 'number' ? 0 : undefined}
          step={t === 'number' ? 'any' : undefined}
          value={x[k] ?? ''}
          style={{ width: 110 }}
          onChange={(e) => setLineField(l, k, e.target.value, t === 'number')}
        />
      )),
    ];
  });

  const rateRows: TableCell[][] = skus.map((k) => [
    k,
    ...lines.map((l) => (
      <input
        key={`${l}|${k}`}
        aria-label={`press-rate|${l}|${k}`}
        type="number"
        min={0}
        step="any"
        value={draft.rates[`${l}|${k}`] ?? ''}
        style={{ width: 110 }}
        onChange={(e) => setRate(l, k, e.target.value)}
      />
    )),
  ]);

  return (
    <>
      <button type="button" onClick={onBack}>
        Back to Pressing
      </button>
      <p>
        Daily shift times can be overridden on each day of the Pressing &amp; cutting plan. These
        machine defaults apply where no daily override exists. Saving updates this draft week and
        defaults for future weeks. Product fill ml, claim, and shelf life are shared with Bottling
        settings.
      </p>

      <form id="pressSettingsForm" onSubmit={handleSubmit}>
        <Panel title="Default machine & line settings">
          <DataTable
            headers={[
              'Line / machine',
              'Start',
              'End',
              'Standard min',
              'Non-vegan min',
              'Prod OP',
              'Lead OP',
              'Breaks (HH:MM-HH:MM, …)',
            ]}
            rows={lineRows}
          />
        </Panel>

        <Panel title="Target L/h throughput matrix">
          <DataTable headers={['SKU', ...lines]} rows={rateRows} />
        </Panel>

        <Panel title="General settings">
          <div className="formgrid">
            <label>
              IBC working litres
              <input
                type="number"
                min={0}
                step="any"
                value={draft.ibcLitres ?? ''}
                style={{ width: 110 }}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    ibcLitres: e.target.value.trim() === '' ? null : Number(e.target.value),
                  }))
                }
              />
            </label>
          </div>
        </Panel>

        <button className="primary" type="submit">
          Save settings &amp; recalculate
        </button>
      </form>
    </>
  );
}
