# Project Roadmap

## Development Sequence

1. **Core Architecture** — **Established (V0.3.0 / V0.4.1)**
   Modular Vite + React + strict TypeScript codebase, Europe/London calendar, virtual weeks, repository abstraction, accessible modal dialogs, JSON backup/restore.
2. **Shared Data Structures & Governance** — **Established (V0.4.1)**
   Version 2 schema, validated configuration revisions with retire-instead-of-delete & historical immutability, shared audit log.
3. **Production Requirements (Supply Chain)** — **Advanced Prototype**
   Weekly SKU demand grid, dispatch lookahead commitments, priorities, comments, WPV paste preview (see `KNOWN-ISSUES.md` for deferred workbook parser repair).
4. **Bottling Scheduling & Timeline** — **Advanced Prototype**
   Demand balance queue, dispatch coverage RAG review, line settings/breaks/changeovers, drag-and-drop sequence timeline, overflow split/move/return, day closure actuals, and carryover queue.
5. **Cross-Department Foundations (Goods-In, Workflow, Capacity, Handovers)** — **Established Foundation (V0.4.1)**
   Consolidated Goods-In snapshots shared with Pre-prep, Workflow stage overview, daily capacity vs available/downtime hours, and advisory handover timing/quantity review.
6. **Department Refinement (In Progress — HPP Complete)** — **HPP Refined / Others Planned**
   - **HPP (Completed in V0.4.2):** Integrated Bottling-to-HPP Workboard (`HppPlanner.tsx`), SCADA dolav/basket rules, non-vegan clean-down scheduling, staging queue, Hypothetical Sandbox, 10-sheet Excel export, and bidirectional Shared Week sync.
   - **Pre-prep, Prep (Pressing), Fulfilment (Planned):** Bring remaining departments up toward Bottling & HPP operational fidelity:
     - Explicit upstream link selectors (`upstreamRunId`) and interactive timelines/queues where operationally needed.
     - Prep pressing batch generation & juice allocation feedback from Bottling demand.
     - Fulfilment Retail vs E-commerce channel split and eligibility protection.
7. **Master Dashboard & Cross-Stage Visibility** — **Partial**
   Aggregate capacity, material shortages, and handover conflicts into actionable dashboard exception summaries.
8. **Planning Sandbox** — **HPP Delivered / Multi-Department Pending**
   HPP Hypothetical Sandbox is live for line speeds, basket sizes, dolav limits, shift hours, and 12h arrival waves; multi-department simulation stays planned.
9. **Calculation & Operational Validation** — **Pending**
   Replace `Unvalidated` reference rates/fill volumes/changeovers in Configuration with operationally signed-off parameters.
10. **Shared Storage & Production Deployment** — **Pending**
    Implement a shared `PlanningRepository` adapter (provisional target: Microsoft 365 / SharePoint Lists or SPFx pending IT approval) with per-record concurrency & authentication, followed by UAT and V1.0.0 release.

## V0.4.3 update
See [RELEASE-V0.4.3.md](RELEASE-V0.4.3.md) for current implementation, operating instructions, testing status and outstanding work. This update supersedes conflicting earlier descriptions.

## V0.4.5 update
See [PROJECT-DECISIONS.md](PROJECT-DECISIONS.md) for the authoritative development decisions and [RELEASE-V0.4.5.md](RELEASE-V0.4.5.md) for implemented scope and limitations. Earlier conflicting plans are superseded. No storage schema migration or live integration has been made.
