# Architecture Overview — V0.4.1

## Design Principles

1. **Pure TypeScript Domain Layer (`src/domain/*`)** — All calendar math, WPV parsing, bottling scheduling, changeover rules, workload calculations, material/capacity/handover reviews, configuration governance, and backup validation live in pure functions with zero React or DOM dependencies.
2. **Modular Feature Workspaces (`src/modules/*`)** — Each operational stage has its own focused React component(s), separated from shared UI primitives (`src/components/*`).
3. **Repository Abstraction (`src/data/repository.ts`)** — State loads and saves via `PlanningRepository` (`load()` / `save()`). Today this uses `localStorage` (falling back to temporary in-memory storage if browser storage is unavailable); future SharePoint/SPFx or API persistence can implement the same interface without rewriting domain rules or UI modules.
4. **Strict TypeScript (`tsconfig.json`)** — `"strict": true` enforced with zero `any` or `@ts-ignore` suppressions.

## File & Directory Map

```text
src/
├── App.tsx                     # Root application state, navigation, modal confirmations, persistence glue
├── main.tsx                    # React entry point
├── index.css                   # TTC styling & responsive grid/timeline layout
├── domain/
│   ├── types.ts                # Core database, week, run, snapshot, configuration & UI contract types
│   ├── utils.ts                # UID, deep clone, ISO date check, CSV/TSV parseGrid, parseWPV
│   ├── calendar.ts             # Europe/London currentMonday, Monday arithmetic, 13 virtual weeks, 21-day domain
│   ├── planner.ts              # blank(), createWeek(), draftForDate(), record(), workload(), validateBackup()
│   ├── supply.ts               # demandProducts(), wholeQty(), applyDemandGrid(), applySimpleDemand()
│   ├── bottling.ts             # Bottling scheduling, breaks, changeovers, moves, overflow, day closure, carryover
│   ├── configuration.ts        # Config schema validation, revision history, retire/restore, defaultsForRun(), migrate()
│   └── operations.ts           # parseStockSnapshotInput(), materialReview(), handoverReview(), capacityReview()
├── data/
│   ├── references.ts           # DEPARTMENT_FIELDS, WORKBOOK_REFERENCE, BOTTLING_REFERENCE, BOTTLING_DEMO_DEMAND
│   └── repository.ts           # StorageLike + PlanningRepository (ttc-planning-rebuild-01)
├── components/
│   ├── Shared.tsx              # Panel, MetricsGrid, DataTable
│   ├── ModalDialog.tsx         # Accessible ConfirmModal & PromptModal (zero window.alert/confirm/prompt)
│   └── RecordCrudSection.tsx   # Generic form & CRUD table driven by FieldSpec[]
└── modules/
    ├── Dashboard.tsx           # Master Dashboard & workflow entry points
    ├── Foundations.tsx         # GoodsIn, Workflow, MaterialReview, Capacity, Handovers
    ├── SupplyChain.tsx         # Production Requirements grid, WPV paste UI, dispatch records
    ├── DepartmentPlanner.tsx   # Pre-prep, Prep, HPP, Fulfilment planners + Pre-prep materials/snapshots
    ├── Operations.tsx          # SettingsPage (hours & JSON backup/restore), ConfigurationPage, WeekHistoryPage
    ├── Bottling.tsx            # Bottling demand queue, dispatch review, plan grid, day closure & carryover
    ├── BottlingTimeline.tsx    # Drag-and-drop & sequence-insertion visual timeline
    ├── BottlingDialogs.tsx     # Run create/edit modal, day shift override modal, day close actuals modal
    └── BottlingSettings.tsx    # Bottling line shifts, breaks, BPM rates, fill volumes, claims, BBD rules

tests/                          # Vitest pure domain test suites
├── calendar.test.ts
├── operations.test.ts
├── supply.test.ts
├── bottling.test.ts
└── configuration.test.ts
```

## Key Architectural Decisions in V0.4.1

- **Consolidated React State Flow:** `App.tsx` owns the active `PlanningDatabase`, `selectedDate`, and `commitWeek`/`persistDatabase` mutations, passing immutable cloned updates into `repository.save()` so invalid mutations fail validation before touching `localStorage`.
- **Non-Destructive Record Updates:** `handleStoreRecord` merges form fields onto the existing record (`old ? { ...old, ...raw } : { ...raw }`) so non-form metadata (`upstreamRunId`, `prepRunId`, `actualRecord`, `carryFrom`, `demoSample`) is preserved on edit.
- **Advisory Reviews Only:** `MaterialReview`, `Capacity`, and `Handovers` highlight shortfalls, missing hours, unconfirmed counts, and late upstream finishes without mutating downstream schedules or assuming stock/batch allocations.

## V0.4.3 update
See [RELEASE-V0.4.3.md](RELEASE-V0.4.3.md) for current implementation, operating instructions, testing status and outstanding work. This update supersedes conflicting earlier descriptions.

## V0.4.5 update
See [PROJECT-DECISIONS.md](PROJECT-DECISIONS.md) for the authoritative development decisions and [RELEASE-V0.4.5.md](RELEASE-V0.4.5.md) for implemented scope and limitations. Earlier conflicting plans are superseded. No storage schema migration or live integration has been made.
