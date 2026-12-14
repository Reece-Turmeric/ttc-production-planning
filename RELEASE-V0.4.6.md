# V0.4.6 — Goods-In imports (14 December 2026)
This release adds file imports to Goods-In so the week's materials plan can be filled from the team's own files instead of being typed in. It builds on V0.4.5; all earlier planners are unchanged. Storage key and schema are unchanged (new fields are optional), so existing local data and backups still load.

## Hosting
The app is now hosted on GitHub Pages at https://reece-turmeric.github.io/ttc-production-planning/ from the `Reece-Turmeric/ttc-production-planning` repository. Every push to `main` installs, runs the tests, builds and publishes; if a test fails the site is not updated. No Node.js is needed on the work laptop. Data stays in each browser's local storage and is never sent to GitHub.

## Goods-In, top to bottom
1. **Planning workbook** — drop the Turmeric Planning workbook (.xlsx/.xlsm). Only five sheets are read, by header name; tick the parts to apply:
   - *Material settings* from **ProductsListUL** (Unleashed base units and descriptions) and **Materials** (min stock, MOQ, lead time). Prep routes already set are kept. Updates the master settings and the current week.
   - *Recipes* from **BOM**: one Bottling recipe per current SKU using Plan qty (Qty per bottle × Uplift); obsolete SKUs skipped; kg/g and L/mL converted where the BOM and Unleashed differ.
   - *Stock* from **RMSL**: the latest count on or before Monday, saved as a full count.
   - *Production plan* from **WPV**: this week's column into Production Requirements (existing confirmation status kept; SKUs not in WPV left alone).
   - Unit cost, total cost and the Cost sheet are never read.
2. **Load a separate stock count instead** (small link) — a stock count sheet (Count Date, Product Code, Batch Code, Expiry Date, Quantity). Use for mid-week recounts.
3. **Weekly ingredient sheet (Production Enquiry for the week)** — the Unleashed Production Enquiry export is recognised automatically: component rows become dated requirements (Assemble By), one line per assembly with ASM number and SKU. Other sheets can be mapped by hand.

## Daily materials plan
- Opening stock: latest full count on or before Monday (previously only a count dated exactly Monday).
- A full count with no line for a material means none on site (0); an unconfirmed count, unknown eligibility or a count in another unit shows Unknown with the reason.
- Stock is used soonest-expiry first; what is left of a batch drops out the day after its expiry. Expired batches are kept on record as not eligible. The day view shows quantities expiring.
- A confirmed mid-week count restarts the balance on its date (taken as counted at the start of the day), marked ↻.

## Units
Order used: unit chosen in the import preview (remembered per browser) → material settings (from the workbook) → this week's requirements → confirmed list → default rule (description says Gram → g; 04/05/06 codes → each; otherwise kg). Confirmed: 03-HIM-SALT = g (no unit in Unleashed); 02-VITA-MIX follows Unleashed (kg).

## Recommended weekly routine
Drop the Planning workbook, then the Production Enquiry. Use the stock count link only for a recount.

## Known limits
- WPV gives weekly totals only; day-by-day ingredient needs come from the Production Enquiry until Bottling runs are scheduled. Recipes + scheduled Bottling runs + an imported Production Enquiry would count the same ingredients twice; the app warns.
- Premixes (02) and offcuts are made on site, so they show 0 stock.
- Unit choices made in an import preview are stored only in that browser.
- Older .xls files must be re-saved as .xlsx or CSV.

## Validation
61 automated tests (including made-up versions of each file layout), type check and build pass on GitHub Actions. Each import was also checked in a browser against the real 14/12/2026 files; no real company data is stored in the repository.
