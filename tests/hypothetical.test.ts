import { describe, expect, it } from 'vitest';
import { bottlingBalance } from '../src/domain/bottling';
import { buildHppReport } from '../src/domain/hpp';
import { buildHypotheticalWeek, seedHypotheticalWeek } from '../src/domain/hypotheticalWeek';
import { handoverReview, materialReview, stockSnapshots } from '../src/domain/operations';
import { blank, reconciliation, validateBackup } from '../src/domain/planner';
import { prepBalance, prepLineName } from '../src/domain/pressing';

describe('Hypothetical week builder', () => {
  it('populates all five departments, Goods-In, requirements, and passes backup validation', () => {
    const db = blank();
    const week = seedHypotheticalWeek(db, '2026-12-07');

    expect(() => validateBackup(db)).not.toThrow();
    expect(week.manufacturing).toHaveLength(16);
    expect(week.manufacturing.reduce((s, r) => s + r.quantityBottles, 0)).toBe(151500);
    expect(week.dispatch.length).toBeGreaterThanOrEqual(6);
    expect(week.snapshots).toHaveLength(1);
    expect(week.opening).toHaveLength(2);
    expect(week.materials.length).toBe(10);

    // Every department has scheduled runs
    for (const dept of ['Pre-prep', 'Prep', 'Bottling', 'HPP', 'Fulfilment'] as const) {
      expect(week.runs.filter((r) => r.department === dept).length).toBeGreaterThan(0);
    }

    // Pressing & Cutting Line runs reconcile against all 16 SKUs with calculated start/finish & Julian codes
    const prepRuns = week.runs.filter((r) => r.department === 'Prep');
    const cuttingRuns = prepRuns.filter((r) => prepLineName(r) === 'Cutting Line');
    const pressRuns = prepRuns.filter((r) => prepLineName(r) === 'Press');
    expect(cuttingRuns).toHaveLength(16);
    expect(pressRuns).toHaveLength(16);
    expect(prepRuns.every((r) => Boolean(r.startAt && r.finishAt && r.batchRef))).toBe(true);
    expect(cuttingRuns.every((r) => r.bbd == null)).toBe(true);
    expect(pressRuns.every((r) => Boolean(r.bbd))).toBe(true);
    const prepBal = prepBalance(db, week);
    expect(prepBal.every((b) => b.pressRemaining === 0 && b.cutRemaining === 0)).toBe(true);

    // Bottling schedule fully reconciles against weekly requirements with calculated start/finish & BBD
    const bal = bottlingBalance(week);
    expect(bal.every((b) => b.remaining === 0)).toBe(true);
    const botRuns = week.runs.filter((r) => r.department === 'Bottling');
    expect(botRuns.every((r) => Boolean(r.startAt && r.finishAt && r.batchRef && r.bbd))).toBe(true);
    const monBee = botRuns.find((r) => r.skuCode === '01-BEE-60');
    expect(monBee?.batchRef).toBe('BEE6341'); // 2026-12-07 pressing = year 6 + day 341

    // Shared Bottling -> HPP integration models all bottling runs cleanly
    const hppReport = buildHppReport(db, week, week.hppPlan!);
    expect(hppReport.omitted).toHaveLength(0);
    expect(hppReport.runs).toHaveLength(botRuns.length);
    expect(hppReport.cleans.length).toBeGreaterThan(0); // Bovine runs require cleaning blocks

    // Reconciliation aligns Prep, Bottling, and HPP
    for (const req of week.manufacturing) {
      expect(reconciliation(week, req.skuCode, 'Prep')).toBe(req.quantityBottles);
      expect(reconciliation(week, req.skuCode, 'Bottling')).toBe(req.quantityBottles);
      expect(reconciliation(week, req.skuCode, 'HPP')).toBe(req.quantityBottles);
    }

    // Material review reflects ginger 25kg shortfall cleanly
    const snap = stockSnapshots(week)[0];
    const mat = materialReview(week, snap);
    const ginger = mat.find((m) => m.materialCode === 'RM-GING-RAW');
    expect(ginger?.shortfall).toBe(25);

    // Handover review resolves linked Prep batches cleanly
    const botHandovers = handoverReview(week, 'Bottling');
    expect(botHandovers.every((h) => h.candidates === 1)).toBe(true);

    // Replacing existing week preserves id cleanly
    const replaced = buildHypotheticalWeek(db, '2026-12-07', week.id);
    expect(replaced.id).toBe(week.id);
  });
});
