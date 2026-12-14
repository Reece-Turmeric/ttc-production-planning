import { describe, expect, it } from 'vitest';
import {
  bottlingDays,
  calendarWeeks,
  currentMonday,
  mondayOf,
  shiftWeek,
  weekDays,
  weekDaysDomain,
} from '../src/domain/calendar';
import { blank, createWeek } from '../src/domain/planner';

describe('calendar helpers', () => {
  it('computes Monday of any valid ISO date and rejects invalid dates', () => {
    expect(mondayOf('2026-06-28')).toBe('2026-06-22');
    expect(mondayOf('2026-06-29')).toBe('2026-06-29');
    expect(mondayOf('2026-01-01')).toBe('2025-12-29');
    expect(() => mondayOf('2026-02-30')).toThrow('Choose a valid date');
  });

  it('uses Europe/London calendar date across BST midnight boundaries', () => {
    // 23:30 UTC on Sunday 28 June is 00:30 BST on Monday 29 June in London
    expect(currentMonday(new Date('2026-06-28T23:30:00Z'))).toBe('2026-06-29');
    // 23:30 UTC on Sunday 13 Dec is still 23:30 GMT on Sunday 13 Dec in London
    expect(currentMonday(new Date('2026-12-13T23:30:00Z'))).toBe('2026-12-07');
  });

  it('shifts weeks cleanly across year rollover', () => {
    expect(shiftWeek('2026-12-28', 1)).toBe('2027-01-04');
    expect(shiftWeek('2026-01-05', -1)).toBe('2025-12-29');
  });

  it('generates 13 virtual future weeks plus selected and optionally historical stored weeks', () => {
    const db = blank();
    createWeek(db, '2026-06-08'); // past relative to 2026-06-29
    createWeek(db, '2026-10-05'); // beyond 13 weeks

    const withoutHistory = calendarWeeks(db, '2026-06-29', '2026-06-29', false);
    expect(withoutHistory).toHaveLength(14); // 13 virtual + 2026-10-05
    expect(withoutHistory[0]).toBe('2026-06-29');
    expect(withoutHistory).not.toContain('2026-06-08');
    expect(withoutHistory).toContain('2026-10-05');

    const withHistory = calendarWeeks(db, '2026-06-29', '2026-06-29', true);
    expect(withHistory).toContain('2026-06-08');
  });

  it('builds a 21-day dispatch domain and 7-day bottling domain', () => {
    const week = { mondayDate: '2026-06-29' };
    const domain = weekDaysDomain(week);
    expect(domain).toHaveLength(21);
    expect(domain[0]).toBe('2026-06-29');
    expect(domain[20]).toBe('2026-07-19');
    expect(weekDays(week)).toHaveLength(21);

    const bDays = bottlingDays(week);
    expect(bDays).toHaveLength(7);
    expect(bDays[6]).toBe('2026-07-05');
  });
});
