# TTC Operations Planning V0.3.2-alpha

Development baseline, not an operational release. All existing screens now render using native React components. The old HTML UI bridge is removed. The original, tested-in-parts calculation and validation routines are retained in `src/domain/planner.js` with a TypeScript command declaration; full strict typing of those internal routines is deferred. The data schema remains version 2.

## Run on Windows
Extract to a new folder, retain V0.3.1 as rollback, and stop the old dev server first. From PowerShell in this project folder:

```
npm.cmd install
npm.cmd run build
npm.cmd test
npm.cmd run dev
```

Node 22 recommended. Use the URL printed by Vite. `npm.cmd run preview` previews the built `dist` directory. No compiled distribution supplied because React/Vite dependencies are unavailable in the creation environment.

## What changed
- Native React: Bottling, Bottling settings, Pre-prep, Prep, HPP, Fulfilment, Settings/backup, Configuration and Week history, alongside existing Supply Chain and Dashboard.
- Bottling: timeline lanes, drag/drop, run editor, daily shift override, recalculation, timing resolution, actuals, carryover, overflow, trial demand, editable settings and dispatch warning review.
- Shared department forms, stock snapshots, weekly opening availability, workload and demand; configuration drafts and revision history.
- A UI-independent planner controller publishes snapshots and validates detached candidates before saving. No duplicate database. Browser APIs remain for ordinary file export, confirmation and storage.
- Original CSS and V0.2.6 reference retained. Some interaction/layout details differ from the old reference (e.g. simplified timeline positioning, confirmation dialogs, timing editor and action placement); exact visual and interaction parity is not asserted.

## Open development issues
- WPV import is known not to work correctly for the user's real workbook; explicitly deferred.
- Full React compile and browser testing pending. The headless workflow passed; React drag/drop, dialog focus, responsive layout and detailed parity are not yet verified. Queue drops open the run editor; the new run appends on the selected line (drop insertion for new runs is deferred). Existing runs and overflow can be moved before other bars.
- Department foundations are carried over, not complete; no new Goods-In module, central storage, user authentication or SharePoint deployment yet. Technical release, capacity, and cross-department allocation still require review.
- Internal business logic is JavaScript with a TypeScript interface; `extra` snapshot/configuration types are still permissive, and should be tightened during development.

## Data and rollback
Key `ttc-planning-rebuild-01`, schema 2. Back up from Settings before upgrading. Same browser origin accesses the same store; different port or address is separate. Avoid simultaneous editable versions. Restore a backup if needed. No approved rates are implied. Local storage only; not a multi-user production system.

## Verification
Global TypeScript transpilation of the domain and a direct Node smoke workflow verified demand save, Bottling scheduling, line/day move, actuals, carryover, HPP workload, navigation snapshots and backup restore. The included Vitest tests cover calendar, requirements, failed writes, and Bottling flow; run locally. Full dependency-backed build and browser verification are outstanding. 

## Source map
- `src/App.tsx`: React shell and navigation.
- `src/modules/SupplyChain.tsx`, `Dashboard.tsx`, `Bottling.tsx`, `Operations.tsx`: React page components.
- `src/components/Shared.tsx`: panels, metrics and tables.
- `src/domain/planner.js` + `.d.ts`: UI-independent state controller, original validation and calculations, command boundary.
- `src/domain/types.ts`, `native.ts`, `supply.ts`, `calendar.ts`: types, snapshots and helpers.
- `src/data`: reference datasets and repository.
- `reference/`: original V0.2.6 HTML for comparison only.
- `tests/`: regression checks.

Next: wider department foundations and integration; refine modules and resolve known bugs iteratively before production release.
