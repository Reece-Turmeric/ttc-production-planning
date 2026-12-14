# Known Issues & Deferred Work

## 1. Real WPV Workbook Import Bug (Deferred)
- **Status:** Known issue — intentionally deferred during V0.4.1 consolidation per project instructions.
- **Symptom:** Pasting directly from certain live WPV Excel workbooks can fail column/header detection or date matching (`parseWPV()` in `src/domain/utils.ts`). Existing CSV/TSV `SKU, Quantity`, configured column mapping, and row 1–4 mock formats continue to work and remain tested.
- **Next Action:** Inspect real anonymised WPV workbook pastes (merged headers, blank spacer rows, date cell formats, formula/formatted number cells) and repair `parseWPV()` in a dedicated Supply Chain import task.

## 2. Remaining Department Foundations Still At Prototype Level
- **Pre-prep, Prep (Pressing), and Fulfilment:** Currently use generic form/table planners (`DepartmentPlanner.tsx`) plus `Capacity`, `Handovers`, and `MaterialReview` overlays. They do not yet have interactive drag/drop timelines, pressing-to-bottling juice batch auto-generation, or Fulfilment Retail reservation enforcement (`Bottling` and `HPP` now have full domain planners).
- **Intentional Boundary:** Establish shared week contracts and upgrade departments cleanly one at a time.

## 3. Explicit Upstream Link UI (`upstreamRunId`)
- `ScheduleRun.upstreamRunId` is typed, supported by `handoverReview()`, preserved across edits/backups (`validateBackup()`), and automatically populated when syncing runs from the **HPP Workboard** (`buildSharedHppRuns()`).
- Manual run forms on `Fulfilment` do not yet expose a dropdown to pick a specific upstream `HPP` run ID; until added during department refinement, `handoverReview()` evaluates all non-blocked same-SKU upstream candidates in the week.

## 4. Unvalidated Workbook Reference Data
- Seeded configuration values in `src/data/references.ts` (`WORKBOOK_REFERENCE` / `BOTTLING_REFERENCE`) are marked `Unvalidated` (`bpm` medians from historical performance reports, unconfirmed trial SKU descriptions, `breaks: ''`, `nonvegan`/`format` changeovers `null`, `bbdBase: ''`).
- Planners must validate rates, changeovers, breaks, and shelf-life rules in **Configuration** and **Bottling settings** before relying on calculated timings operationally.

## 5. Single-Browser Local Storage Only
- Persistence currently uses browser `localStorage` (`ttc-planning-rebuild-01`) or an ephemeral in-memory fallback if storage is blocked in a restricted iframe/private window.
- Browser storage does not sync across devices or origins. Always use **Settings & Backup → Export backup** before switching browsers, origins, or clearing browser site data.

## V0.4.3 update
See [RELEASE-V0.4.3.md](RELEASE-V0.4.3.md) for current implementation, operating instructions, testing status and outstanding work. This update supersedes conflicting earlier descriptions.

## V0.4.5 update
See [PROJECT-DECISIONS.md](PROJECT-DECISIONS.md) for the authoritative development decisions and [RELEASE-V0.4.5.md](RELEASE-V0.4.5.md) for implemented scope and limitations. Earlier conflicting plans are superseded. No storage schema migration or live integration has been made.

## V0.4.6 update
See [RELEASE-V0.4.6.md](RELEASE-V0.4.6.md) → Known limits for the Goods-In import limits (weekly-only WPV totals, possible double counting with recipes plus an imported Production Enquiry, unit choices stored per browser, .xls not supported).
