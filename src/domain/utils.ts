import type { ConfigMapping, WpvPreview, WpvRow } from './types';

export function uid(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    Date.now().toString(36) + Math.random().toString(36).slice(2)
  );
}

export function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

export function validDate(x: string | null | undefined): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(x || '') &&
    !Number.isNaN(Date.parse(x!)) &&
    new Date(x!).toISOString().slice(0, 10) === x
  );
}

/**
 * Computes the 4-digit manufacturing Julian day code (<last year digit><3-digit day of year>)
 * from an ISO date or datetime string (e.g. "2026-11-30" -> "6334").
 */
export function julianDayCode(dateOrStamp: string | null | undefined): string | null {
  const datePart = (dateOrStamp || '').trim().slice(0, 10);
  if (!validDate(datePart)) return null;
  const [year, month, day] = datePart.split('-').map(Number);
  const startOfYear = Date.UTC(year, 0, 1);
  const targetDay = Date.UTC(year, month - 1, day);
  const dayOfYear = Math.floor((targetDay - startOfYear) / 86400000) + 1;
  return `${year % 10}${String(dayOfYear).padStart(3, '0')}`;
}

/**
 * Extracts the family/flavour code from an SKU (e.g. "01-BEE-60" -> "BEE", "01-VITC-420" -> "VITC").
 */
export function skuBatchPrefix(skuCode: string | null | undefined): string {
  const raw = (skuCode || '').trim().toUpperCase();
  if (!raw) return '';
  const parts = raw.split('-').filter(Boolean);
  let token = parts[0] || '';
  if (parts.length >= 3) {
    token = parts[1];
  } else if (parts.length === 2) {
    token = /^\d+$/.test(parts[0]) ? parts[1] : parts[0];
  }
  return token.replace(/[^A-Z0-9]/g, '');
}

/**
 * Builds the pressing batch code from SKU name + Julian pressing date (e.g. "01-BEE-60" + "2026-11-30" -> "BEE6334").
 */
export function formatJulianBatch(
  skuCode: string | null | undefined,
  pressingDateOrStamp: string | null | undefined
): string | null {
  const prefix = skuBatchPrefix(skuCode);
  const julian = julianDayCode(pressingDateOrStamp);
  if (!prefix || !julian) return null;
  return `${prefix}${julian}`;
}

export function plainText(s: unknown): s is string {
  return typeof s === 'string' && s.trim().length > 0 && s.length <= 250 && !/[<>\r\n]/.test(s);
}

export function fmt(n: number | null | undefined): string {
  return n == null ? '—' : Number(n).toLocaleString('en-GB', { maximumFractionDigits: 2 });
}

export function parseGrid(s: string): string[][] {
  const sep = s.includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let v = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') {
      if (q && s[i + 1] === '"') {
        v += '"';
        i++;
      } else {
        q = !q;
      }
    } else if (!q && c === sep) {
      row.push(v.trim());
      v = '';
    } else if (!q && c === '\n') {
      row.push(v.trim());
      rows.push(row);
      row = [];
      v = '';
    } else if (c !== '\r') {
      v += c;
    }
  }
  if (q) throw Error('Unclosed quote');
  row.push(v.trim());
  rows.push(row);
  return rows;
}

export function dateCell(s: string): string {
  if (/^\d{5}$/.test(s)) {
    return new Date((Number(s) - 25569) * 86400000).toISOString().slice(0, 10);
  }
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : s;
}

export function parseWPV(
  text: string,
  monday: string,
  mapping?: ConfigMapping
): WpvPreview {
  const rows = parseGrid(text);
  let col = 1;
  let start = 1;
  const header = rows.findIndex(
    (r) => r.some((c) => c.toLowerCase() === 'code') && r.some((c) => c.toLowerCase() === 'min prod')
  );
  let code = 0;
  if (header >= 0) {
    code = rows[header].findIndex((c) => c.toLowerCase() === 'code');
    col = rows[0].findIndex((c) => dateCell(c) === monday);
    if (col < 0) throw Error('Selected Monday not found in WPV row 1');
    start = header + 1;
  } else if (mapping) {
    code = rows[0].findIndex((c) => c.toLowerCase() === mapping.skuHeader.toLowerCase());
    col = rows[0].findIndex((c) => c.toLowerCase() === mapping.quantityHeader.toLowerCase());
    if (code < 0 || col < 0) throw Error('Missing configured WPV columns');
  } else if (!/^(sku|sku code|code|skucode)$/i.test(rows[0][0] || '')) {
    throw Error('Use WPV rows 1-4 or header SKU, Quantity');
  }

  const out: WpvRow[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  for (let i = start; i < rows.length; i++) {
    const sku = rows[i][code];
    const v = rows[i][col];
    if (!sku || /^total/i.test(sku)) {
      if (rows[i].some(Boolean)) warnings.push('Row ' + (i + 1) + ' excluded');
      continue;
    }
    if (v == null || v === '') {
      warnings.push(sku + ': blank, not imported');
      continue;
    }
    const n = Number(v.replace(/,/g, ''));
    if (!Number.isInteger(n) || n < 0 || seen.has(sku.toUpperCase())) {
      throw Error('Invalid or duplicate SKU row ' + (i + 1));
    }
    seen.add(sku.toUpperCase());
    out.push({ skuCode: sku.toUpperCase(), quantityBottles: n });
  }
  if (!out.length) throw Error('No usable quantities');
  return { out, warnings };
}
