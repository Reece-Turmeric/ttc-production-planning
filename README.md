# TTC Production Planning — V0.4.6 (Goods-In imports)

Live app: https://reece-turmeric.github.io/ttc-production-planning/ · Latest release notes: [RELEASE-V0.4.6.md](RELEASE-V0.4.6.md)

Modular React + TypeScript weekly production planning application for **The Turmeric Co.**, connecting Supply Chain weekly requirements to **Goods-In**, **Pre-prep**, **Prep (Pressing)**, **Bottling**, **HPP**, and **Fulfilment**.

## What This Application Is (and Is Not)

- **Purpose:** Weekly production planning, daily resource capacity visibility, cross-department handover review, and Bottling line scheduling & timeline management.
- **Not an ERP or live inventory system:** Unleashed, SafetyCulture, Redzone, SCADA, and Mintsoft remain authoritative operational systems. Goods-In snapshots, handover reviews, and material reviews are advisory planning indicators only.
- **No external APIs or AI dependencies:** Runs completely offline/client-side with local browser storage (`localStorage` key `ttc-planning-rebuild-01`) behind a repository abstraction for future shared storage.

## Quick Start

```bash
npm install
npm run dev      # Vite dev server on http://0.0.0.0:3000
npm test         # Vitest automated domain tests
npm run lint     # Strict TypeScript type-check (tsc --noEmit)
npm run build    # Production bundle (dist/)
```

## Key Workspaces

- **Master Dashboard (`src/modules/Dashboard.tsx`)** — Weekly bottle demand, stage run counts, missing timings, and operational workflow links.
- **Workflow & Handovers (`src/modules/Foundations.tsx`)** — Cross-stage navigation (`Production Requirements` → `Goods-In` → `Pre-prep` → `Prep` → `Bottling` → `HPP` → `Fulfilment`), material vs count comparison, and upstream handover timing reviews.
- **Production Requirements (`src/modules/SupplyChain.tsx`)** — Weekly SKU bottle requirements (`Confirmed` / `Provisional`), 21-day dispatch commitments & priorities, WPV paste preview, and weekly comments.
- **Goods-In (`src/modules/Foundations.tsx`)** — Dated RMSL raw material stock snapshots shared with Pre-prep, latest count detail, and material shortfall review.
- **Department Planners (`src/modules/DepartmentPlanner.tsx`)** — Schedule & capacity reviews for `Pre-prep`, `Prep`, `HPP`, and `Fulfilment`, plus manual ingredient requirements and handover/opening carryover tracking.
- **Bottling (`src/modules/Bottling.tsx`, `BottlingTimeline.tsx`, `BottlingDialogs.tsx`, `BottlingSettings.tsx`)** — Line scheduling, interactive timeline drag/drop and exact sequence reordering, breaks, changeovers, Pressing batch/BBD propagation, shift overflow split/move/return, day closure actuals, and carryover queue.
- **Operations (`src/modules/Operations.tsx`)** — Daily resource available/downtime hours (`Settings`), full database JSON backup/restore, audited configuration revisions (`Configuration`), and `Week history`.

## Documentation Index

- `ARCHITECTURE.md` — Module boundaries, domain vs UI separation, and repository abstraction.
- `DATA-SCHEMA.md` — Version 2 database schema, `localStorage` persistence, and validation rules.
- `ROADMAP.md` — Completed stages, V0.4.1 position, and planned next modules.
- `CHANGELOG.md` — Version history from V0.2.6 HTML through V0.4.1 Consolidated Foundation.
- `KNOWN-ISSUES.md` — Deferred issues (including WPV workbook import) and operational caveats.
- `TESTING.md` — Automated Vitest suites, build/typecheck commands, and manual verification checklist.
- `HANDOVER.md` — Ownership guide, permanent operating principles, and how to extend modules safely.

## V0.4.3 update
See [RELEASE-V0.4.3.md](RELEASE-V0.4.3.md) for current implementation, operating instructions, testing status and outstanding work. This update supersedes conflicting earlier descriptions.

## Current development decisions
See [PROJECT-DECISIONS.md](PROJECT-DECISIONS.md), [RELEASE-V0.4.5.md](RELEASE-V0.4.5.md) and [RELEASE-V0.4.6.md](RELEASE-V0.4.6.md). These supersede conflicting older roadmap entries.

## Hosting (GitHub Pages)
Every push to `main` runs `.github/workflows/deploy.yml` on GitHub's servers: `npm ci` → `npm test` → `npm run build`, then publishes `dist/` to GitHub Pages at https://reece-turmeric.github.io/ttc-production-planning/. No Node.js is needed on the work laptop. If the tests fail, the site is not updated.

Planning data lives in each browser's local storage, not in this repo. Use **Settings & Backup → Export backup** to move data between browsers or sites.
