import React, { useEffect, useState } from 'react';
import { DataTable, Panel, type TableCell } from '../components/Shared';
import { botBreaks, botMinutes, botRecalculate, botSettings } from '../domain/bottling';
import { configForWeek } from '../domain/configuration';
import type {
  BbdBase,
  BottlingLineSetting,
  BottlingProductSetting,
  BottlingSettings as BottlingSettingsModel,
  PlanningDatabase,
  PlanningWeek,
} from '../domain/types';
import { clone } from '../domain/utils';

export function BottlingSettings({
  db,
  week,
  onBack,
  onSave,
  onNotify,
}: {
  db: PlanningDatabase;
  week: PlanningWeek;
  onBack: () => void;
  onSave: (nextWeek: PlanningWeek, nextDefaults: BottlingSettingsModel) => void;
  onNotify: (title: string, message: string) => void;
}) {
  const initial = botSettings(db, week);
  const c = configForWeek(db, week);

  const lines = [
    ...new Set([
      ...Object.keys(initial.lines),
      ...c.resources.filter((x) => x.department === 'Bottling' && x.active).map((x) => x.id),
    ]),
  ];
  const skus = [
    ...new Set([
      ...Object.keys(initial.products),
      ...c.products.filter((x) => x.active).map((x) => x.skuCode),
      ...week.manufacturing.map((x) => x.skuCode),
    ]),
  ].sort();

  const [draft, setDraft] = useState<BottlingSettingsModel>(() => clone(initial));

  useEffect(() => {
    setDraft(clone(botSettings(db, week)));
  }, [db, week]);

  const setLineField = (
    line: string,
    key: keyof BottlingLineSetting,
    raw: string,
    isNumeric: boolean
  ) => {
    setDraft((prev) => {
      const next = clone(prev);
      next.lines[line] ??= {
        start: '07:00',
        end: '16:30',
        change: 15,
        nonvegan: null,
        format: null,
        staff: 3,
        lead: null,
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

  const setProductField = (
    sku: string,
    key: keyof BottlingProductSetting,
    raw: string
  ) => {
    setDraft((prev) => {
      const next = clone(prev);
      next.products[sku] ??= {};
      if (key === 'claim') {
        next.products[sku].claim = raw.trim() || null;
      } else {
        (next.products[sku] as unknown as Record<string, unknown>)[key] =
          raw.trim() === '' ? null : Number(raw);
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
        for (const numKey of ['change', 'nonvegan', 'format', 'staff', 'lead'] as const) {
          const val = l[numKey];
          if (val !== null && (!Number.isFinite(val) || val < 0)) {
            throw Error('Invalid line setting');
          }
        }
        for (const intKey of ['staff', 'lead'] as const) {
          const val = l[intKey];
          if (val !== null && !Number.isSafeInteger(val)) {
            throw Error('Staff counts must be whole numbers');
          }
        }
      }
      for (const p of Object.values(s.products)) {
        if (p.fillMl != null && (!Number.isFinite(p.fillMl) || p.fillMl < 0)) {
          throw Error('Invalid fill ml');
        }
        if (p.bbdDays != null && (!Number.isInteger(p.bbdDays) || p.bbdDays < 0)) {
          throw Error('Shelf life must be whole days');
        }
      }
      for (const rVal of Object.values(s.rates)) {
        if (rVal != null && (!Number.isFinite(rVal) || rVal < 0)) {
          throw Error('Invalid target BPM');
        }
      }
      if (s.ibcLitres != null && (!Number.isFinite(s.ibcLitres) || s.ibcLitres < 0)) {
        throw Error('Invalid IBC litres');
      }

      const nextWeek = clone(week);
      const old = nextWeek.bottlingSettings || null;
      nextWeek.bottlingSettings = s;
      nextWeek.events.push({
        recordId: nextWeek.id,
        oldValue: old,
        newValue: clone(s),
        reason: 'Week Bottling settings',
        timestamp: new Date().toISOString(),
      });
      botRecalculate(db, nextWeek);
      onSave(nextWeek, clone(s));
      onBack();
    } catch (err) {
      onNotify('Invalid settings', err instanceof Error ? err.message : String(err));
    }
  };

  const lineRows: TableCell[][] = lines.map((l) => {
    const x = draft.lines[l] || ({} as Partial<BottlingLineSetting>);
    const cols: [keyof BottlingLineSetting, 'time' | 'text' | 'number'][] = [
      ['start', 'time'],
      ['end', 'time'],
      ['change', 'number'],
      ['nonvegan', 'number'],
      ['format', 'number'],
      ['staff', 'number'],
      ['lead', 'number'],
      ['breaks', 'text'],
    ];
    return [
      l,
      ...cols.map(([k, t]) => (
        <input
          key={`${l}-${k}`}
          aria-label={`line|${l}|${k}`}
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

  const productRows: TableCell[][] = skus.map((k) => {
    const p = draft.products[k] || {};
    return [
      k,
      <input
        key={`${k}-claim`}
        aria-label={`product|${k}|claim`}
        type="text"
        value={p.claim ?? ''}
        style={{ width: 110 }}
        onChange={(e) => setProductField(k, 'claim', e.target.value)}
      />,
      <input
        key={`${k}-fillMl`}
        aria-label={`product|${k}|fillMl`}
        type="number"
        min={0}
        step="any"
        value={p.fillMl ?? ''}
        style={{ width: 110 }}
        onChange={(e) => setProductField(k, 'fillMl', e.target.value)}
      />,
      <input
        key={`${k}-bbdDays`}
        aria-label={`product|${k}|bbdDays`}
        type="number"
        min={0}
        step={1}
        value={p.bbdDays ?? ''}
        style={{ width: 110 }}
        onChange={(e) => setProductField(k, 'bbdDays', e.target.value)}
      />,
    ];
  });

  const rateRows: TableCell[][] = skus.map((k) => [
    k,
    ...lines.map((l) => (
      <input
        key={`${l}|${k}`}
        aria-label={`rate|${l}|${k}`}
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
        Back to Bottling
      </button>
      <p>
        Daily shift times can be overridden in each day of the Bottling plan. These line defaults
        apply where no daily override exists. Save updates this draft week and defaults for future
        weeks; existing saved weeks are unchanged. Workbook target BPM, claim, fill and shelf life
        are unconfirmed. Trial defaults: 07:00-16:30, 15 min standard changeover, 3 operators; not
        approved. Blank means unknown. Breaks blank = no break allowance entered.
      </p>

      <form id="botSettingsForm" onSubmit={handleSubmit}>
        <Panel title="Default line settings">
          <DataTable
            headers={[
              'Line',
              'Start',
              'End',
              'Standard min',
              'Non-vegan min',
              'Format min',
              'Prod OP',
              'Lead OP',
              'Breaks (HH:MM-HH:MM, …)',
            ]}
            rows={lineRows}
          />
        </Panel>

        <Panel title="Product settings">
          <DataTable
            headers={['SKU', 'Claim', 'Fill ml', 'Shelf life days']}
            rows={productRows}
          />
        </Panel>

        <Panel title="Target BPM matrix">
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
            <label>
              BBD date basis
              <select
                value={draft.bbdBase}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, bbdBase: e.target.value as BbdBase }))
                }
              >
                <option value="">Unconfirmed</option>
                <option value="pressing">Pressing date</option>
                <option value="bottling">Bottling date</option>
              </select>
            </label>
          </div>
          <p>
            Choosing a date basis calculates BBD as date + shelf-life days; confirm convention with
            Technical.
          </p>
        </Panel>

        <button className="primary" type="submit">
          Save settings &amp; recalculate
        </button>
      </form>
    </>
  );
}
