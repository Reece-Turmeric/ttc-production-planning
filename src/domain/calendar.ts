import type { PlanningDatabase, PlanningWeek } from './types';
import { validDate } from './utils';

export const DISPATCH_LOOKAHEAD_WEEKS = 2;

export function mondayOf(date: string): string {
  if (!validDate(date)) throw Error('Choose a valid date');
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export function currentMonday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (k: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === k)!.value;
  return mondayOf(`${part('year')}-${part('month')}-${part('day')}`);
}

export function shiftWeek(date: string, n: number): string {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 7 * n);
  return d.toISOString().slice(0, 10);
}

export function calendarWeeks(
  db: PlanningDatabase,
  current: string,
  selected: string,
  history: boolean
): string[] {
  return [
    ...new Set([
      ...Array.from({ length: 13 }, (_, i) => shiftWeek(current, i)),
      selected,
      ...db.weeks.filter((w) => w.mondayDate >= current || history).map((w) => w.mondayDate),
    ]),
  ]
    .filter(Boolean)
    .sort((a, b) => {
      if (a === current) return -1;
      if (b === current) return 1;
      const ap = a < current;
      const bp = b < current;
      return ap !== bp ? Number(ap) - Number(bp) : ap ? b.localeCompare(a) : a.localeCompare(b);
    });
}

export function weekDaysDomain(w: Pick<PlanningWeek, 'mondayDate'>): string[] {
  return Array.from({ length: 7 * (1 + DISPATCH_LOOKAHEAD_WEEKS) }, (_, i) =>
    new Date(Date.parse(w.mondayDate) + i * 86400000).toISOString().slice(0, 10)
  );
}

export function weekDays(w: Pick<PlanningWeek, 'mondayDate'>): [string, string][] {
  return weekDaysDomain(w).map((v) => [
    v,
    new Date(v + 'T12:00:00Z').toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }),
  ]);
}

export function bottlingDays(w: Pick<PlanningWeek, 'mondayDate'>): string[] {
  return Array.from({ length: 7 }, (_, i) =>
    new Date(Date.parse(w.mondayDate) + i * 86400000).toISOString().slice(0, 10)
  );
}

export function formatLongDate(day: string): string {
  return new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function formatShortDate(day: string): string {
  return new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}
