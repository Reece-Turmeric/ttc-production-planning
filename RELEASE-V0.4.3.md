# V0.4.3 — Materials and production foundations

Development build, not production approved. Based on the supplied Gemini React project. Existing Supply Chain, Bottling, HPP and Pressing interfaces retained.

## Start here
1. Install dependencies using the original Bun lockfile (`bun install`) or resolve package dependencies using npm. Run `npm run lint`, `npm test`, `npm run build` and `npm run dev` before operational testing.
2. Export an existing database backup before upgrading. The local storage key and backup version remain unchanged; new fields are optional.
3. Configuration: enter real material codes, units, preparation routes and recipes. Recipe basis is bottle equivalents, not automatically rounded totes. No genuine TTC recipes/rates were supplied; none have been invented. Specify lead days before production and units per labour hour independently.
4. Goods-In: adopt latest material configuration for the selected week. Enter a confirmed Monday opening snapshot and delivery lines. Add manual requirements only if not in recipes. Expected/received receipts are additional to opening stock; do not double count. Daily receipts are assumed available before same-day demand; confirm actual times separately. Prior-date demand is included on Monday; inspect Pre-Prep for actual dates. Undated demand is separate. Expiry within the week makes the entire matching opening balance unknown conservatively.
5. Pre-Prep: approve suggested tasks or enter manual tasks, edit actual quantities and labour hours, enter daily available hours. Source changes do not silently overwrite approved tasks. Generic legacy Pre-Prep records remain visible below the new planner.
6. For demonstration use the existing explicit hypothetical week control. Fresh installations no longer automatically seed a hypothetical week. Existing demo data is preserved.

## Completed
- Shared material/recipe/preparation configuration and weekly snapshots; backup validation.
- Recipe-derived requirements from cutting, press and bottling runs, plus manual demand.
- Daily stock projection and delivery lines with edit/delete/status; preserves unknown stock.
- Dedicated Pre-Prep task approval, daily edits, actuals, capacity and weekly workload.
- Cumulative Pressing-to-Bottling availability check, explicit overlap warning and resource-name preservation.
- Future async week repository interface (contract only); local adapter unchanged.
- Reference assets moved out of deployment public folder. Version metadata updated.
- Four new Vitest cases; existing cutting warning assertion updated.

## Not completed / next steps
- Full React build and Vitest suite not executed: original npm packages unavailable in offline environment. Standalone TypeScript domain compilation and six direct runtime smoke assertions passed. Browser layout and migration with real backups not verified.
- Shared SharePoint adapter, atomic concurrency, record-level storage and permissions are not implemented. No live Unleashed API, CSV import mapping, WPV fix, or actual production data.
- Pressing still uses bottle equivalents; physical tote/IBC rounding, QC/Silverson stages, overlap throughput, prepared stock offsets and cross-week stock allocation need validated rules. Opening juice stock is not included in the readiness check. Other department handovers not converted to cumulative calculations.
- Material config has weekly snapshots but is not integrated into existing config revision audit log; older weeks without a snapshot inherit current master until next save. Task/delivery changes do not yet have full audit events. Existing local storage still writes whole database. No automated production task merging/splitting; edit quantities manually. Delivery lines share PO references, not a separate delivery header. No time-of-day receipt scheduling, automatic stock reconciliation, or batch allocation. Legacy material review remains manual-only; use new daily plan for recipe-derived demand.
- Fulfilment and dashboard still need separate refinement. HPP component decomposition deferred to avoid destabilizing the current planner. Existing dependency versions and Bun lock retained; full compatibility must be confirmed in a network-enabled environment. No Git remote configured.
