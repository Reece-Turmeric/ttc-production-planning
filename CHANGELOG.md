# Changelog

## V0.4.6 — 14 December 2026 — Goods-In planning workbook, ingredient and stock imports
See [RELEASE-V0.4.6.md](RELEASE-V0.4.6.md). Hosted on GitHub Pages from this release.
- Goods-In has a drag-and-drop box for the week's ingredient sheet (.xlsx, .xlsm or .csv), read in the browser with no extra library.
- Recognises the Unleashed Production Enquiry export automatically: component rows (negative quantities) become dated material requirements using Assemble By, one line per assembly tagged with assembly number and SKU. Finished product rows and Total Cost are not imported. Product groups (02, 03, 033, 04) can be included or excluded.
- The export has no unit column. Agreed rule: confirmed materials first (03-HIM-SALT -> g; 02-VITA-MIX follows Unleashed, kg); description says Gram -> g; packaging (04) -> each; otherwise kg. A material's unit in material settings takes priority, and units can be changed per material before import (remembered in that browser). Large kg totals are highlighted for checking.
- Other sheets: pick the header row and which columns hold code, description, quantity, unit and date.
- Re-importing replaces the previous sheet's lines (hand-entered lines are kept); each import is recorded in the week's imports and audit events.
- Imported lines feed the Goods-In daily balance, the demand-vs-count review and Pre-prep suggested tasks. Warns if recipe-derived demand also exists (double counting).
- Goods-In has a second drop box, **Stock on site**, for the stock count sheet (Count Date, Product Code, Batch Code, Expiry Date, Quantity; header names matched loosely). Saved as a dated stock snapshot that gives the daily materials plan its opening balance. Repeated batch lines are added together; batches past expiry on the count date are kept as not eligible. Units are matched to the week's requirements for the same code (then material settings, saved choice, confirmed list; otherwise 04/05/06 codes each, everything else kg) and can be changed before saving. Re-importing a count for the same date replaces the earlier import; hand-entered counts are kept.
- Daily balance: uses the latest count dated on or before Monday (not only a Monday count). A count confirmed as complete with no line for a material means none on site (0); a count held in a different unit, an unconfirmed count or unknown eligibility stays Unknown with the reason shown. Stock is used soonest-expiry first and whatever is left of a batch drops out the day after its expiry, instead of a mid-week expiry making the whole material Unknown. The day view shows quantities expiring.
- Goods-In has a **Planning workbook** drop box for the Turmeric Planning workbook. It reads only five sheets (in under a second for the full workbook) and lets you tick which parts to apply: material settings from ProductsListUL (Unleashed base units) and Materials (min stock, MOQ, lead time); one Bottling recipe per current SKU from the BOM using Plan qty (Qty per bottle x Uplift), converting kg/g and L/mL where the BOM and Unleashed differ; the latest RMSL stock count on or before Monday as a full count; and this week's WPV volumes into Production Requirements (existing confirmation status kept, SKUs not in WPV left alone). Unit cost, total cost and the Cost sheet are never read. Material settings update both the master settings and the current week; preparation routes already set are kept.
- Confirmed units: 02-VITA-MIX follows Unleashed (kg); 03-HIM-SALT is grams (no base unit in Unleashed).
- The separate stock count box is folded into a small "Load a separate stock count instead — e.g. a mid-week recount" link under the Planning workbook box (the workbook's RMSL normally provides the stock).
- Mid-week counts: a confirmed full count dated after Monday restarts the daily balance on its date (taken as counted at the start of that day); earlier days keep the Monday count. Restarted days are marked ↻ in the daily plan. Unconfirmed mid-week counts are ignored.
- The ingredient box is titled "Weekly ingredient sheet (Production Enquiry for the week)".
- Tests use made-up fixtures only; no real export data is stored in the repo.

## V0.4.2 — Bottling-to-HPP Workboard & Sandbox Integration (10 December 2026)

Integrated the Bottling-to-HPP Planning Workboard and Hypothetical Sandbox directly into the TTC Operations Planning app (`HPP` page).

### Added
- **HPP Domain & Scheduling Engine (`src/domain/hpp.ts`)** — Dolav completion, basket packing (`mixed`, `run`, `dolav`), transfer release modes (`each`, `group`, `run`), transfer lag, sequencing (`manual`, `fifo`, `sku`, `priority`, `prioritySkus`), non-vegan clean scheduling/carryover, hourly staging queue, shared Bottling week bridge (`readHppSharedBottlingPlan()`), shared HPP sync (`buildSharedHppRuns()`), and Hypothetical Sandbox simulation (`simulateHppSandbox()`).
- **Zero-Dependency Workbook & CSV Exporters (`src/domain/hppExport.ts`)** — Generates the 10-sheet `.xlsx` OpenXML workbook (`Start Here`, `Operator Plan`, `HPP Weekly Plan`, `Dolav Arrivals`, `Arrival Intervals`, `HPP Hours`, `Cycle Detail`, `Cycle Loads`, `Open Workload`, `SCADA Settings`) and formula-safe CSV exports.
- **HPP Workboard, Sandbox & Accessible Dialogs (`src/modules/HppPlanner.tsx`, `src/modules/HppSandbox.tsx`, `src/modules/HppDialogs.tsx`)** — Weekly workload/shift cards, What-if hours preview, Breaks & Cleaning bar, multi-lane Daily Flow & Staging Queue timeline, 4-tab Operations Workbench (`Cycle & Basket Packing`, `Bottling Runs & Order`, `Dolav Arrivals`, `Arrivals by Interval`), Sandbox speed what-ifs + 12h stacked dolav chart, SCADA settings dialog, claim/BPM/priority SKU resolvers, Excel paste / 14 Dec sample loader, and **Sync HPP to week** bridge alongside shared-week Capacity, Handovers, and Opening carryover records.
- **HPP Test Suite (`tests/hpp.test.ts`)** — Covers Excel paste parsing, shared Bottling bridging with closed-day actuals, sequencing/cleans/carryover, Sandbox simulation, shared week sync, and `.xlsx`/CSV export generation.

## V0.4.1 — Consolidated Foundation (10 December 2026)

Consolidated the primary Google AI Studio React + TypeScript codebase with ChatGPT V0.4.0 capabilities without overwriting existing Bottling, Supply Chain, or Configuration modules.

### Added
- **Workflow & Handovers workspace (`src/modules/Foundations.tsx`)** — Stage-by-stage navigation (`Production Requirements` → `Goods-In` → `Pre-prep` → `Prep` → `Bottling` → `HPP` → `Fulfilment`), shared `MaterialReview`, and advisory `Handovers` tables (`Bottling`, `HPP`, `Fulfilment`).
- **Goods-In workspace (`src/modules/Foundations.tsx`)** — Dedicated RMSL dated stock snapshot intake, snapshot summary metrics, latest count detail table, and material requirement vs stock review shared with Pre-prep.
- **Cross-department domain logic (`src/domain/operations.ts`)** — `parseStockSnapshotInput()`, `stockSnapshots()`, `materialReview()`, `handoverReview()`, `weekWorkloads()`, and `capacityReview()`.
- **Daily Capacity & Handover integration (`src/modules/DepartmentPlanner.tsx`)** — Daily resource workload vs entered available/downtime hours on `Pre-prep`, `Prep`, `HPP`, and `Fulfilment`; upstream handover review on `HPP` and `Fulfilment`; `MaterialReview` and updated `Ingredient requirements (manual)` label on `Pre-prep`.
- **Dashboard workflow links (`src/modules/Dashboard.tsx`)** — Operational workflow panel linking directly to `Workflow` and `Goods-In`.
- **Automated Vitest test suite (`tests/*`)** — 5 test files (20 tests) covering calendar, operations/snapshots/handovers/capacity, supply chain/repository/WPV, bottling scheduling/breaks/changeovers/moves/overflow/day-closure/carryover, and configuration governance.
- **Project documentation** — `README.md`, `ARCHITECTURE.md`, `DATA-SCHEMA.md`, `ROADMAP.md`, `CHANGELOG.md`, `KNOWN-ISSUES.md`, `TESTING.md`, `HANDOVER.md`.

### Changed & Fixed
- **Strict TypeScript (`tsconfig.json`)** — Enabled `"strict": true` and verified zero errors across `src` and `tests`.
- **SKU-specific default precedence (`src/domain/configuration.ts`)** — Fixed `defaultsForRun()` to check the original run field (`r[key] == null`) rather than the mutated `result` object so SKU-specific validated overrides properly supersede resource-wide defaults.
- **Non-form metadata preservation (`src/App.tsx`)** — `handleStoreRecord()` now merges onto the existing record (`{ ...old, ...raw }`) so non-form fields like `upstreamRunId`, `prepRunId`, and `actualRecord` are never stripped during edits.
- **Dependency cleanup (`package.json`)** — Bumped version to `0.4.1`, removed unused AI/server dependencies (`@google/genai`, `express`, `dotenv`, `motion`, `lucide-react`, `tsx`), and added `vitest`.

## Earlier Versions (Summary)
- **V0.4.0** — ChatGPT reference implementation introducing Goods-In, Workflow, Capacity, Handovers, and unit tests.
- **V0.3.2** — Remaining React department, Bottling settings, timeline, and operations modules.
- **V0.3.1** — Supply Chain grid & Master Dashboard React migration.
- **V0.3.0** — Initial React/TypeScript foundation and repository abstraction.
- **V0.2.6** — Frozen single-file HTML reference prototype.

## V0.4.3 update
See [RELEASE-V0.4.3.md](RELEASE-V0.4.3.md) for current implementation, operating instructions, testing status and outstanding work. This update supersedes conflicting earlier descriptions.

## V0.4.4
See RELEASE-V0.4.4.md for daily capacity cards and Goods-In navigation changes.

## V0.4.5
- Added read-only Unleashed export staging and provisional mapping in Configuration.
- Recorded source ownership, MRP, revision governance, controlled documents, department boundaries, interface standards and implementation backlog.
- No live import, API or SharePoint integration; existing planning data unchanged.
