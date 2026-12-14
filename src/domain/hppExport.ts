import {
  HPP_DAY,
  HPP_MIN,
  HPP_SCADA_SEED,
  HPP_SIZES,
  hppArrivalIntervals,
  hppBatchLabel,
  hppDayOf,
  hppFormatDate,
  hppFormatStamp,
  hppIsSharedJob,
  hppMachineMinutes,
  hppResolvedShift,
  hppRoundShare,
  hppSkuLabel,
  type HppBottlingRun,
  type HppCycleJob,
  type HppReport,
} from './hpp';

export type XlsxPrimitive = string | number;

export interface XlsxStyledCell {
  value: XlsxPrimitive;
  style: number;
}

export type XlsxCell = XlsxPrimitive | XlsxStyledCell | null | undefined;

export interface XlsxSheet {
  name: string;
  rows: XlsxCell[][];
  widths: number[];
  filter?: boolean;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const OPERATOR_HEADERS = [
  'Operators',
  'Lead Op',
  'SKU',
  'Claim',
  'Batch',
  'BBD',
  'Units',
  'Est. Dolavs',
  'Cycles',
  'Total Processing Time',
  'Start Time',
  'Forecast Complete',
  'Stage Complete',
];

const HPP_WEEKLY_HEADERS = [
  'Date',
  'Day',
  'Seq',
  'Start Time',
  'End Time',
  'Product Code',
  'Bottle Size (ml)',
  'Qty Units',
  'Est. Dolavs',
  'Units / Cycle',
  'Units / Hour',
  'HPP Hours',
  'Cycles Required',
  'Batch Code',
  'Supplier',
  'Break (mins)',
  'Notes',
  'Status',
];

export function buildSafeCsv(headers: string[], rows: (string | number)[][]): string {
  const escapeCell = (value: string | number): string => {
    let text = String(value);
    if (typeof value === 'string' && /^[=+\-@]/.test(text)) {
      text = `'${text}`;
    }
    return `"${text.replace(/"/g, '""')}"`;
  };
  return [headers, ...rows].map((row) => row.map(escapeCell).join(',')).join('\r\n');
}

const excelDate = (t: number): number => t / HPP_DAY + 25569;
const dayTime = (t: number | null): number | '' => (t === null ? '' : (t - hppDayOf(t)) / HPP_DAY);
const cellDate = (t: number): XlsxStyledCell => ({ value: excelDate(t), style: 2 });
const cellDateTime = (t: number | null): XlsxCell =>
  t === null ? '' : { value: excelDate(t), style: 3 };
const cellTime = (t: number | null): XlsxCell => (t === null ? '' : { value: dayTime(t), style: 4 });
const cellDuration = (seconds: number): XlsxStyledCell => ({ value: seconds / 86400, style: 5 });
const cellHeader = (value: string): XlsxStyledCell => ({ value, style: 1 });

const claimText = (r: HppBottlingRun): string =>
  r.kind === 'unknown'
    ? 'Check claim'
    : r.kind === 'nonvegan'
      ? r.claim && r.claim !== '0' && !/^vegan$/i.test(r.claim)
        ? r.claim
        : 'Non-vegan'
      : 'Vegan';

const batchValue = (r: HppBottlingRun): string | number =>
  /^\d{4}$/.test(r.batch) && r.batch[0] !== '0' ? Number(r.batch) : r.batch;

interface WorkbookPlanRow {
  run?: HppBottlingRun;
  day: number;
  ready?: number;
  start: number | null;
  end: number | null;
  units?: number;
  dolavs?: number;
  count: number;
  seconds: number;
  fragmented?: boolean;
  shared?: boolean;
}

function isJobItem(item: HppCycleJob | { start: number; end: number }): item is HppCycleJob {
  return 'run' in item && 'parts' in item;
}

function planningRows(report: HppReport): WorkbookPlanRow[] {
  const { runs, dolavs, jobs, scheduled, cleans, cfg } = report;
  if (cfg.order === 'manual') {
    return runs
      .map((run) => {
        const ds = dolavs.filter((d) => d.run === run);
        const count = jobs.reduce((sum, j) => sum + (j.parts.find((p) => p.run === run)?.share || 0), 0);
        const firstArrival = ds[0]?.arrival ?? run.startAt;
        return {
          run,
          day: hppDayOf(firstArrival),
          ready: firstArrival,
          start: null,
          end: null,
          units: run.qty,
          dolavs: ds.length,
          count,
          seconds: count * cfg.pace,
        };
      })
      .sort((a, b) => (a.ready ?? 0) - (b.ready ?? 0) || (a.run?.row ?? 0) - (b.run?.row ?? 0));
  }

  const blocks = new Map<string, WorkbookPlanRow>();
  const combined = [...scheduled, ...cleans].sort((a, b) => (a.start ?? 0) - (b.start ?? 0));

  for (const item of combined) {
    if (item.start === null || item.end === null) continue;
    const day = hppDayOf(item.start);
    if (!isJobItem(item)) {
      blocks.set(`clean-${item.start}`, {
        day,
        start: item.start,
        end: item.end,
        seconds: (item.end - item.start) / 1000,
        count: 0,
      });
      continue;
    }
    for (const part of item.parts) {
      const key = `${day}-${part.run.row}`;
      let block = blocks.get(key);
      if (!block) {
        block = {
          run: part.run,
          day,
          start: item.start,
          end: item.start,
          units: 0,
          dolavs: 0,
          count: 0,
          seconds: 0,
          fragmented: false,
          shared: false,
        };
        blocks.set(key, block);
      }
      if (block.end !== item.start) block.fragmented = true;
      block.shared = Boolean(block.shared || hppIsSharedJob(item));
      block.end = item.end;
      block.seconds += part.share * cfg.pace;
      block.units = (block.units ?? 0) + part.units;
      block.count += part.share;
      block.dolavs = (block.dolavs ?? 0) + [...part.dolavs].filter((d) => d.finish === item.end).length;
    }
  }

  return [...blocks.values()];
}

export function buildHppWorkbookSheets(report: HppReport, intervalMin = 30): XlsxSheet[] {
  const { cfg, runs, dolavs, jobs, days, notes } = report;
  const manual = cfg.order === 'manual';
  const plan = planningRows(report);

  const operator: XlsxCell[][] = [['', 'HPP — ONE-WEEK OPERATOR PLAN'], []];
  const legacy: XlsxCell[][] = [['', 'HPP Weekly Plan'], []];
  const overflow: string[][] = [];

  for (const date of days) {
    const daily = plan.filter((p) => p.day === date);
    const opRows = daily.filter((p): p is WorkbookPlanRow & { run: HppBottlingRun } => Boolean(p.run));
    if (opRows.length > 16) {
      overflow.push([`${hppFormatDate(date)} has ${opRows.length} operator entries. The destination has 16 slots.`]);
    }
    if (daily.length > 8) {
      overflow.push([`${hppFormatDate(date)} has ${daily.length} weekly HPP entries. The supplied Master has 8 slots.`]);
    }
    if (opRows.length && ![1, 2, 3, 4, 5].includes(new Date(date).getUTCDay())) {
      overflow.push([
        `${hppFormatDate(date)} has operator entries. The production workbook’s HPP tab has weekday blocks only.`,
      ]);
    }

    operator.push(['', cellHeader(hppFormatDate(date))], ['', ...OPERATOR_HEADERS.map(cellHeader)]);
    for (const p of opRows) {
      const r = p.run;
      operator.push([
        '',
        '',
        '',
        r.sku,
        claimText(r),
        batchValue(r),
        '',
        p.units ?? 0,
        p.dolavs ?? 0,
        hppRoundShare(p.count),
        cellDuration(p.seconds),
        cellTime(p.start),
        cellTime(p.end),
        '',
      ]);
    }
    operator.push([]);

    legacy.push(['', cellHeader(hppFormatDate(date))], ['', ...HPP_WEEKLY_HEADERS.map(cellHeader)]);
    daily.forEach((p, idx) => {
      const r = p.run;
      const memo = r
        ? `${r.line} · bottling row ${r.row}${
            manual
              ? ` · first dolav ${hppFormatStamp(p.ready ?? null)}`
              : p.shared
                ? ' · shared cycles, see Cycle Loads'
                : p.fragmented
                  ? ' · interleaved cycles, see Cycle Detail'
                  : ''
          }`
        : 'Non-vegan clean';

      legacy.push([
        '',
        cellDate(date),
        DAY_NAMES[new Date(date).getUTCDay()],
        idx + 1,
        cellTime(p.start),
        cellTime(p.end),
        r?.sku || 'CLEANING CYCLE',
        r?.size || '',
        r ? p.units ?? '' : '',
        r ? p.dolavs ?? '' : '',
        r ? cfg.basket[r.size] * cfg.perCycle : '',
        r ? Math.round((cfg.basket[r.size] * cfg.perCycle * 3600) / cfg.pace) : '',
        Math.round(p.seconds / 3.6) / 1000,
        hppRoundShare(p.count),
        r ? batchValue(r) : '',
        r ? '' : 'Internal',
        '',
        memo,
        r ? (manual ? 'Workload' : 'Forecast') : 'Clean',
      ]);
    });
    legacy.push([]);
  }

  const help: XlsxCell[][] = [
    [cellHeader('Bottling to HPP · Excel transfer')],
    [
      'Mode',
      manual
        ? 'Workload by first dolav arrival. HPP times are blank.'
        : 'Timed forecast. Cycles for the same source run are grouped by HPP day to fit the copy sheets. Times show first cycle start and last cycle finish. Cycle Detail shows any waits or interleaving.',
    ],
    ...(cfg.order === 'sku'
      ? [
          [
            'Running order',
            'Run by SKU. Ready cycles from the current SKU take priority. When switching, the planner prefers SKUs with all due loads ready. Shared cycles use one SKU.',
          ],
        ]
      : []),
    ...(cfg.prioritySkus.length
      ? [['Priority SKUs', `${cfg.prioritySkus.join(', ')} · Given the next eligible cycle when ready.`]]
      : []),
    [
      'Production HPP tab',
      'For the matching day, paste values separately into D (SKU), F (Batch), H (Units) and L (Start Time) from Operator Plan. Fill staffing and completion in the production workbook. Keep clean blocks in the schedule and use your existing clean entry process.',
    ],
    [
      'Standalone HPP Weekly Plan',
      'For the matching day, paste values separately into G (Product Code), I (Qty Units), O (Batch Code) and optionally R (Notes) from HPP Weekly Plan. Use C3 to set the destination week. Keep existing formula columns intact.',
    ],
    [
      'Timed rows with gaps',
      'The Start Time column is the first cycle start. Shared cycles can give two SKUs the same start time. Use Cycle Detail for the machine sequence and Cycle Loads for each SKU’s allocation.',
    ],
    [
      'Calculated fields',
      'The destination workbooks calculate their own dolav counts, cycles or times. Use the forecast values in this export to reference the settings and delivery timing used by the planner.',
    ],
    [
      'Dolav counts',
      'For a timed block, count shows dolavs completed in that block. Cycle shares and processing time are allocated by basket count. A mixed cycle appears once in Cycle Detail and is split by SKU, batch and run in Cycle Loads. Copy sheets remain one SKU per row.',
    ],
    [
      'Open workload',
      'In timed mode, unscheduled product is listed separately on Open Workload. In workload mode, all runs are already shown on the copy sheets.',
    ],
    [
      'Transfer and cycle settings',
      `${cfg.lag} min transfer · ${cfg.pace} sec/cycle · ${cfg.perCycle} baskets/cycle · ${cfg.startupMin ?? 60} min start-up · ${cfg.endCleanMin ?? 120} min end-of-shift clean · ${cfg.clean} min non-vegan CIP (same-shift only)${
        cfg.loadMode === 'mixed' ? ` · mix vegan tails within ${cfg.mixWait} min on the same day` : ''
      }`,
    ],
    [],
    ...overflow.map((row) => ['Template space', ...row]),
    ...notes.map((note) => ['Source check', note]),
  ];

  const arrivals: XlsxCell[][] = [
    [
      'Estimated HPP Arrival',
      'Bottling Ready',
      'Line',
      'Product Code',
      'Batch',
      'Dolav',
      'Fill',
      'Bottles',
      'Baskets',
      'Claim',
      'HPP Completion',
    ].map(cellHeader),
    ...dolavs.map((d) => [
      cellDateTime(d.arrival),
      cellDateTime(d.ready),
      d.run.line,
      d.run.sku,
      batchValue(d.run),
      d.id,
      d.part ? 'Part-filled' : 'Full',
      d.qty,
      d.baskets,
      claimText(d.run),
      cellDateTime(d.finish),
    ]),
  ];

  const ordered = [...report.jobs, ...report.cleans].sort(
    (a, b) => (a.start ?? (isJobItem(a) ? a.ready : 0)) - (b.start ?? (isJobItem(b) ? b.ready : 0))
  );
  const cycleRef = (idx: number): string => `C${String(idx + 1).padStart(3, '0')}`;

  const cycles: XlsxCell[][] = [
    [
      'Cycle ID',
      'Available From',
      'HPP Start',
      'HPP Finish',
      'Product Code / Task',
      'Batch',
      'Dolavs',
      'Baskets',
      'Units',
      'Status',
      'Loading',
    ].map(cellHeader),
    ...ordered.map((item, idx) => {
      if (!isJobItem(item)) {
        return [
          cycleRef(idx),
          cellDateTime(null),
          cellDateTime(item.start),
          cellDateTime(item.end),
          'Non-vegan clean',
          '',
          '',
          '',
          '',
          'Clean',
          '',
        ];
      }
      return [
        cycleRef(idx),
        cellDateTime(item.ready),
        cellDateTime(item.start),
        cellDateTime(item.end),
        hppSkuLabel(item),
        hppIsSharedJob(item) ? hppBatchLabel(item) : batchValue(item.run),
        [...new Set(item.loads.map((d) => d.id))].join(', '),
        item.loads.length,
        item.units,
        item.start !== null
          ? 'Forecast'
          : item.run.kind === 'unknown'
            ? 'Check claim'
            : manual
              ? 'Workload'
              : 'Open',
        hppIsSharedJob(item) ? 'Shared' : '',
      ];
    }),
  ];

  const loads: XlsxCell[][] = [
    [
      'Cycle ID',
      'Product Code',
      'Batch',
      'Bottling Line',
      'Dolavs',
      'Baskets',
      'Units',
      'Cycle Share',
      'Claim',
    ].map(cellHeader),
    ...ordered.flatMap((item, idx) =>
      isJobItem(item)
        ? item.parts.map((p) => [
            cycleRef(idx),
            p.run.sku,
            batchValue(p.run),
            p.run.line,
            [...p.dolavs].map((d) => d.id).join(', '),
            p.baskets,
            p.units,
            hppRoundShare(p.share),
            claimText(p.run),
          ])
        : []
    ),
  ];

  const open: XlsxCell[][] = [
    [
      'Bottling Date',
      'Line',
      'Product Code',
      'Batch',
      'Units Still to Schedule',
      'Cycle Share Still to Schedule',
      'Status',
    ].map(cellHeader),
  ];
  if (!manual) {
    for (const r of runs) {
      const pending = jobs.filter((j) => j.start === null).flatMap((j) => j.parts.filter((p) => p.run === r));
      if (pending.length) {
        open.push([
          cellDate(r.day),
          r.line,
          r.sku,
          batchValue(r),
          pending.reduce((n, p) => n + p.units, 0),
          hppRoundShare(pending.reduce((n, p) => n + p.share, 0)),
          r.kind === 'unknown' ? 'Check claim' : 'Outside planned schedule',
        ]);
      }
    }
  }

  const arrivalLines = [...new Set(dolavs.map((d) => d.run.line))].sort();
  const arrivalSummary: XlsxCell[][] = [
    ['Date', 'Interval Start', 'Interval End', ...arrivalLines, 'Total Dolavs', 'Bottles'].map(cellHeader),
    ...hppArrivalIntervals(dolavs, intervalMin).map(([start, items]) => [
      cellDate(hppDayOf(start)),
      cellDateTime(start),
      cellDateTime(start + intervalMin * HPP_MIN),
      ...arrivalLines.map((line) => items.filter((d) => d.run.line === line).length),
      items.length,
      items.reduce((sum, d) => sum + d.qty, 0),
    ]),
  ];

  const hours: XlsxCell[][] = [
    ['Date', 'HPP Status', 'Start Time', 'Finish Time', 'Start-up (min)', 'End Clean (min)', 'Net HPP Time'].map(cellHeader),
    ...days.map((date) => {
      const shift = hppResolvedShift(date, cfg);
      return [
        cellDate(date),
        shift ? 'Open' : 'Closed',
        shift ? cellTime(date + shift.start * HPP_MIN) : '',
        shift ? cellTime(date + shift.end * HPP_MIN) : '',
        shift ? shift.startupMin : '',
        shift ? shift.endCleanMin : '',
        cellDuration(hppMachineMinutes(date, cfg) * 60),
      ];
    }),
  ];

  const settingsSheet: XlsxCell[][] = [
    [
      'Bottle size (ml)',
      'Bottles per dolav used',
      'Bottles per basket used',
      'SCADA sample groups',
      'SCADA dolav median',
      'SCADA bottles per basket',
    ].map(cellHeader),
    ...HPP_SIZES.map((s) => [
      s,
      cfg.cap[s],
      cfg.basket[s],
      HPP_SCADA_SEED.stats[s].groups,
      HPP_SCADA_SEED.stats[s].dolav,
      HPP_SCADA_SEED.stats[s].ratio,
    ]),
  ];

  return [
    { name: 'Start Here', rows: help, widths: [32, 118] },
    { name: 'Operator Plan', rows: operator, widths: [3, 13, 13, 19, 16, 12, 13, 13, 13, 10, 24, 16, 19, 17] },
    {
      name: 'HPP Weekly Plan',
      rows: legacy,
      widths: [3, 15, 11, 7, 14, 14, 21, 17, 12, 12, 14, 14, 12, 14, 14, 13, 14, 45, 14],
    },
    {
      name: 'Dolav Arrivals',
      rows: arrivals,
      widths: [25, 24, 12, 18, 12, 14, 14, 12, 11, 14, 24],
      filter: true,
    },
    {
      name: 'Arrival Intervals',
      rows: arrivalSummary,
      widths: [16, 25, 25, ...arrivalLines.map(() => 14), 16, 14],
      filter: true,
    },
    { name: 'HPP Hours', rows: hours, widths: [18, 16, 17, 17, 16, 16, 18], filter: true },
    {
      name: 'Cycle Detail',
      rows: cycles,
      widths: [12, 24, 24, 24, 30, 34, 23, 10, 10, 16, 12],
      filter: true,
    },
    { name: 'Cycle Loads', rows: loads, widths: [12, 20, 15, 17, 25, 12, 12, 13, 15], filter: true },
    { name: 'Open Workload', rows: open, widths: [18, 11, 18, 12, 24, 24, 24], filter: true },
    { name: 'SCADA Settings', rows: settingsSheet, widths: [18, 25, 25, 22, 23, 25], filter: true },
  ];
}

const xlsxEnc = new TextEncoder();
const SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const PACKAGE_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function xmlEscape(s: string | number): string {
  return String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function excelCol(index: number): string {
  let letters = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

function isStyledCell(item: XlsxCell): item is XlsxStyledCell {
  return item !== null && typeof item === 'object' && 'value' in item && 'style' in item;
}

function sheetXML({ rows, widths, filter }: XlsxSheet): string {
  const last = `${excelCol(Math.max(...rows.map((r) => r.length), 1) - 1)}${Math.max(rows.length, 1)}`;
  const columns = widths
    .map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`)
    .join('');

  const data = rows
    .map((row, i) => {
      const cells = row
        .map((item, j) => {
          const styled = isStyledCell(item);
          const v = styled ? item.value : item;
          if (v === null || v === undefined || v === '') return '';
          const style = styled ? ` s="${item.style}"` : '';
          const base = `<c r="${excelCol(j)}${i + 1}"${style}`;
          return typeof v === 'number'
            ? `${base}><v>${v}</v></c>`
            : `${base} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(v)}</t></is></c>`;
        })
        .join('');
      return `<row r="${i + 1}">${cells}</row>`;
    })
    .join('');

  const view = filter
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '';
  return `<worksheet xmlns="${SHEET_NS}"><dimension ref="A1:${last}"/>${view}<cols>${columns}</cols><sheetData>${data}</sheetData>${
    filter && rows.length > 1 ? `<autoFilter ref="A1:${last}"/>` : ''
  }</worksheet>`;
}

export function buildHppXlsxEntries(sheets: XlsxSheet[]): [Uint8Array, Uint8Array][] {
  const relation = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${REL_NS}/${type}" Target="${target}"/>`;
  const override = (path: string, type: string) =>
    `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`;

  const styles = `<styleSheet xmlns="${SHEET_NS}"><numFmts count="4"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy hh:mm:ss"/><numFmt numFmtId="166" formatCode="hh:mm:ss"/><numFmt numFmtId="167" formatCode="[h]:mm:ss"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FF1A1613"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFE0C4"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>${[
    164, 165, 166, 167,
  ]
    .map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`)
    .join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${TYPES_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${override(
      'xl/workbook.xml',
      'sheet.main'
    )}${override('xl/styles.xml', 'styles')}${sheets
      .map((_, i) => override(`xl/worksheets/sheet${i + 1}.xml`, 'worksheet'))
      .join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${PACKAGE_NS}">${relation(
      'rId1',
      'officeDocument',
      'xl/workbook.xml'
    )}</Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${SHEET_NS}" xmlns:r="${REL_NS}"><bookViews><workbookView/></bookViews><sheets>${sheets
      .map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PACKAGE_NS}">${sheets
      .map((_, i) => relation(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`))
      .join('')}${relation(`rId${sheets.length + 1}`, 'styles', 'styles.xml')}</Relationships>`,
    'xl/styles.xml': styles,
  };

  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXML(s);
  });

  return Object.entries(files).map(([name, body]) => [
    xlsxEnc.encode(name),
    xlsxEnc.encode(`${XML_HEADER}${body}`),
  ]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildHppXlsxBytes(report: HppReport, intervalMin = 30): Uint8Array[] {
  const files = buildHppXlsxEntries(buildHppWorkbookSheets(report, intervalMin));
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  let centralSize = 0;

  for (const [name, body] of files) {
    const checksum = crc32(body);
    const local = new Uint8Array(30);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(12, 33, true);
    l.setUint32(14, checksum, true);
    l.setUint32(18, body.length, true);
    l.setUint32(22, body.length, true);
    l.setUint16(26, name.length, true);
    parts.push(local, name, body);

    const dir = new Uint8Array(46);
    const d = new DataView(dir.buffer);
    d.setUint32(0, 0x02014b50, true);
    d.setUint16(4, 20, true);
    d.setUint16(6, 20, true);
    d.setUint16(14, 33, true);
    d.setUint32(16, checksum, true);
    d.setUint32(20, body.length, true);
    d.setUint32(24, body.length, true);
    d.setUint16(28, name.length, true);
    d.setUint32(42, offset, true);
    central.push(dir, name);

    offset += local.length + name.length + body.length;
    centralSize += dir.length + name.length;
  }

  const trailer = new Uint8Array(22);
  const t = new DataView(trailer.buffer);
  t.setUint32(0, 0x06054b50, true);
  t.setUint16(8, files.length, true);
  t.setUint16(10, files.length, true);
  t.setUint32(12, centralSize, true);
  t.setUint32(16, offset, true);

  return [...parts, ...central, trailer];
}
