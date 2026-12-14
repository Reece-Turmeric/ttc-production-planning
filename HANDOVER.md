# Developer & Operations Handover Guide

## Purpose & Audience

This document enables a new developer, operations engineer, or AI-assisted maintainer to understand, run, modify, and extend **TTC Production Planning** cleanly without relying on tribal knowledge from original authors.

## Permanent Operating Principles

Follow these non-negotiable rules whenever extending or refining any module:

1. **Enter information once, reuse everywhere:** Supply Chain enters weekly SKU demand and dispatch commitments once; departments read the shared week document (`PlanningWeek`) rather than re-keying totals.
2. **Keep distinct concepts separate:**
   - Manufacturing requirement (`week.manufacturing`) ≠ Dispatch commitment (`week.dispatch`)
   - Planned run (`quantityBottles`) ≠ Closed actual output (`actualRecord.actualQuantity`)
   - Ingredient requirement (`week.materials`) ≠ Dated stock snapshot (`week.snapshots`) ≠ Live Unleashed stock
3. **Advisory upstream/downstream checks:** Upstream edits or delays generate warnings and handover rows (`Workflow`, `Handovers`, `botDispatchReview`), **never** silently overwriting another department's schedule.
4. **Never invent operational values:** Do not hardcode guessed BPMs, HPP cycle times, press rates, changeovers, or BBD shelf lives as `Validated`. Keep unconfirmed defaults marked `Unvalidated` so Configuration governance makes validation status explicit.
5. **Preserve history & data compatibility:** Never delete SKUs or resources in configuration (`active: false` to retire); preserve `configurationRevisionId` on historical weeks; validate every save and restore through `validateBackup()`.
6. **No browser native popups or silent errors:** Use `ConfirmModal` / `PromptModal` (`onConfirm` / `onPrompt`) and surface validation errors clearly.

## How Routine Operational Changes Work (Without Code Edits)

- **Add/retire SKUs, resources, BPM/press/pack/HPP rates, or WPV headers:** Use **Configuration** in the sidebar. Every change creates a new immutable revision with actor and reason, and can be previewed against existing weeks or restored.
- **Adjust weekly Bottling line shifts, breaks, changeovers, IBC litres, or BBD base:** Use **Bottling → Bottling settings**.
- **Override a single Bottling day/line shift:** Click the day shift badge/button in **Bottling**.
- **Enter daily resource availability & downtime for Pre-prep / Prep / HPP / Fulfilment:** Use **Settings & Backup → Resource availability & downtime**.

## Where to Make Common Code Changes

- **Add a new Planning Page or Review Panel:** Add pure calculations in `src/domain/`, export UI panels in `src/modules/`, register `PageId` in `src/domain/types.ts`, and wire the route in `src/App.tsx`.
- **Swap `localStorage` for SharePoint / Microsoft 365 / Backend Storage:** Implement `PlanningRepository` (`src/data/repository.ts`) using per-record concurrency & organizational auth rather than single-blob overwrites, keeping `validateBackup()` / schema invariants intact.
- **Next Recommended Task:** After reviewing V0.4.1 in preview, refine **HPP**, **Prep (Pressing)**, and **Fulfilment** one department at a time—adding explicit `upstreamRunId` selection and department-specific capacity/batching rules to match Bottling's maturity—and schedule a focused fix for the deferred live WPV workbook paste bug in `src/domain/utils.ts`.

## V0.4.3 update
See [RELEASE-V0.4.3.md](RELEASE-V0.4.3.md) for current implementation, operating instructions, testing status and outstanding work. This update supersedes conflicting earlier descriptions.

## V0.4.5 update
See [PROJECT-DECISIONS.md](PROJECT-DECISIONS.md) for the authoritative development decisions and [RELEASE-V0.4.5.md](RELEASE-V0.4.5.md) for implemented scope and limitations. Earlier conflicting plans are superseded. No storage schema migration or live integration has been made.
