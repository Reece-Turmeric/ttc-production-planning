# Data Schema & Compatibility — Version 2

## Storage Contract

- **`localStorage` key:** `ttc-planning-rebuild-01`
- **Schema version:** `2` (V1 backups are automatically upgraded via `migrate()` in `src/domain/configuration.ts`).
- **Validation gate:** `validateBackup()` (`src/domain/planner.ts`) + `validateConfigurationStore()` (`src/domain/configuration.ts`) run on every `repository.load()`, `repository.save()`, and JSON backup restore.

## Top-Level `PlanningDatabase`

```ts
{
  version: 2,
  weeks: PlanningWeek[],
  active: string | null,              // Active PlanningWeek.id
  settings: WeekSettingRecord[],      // Global default daily resource hours copied to new weeks
  configuration: {
    activeId: string | null,
    revisions: ConfigRevision[]       // Immutable audit chain (schemaVersion: 1)
  },
  bottlingDefaults?: BottlingSettings // Copied to newly created draft weeks
}
```

## Weekly Document (`PlanningWeek`)

| Field | Purpose | Rules / Invariants |
|---|---|---|
| `id` | Unique week UUID | Preserved across backups & exports |
| `mondayDate` | ISO Monday (`YYYY-MM-DD`) | Must be a valid Monday; unique across `db.weeks` |
| `status` | `'Draft' \| 'Published' \| 'Closed'` | Only `'Draft'` weeks recalculate bottling schedules, change shifts, close days, or adopt new config revisions |
| `configurationRevisionId` | Reference to `ConfigRevision.id` | Historical weeks stay locked to their captured revision unless explicitly adopted while Draft |
| `manufacturing` | `ManufacturingRecord[]` | Unique `skuCode` per week; non-negative whole `quantityBottles`; `confirmationStatus`: `'Confirmed' \| 'Provisional'` |
| `dispatch` | `DispatchRecord[]` | Distinct from manufacturing; `quantity`, optional `dueAt` (`YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`), `priority` (`'High' \| 'Normal'`), `channel`, `source` |
| `materials` | `MaterialRecord[]` | Manual ingredient totals (`materialCode`, `quantity`, `unit`: `kg \| litres \| units`) — never auto-derived from BOMs |
| `snapshots` | `SnapshotRecord[]` | Dated RMSL counts (`countedAt`, `source`, `completenessStatus`, `lines[]`), shared between Goods-In and Pre-prep |
| `runs` | `ScheduleRun[]` | Departmental plans (`Pre-prep`, `Prep`, `Bottling`, `HPP`, `Fulfilment`) |
| `opening` | `OpeningRecord[]` | Manual opening availability / carryover entries (`itemCode`, `stage`, `quantity`, `unit`, `eligibility`) |
| `imports` | `ImportRecord[]` | Import audit trail |
| `settings` | `WeekSettingRecord[]` | Per-week daily resource `availableHours` and `downtimeHours` |
| `events` | `AuditEvent[]` | Append-only change log (`recordId`, `oldValue`, `newValue`, `timestamp`, `reason`) |
| `weekComments` | `string` | Weekly Supply Chain note displayed across operational stages |
| `bottlingSettings` | `BottlingSettings` | Line shifts, breaks, BPM rates, product fill ml / claim / BBD days, `ibcLitres`, `bbdBase` |
| `bottlingShifts` | `Record<day, Record<line, BottlingShiftOverride>>` | Same-day shift start/end/lead overrides; dates validated within the 7-day bottling week |
| `bottlingClosedDays` | `string[]` | Closed bottling dates (`YYYY-MM-DD`); every Bottling run on a closed day must carry a matching `actualRecord` |

## Run Relationships & Actuals (`ScheduleRun`)

- **Planned vs Actual:** Closing a bottling day records `actualRecord` (`actualQuantity`, `actualFinish`, `source: 'Manual day closure'`) while retaining the original planned `quantityBottles`.
- **Carryover (`carryFrom`):** Links a follow-on Bottling run to an under-produced closed parent run on a strictly earlier day; `validateBackup()` enforces that carried quantities never exceed `max(0, planned - actual)`.
- **Explicit Handover Links:**
  - `prepRunId` — Links a Bottling run to a same-SKU `Prep` run (propagating `batchRef`, `pressingDate`, `juiceAvailable`, and pressing-based `bbd`).
  - `upstreamRunId` — Optional explicit link used by `handoverReview()` for downstream stages (`HPP` → `Bottling`, `Fulfilment` → `HPP`). Preserved across edits and backups.

## Material Snapshot Units & Eligibility

- Snapshot lines support `kg`, `litres`, `units`, and `bottles` (`parseStockSnapshotInput`).
- `materialReview()` matches strictly on `(materialCode, unit)` — **units are never auto-converted**.
- Only lines marked `Eligible` count toward eligible supply; `Unknown` and `Not eligible` lines remain separate so shortfalls never conceal unverified stock.

## V0.4.3 update
See [RELEASE-V0.4.3.md](RELEASE-V0.4.3.md) for current implementation, operating instructions, testing status and outstanding work. This update supersedes conflicting earlier descriptions.

## V0.4.5 update
See [PROJECT-DECISIONS.md](PROJECT-DECISIONS.md) for the authoritative development decisions and [RELEASE-V0.4.5.md](RELEASE-V0.4.5.md) for implemented scope and limitations. Earlier conflicting plans are superseded. No storage schema migration or live integration has been made.
