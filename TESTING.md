# Testing & Verification Guide

## Automated Test Commands

| Command | Tool | Scope |
|---|---|---|
| `npm test` | Vitest (`vitest run`) | Pure TypeScript domain & repository tests in `tests/*.test.ts` |
| `npm run lint` | TypeScript (`tsc --noEmit`) | Strict type-checking across both `src/` and `tests/` |
| `npm run build` | Vite (`vite build`) | Production bundle output to `dist/` |
| `npm run dev` | Vite (`vite --port=3000 --host=0.0.0.0`) | Local development & integrated preview |

## Automated Test Suites (`tests/`)

1. **`tests/calendar.test.ts`**
   - `mondayOf()` Monday normalization & invalid date rejection
   - `currentMonday()` `Europe/London` calendar calculation across BST/GMT midnight boundaries
   - `shiftWeek()` year rollovers, `calendarWeeks()` 13 virtual weeks & history filter, `weekDaysDomain()` (21 days), `bottlingDays()` (7 days)
2. **`tests/operations.test.ts`**
   - `parseStockSnapshotInput()` CSV & TSV parsing, valid units/dates, duplicate `(materialCode|batch|bestBefore)` rejection
   - `stockSnapshots()` reverse chronological sorting
   - `materialReview()` exact `(materialCode, unit)` match, `Unknown` vs `Eligible` vs `Not eligible`, completeness status warnings
   - `handoverReview()` `Prep` → `Bottling`, `Bottling` → `HPP`, `HPP` → `Fulfilment`, `prepRunId` & `upstreamRunId` links, `actualRecord` override, `Blocked` exclusion
   - `capacityReview()` net hours (`availableHours - downtimeHours`), overcapacity flags, cross-day unresolved runs
3. **`tests/supply.test.ts`**
   - `makeLocalRepository()` validated save/load round-trip & invalid JSON rejection
   - `parseWPV()` simple header, native row 1–4 layout, configured mapping, duplicate SKU error
   - `applyDemandGrid()` & `applySimpleDemand()` dispatch preservation, 21-day lookahead validation, audit events
   - `demandProducts()` retired SKU retention when week demand exists
4. **`tests/bottling.test.ts`**
   - `botCalculate()` / `botRecalculate()` shift start, break skipping, changeovers (`Same SKU`, `Format changeover`), `prepRunId` batch/pressingDate/BBD propagation, `Juice not ready at start` & `Beyond shift` warnings
   - `botMoveRun()` sequence insertion (`beforeId`), `botShiftSplit()`, `botReturnOverflow()`, `botMoveOverflow()`
   - `botCloseDay()` actuals capture keeping planned `quantityBottles`, `botCarryQueue()`, `botCarrySchedule()`, `botSetShift()` daily override
   - `workload()` (HPP cycle/clean math), `bottlingBalance()`, `botDispatchReview()`, `validateBackup()` full round-trip
5. **`tests/configuration.test.ts`**
   - `validateConfig()` schema bounds, wrong-department setting rejection
   - `applyConfig()` retire-instead-of-delete enforcement & revision parent chain
   - `restoreConfig()` safe rollback retaining newer items as retired (`active: false`)
   - `defaultsForRun()` validated-only defaults, SKU override precedence over resource defaults, retired item skip
   - `migrate()` v1 → v2 schema upgrade
6. **`tests/hpp.test.ts`**
   - `readHppPastePlan()` 14 Dec Excel paste totals, blank/0 claim defaults, Bovine detection
   - `readHppSharedBottlingPlan()` Bottling bridge, closed-day `actualRecord` override, `Blocked` exclusion, missing BPM overrides
   - `buildHppModel()` & `scheduleHpp()` transfer modes, basket sharing, non-vegan clean sequencing & carryover, `hppStagingQueue()`, `hppCarryoverFor()`
   - `simulateHppSandbox()` 31k baseline modeling, `buildSharedHppRuns()` `upstreamRunId` sync, `buildHppWorkbookSheets()` (10 sheets), `buildHppXlsxBytes()` ZIP signature, `buildSafeCsv()` formula escaping

## Manual Preview Verification Checklist

1. Open **Master Dashboard** and confirm links in **Operational workflow** open **Workflow & Handovers** and **Goods-In**.
2. On **Goods-In**, paste a sample CSV snapshot (`RM-TURM, B1, 2026-08-01, 100, kg, Eligible`), confirm save via modal dialog, and verify the snapshot appears in **Pre-prep** and **Workflow**.
3. On **Pre-prep**, add an **Ingredient requirements (manual)** entry and verify **Material demand vs dated count** computes indicative shortfall without auto-converting units.
4. On **Settings & Backup**, add daily available & downtime hours for an `HPP` resource, schedule or sync `HPP` runs, and confirm **Daily resource workload** on `HPP` updates net hours and remaining capacity.
5. On **Bottling**, test **Demo Demand**, plan runs, switch to **Timeline**, drag a run between lines/days, and verify recalculation + exportable backup JSON under **Settings & Backup**.
6. On **HPP**, toggle between **Shared Bottling** and **Pasted Excel** (`Load 14 Dec example`), test **SCADA & stops**, **What-if hours**, **Breaks & Cleaning**, **Operations workbench** tabs, **Export Excel**, **Sync HPP to week**, and **Send day to Sandbox** → **Hypothetical Sandbox**.

## V0.4.3 update
See [RELEASE-V0.4.3.md](RELEASE-V0.4.3.md) for current implementation, operating instructions, testing status and outstanding work. This update supersedes conflicting earlier descriptions.

## V0.4.5 update
See [PROJECT-DECISIONS.md](PROJECT-DECISIONS.md) for the authoritative development decisions and [RELEASE-V0.4.5.md](RELEASE-V0.4.5.md) for implemented scope and limitations. Earlier conflicting plans are superseded. No storage schema migration or live integration has been made.
