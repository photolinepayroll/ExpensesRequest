# Resume Notes — Expense Liquidation Request System

## Status: functional, deployed, verified end-to-end

## What this is
An internal Payroll tool: employees submit expense liquidation requests (Fare, Meal Allowance, Accommodation) with receipts, tied to an Employee ID; Payroll reviews and approves/rejects. Full requirements and design rationale are in the plan this was built from — see **Context** section of the original plan, and `README.md` for the current architecture.

## Current architecture (pivoted mid-project — see below)
- **Backend**: Google Apps Script, deployed as a Web App, acting as a **pure JSON API** (no HTML serving). Entry point `Code.gs` → `doGet`/`doPost` → `API_ACTIONS` dispatch table → `RequestService.gs`/`EmployeeService.gs`. Data lives in a Google Sheet (`Employees`, `Requests`, `RequestLines` tabs) and receipts in Google Drive.
- **Frontend**: fully static site in `frontend/` (`index.html`, `styles.css`, `common.js`, `employee.js`, `admin.js`, `config.js`). No build step. Talks to the backend via `fetch()` — GET for reads, POST (`text/plain` body) for mutations, both deliberately avoiding CORS preflight since Apps Script can't answer `OPTIONS`.
- These are two **independently deployed** things now. The frontend is meant to be pushed to GitHub Pages (or opened locally) separately from the Apps Script backend.

## Key deployed identifiers (live, already configured)
- Spreadsheet ID: `1HnVD67MnD1pqIRxF2Jn9rFAGiFOcQ4WcPi9MStBIRlk` ("Liquidation Expenses" sheet)
- Drive root folder ID: `1LVoWqXcAmplZmLtoLuXTLCBAT3ImPXm2` ("Liquidation Expenses" folder)
- Apps Script deployment (`/exec`) URL — same one baked into `frontend/config.js`'s `APPS_SCRIPT_URL`:
  `https://script.google.com/macros/s/AKfycbyymBuUmMtShtXcw9YB8z-L9xsNwxIhnDZFSZJbt36wpWjyAQz4tDxZi-8CrVonRLoiSg/exec`
- Deployment ID for that URL (needed for `clasp deploy -i <id>`): `AKfycbyymBuUmMtShtXcw9YB8z-L9xsNwxIhnDZFSZJbt36wpWjyAQz4tDxZi-8CrVonRLoiSg`
- clasp is logged in on this machine as `photoline.payroll20@gmail.com`, linked via local `.clasp.json` to script ID `1kg5zrrCEqvGC1jyi8DPwoUIqyhmZOn_WjQR3BljsnEDI2MxVChLdE-c2`.

## Important operational gotcha (already hit once, now documented in README/CLAUDE.md)
`clasp push` uploads code but does **not** update the live `/exec` URL — that URL is pinned to a specific saved deployment version. After any backend change: `clasp push -f` **then** `clasp deploy -i AKfycbyymBuUmMtShtXcw9YB8z-L9xsNwxIhnDZFSZJbt36wpWjyAQz4tDxZi-8CrVonRLoiSg`. `npm run deploy` currently only does the push half — the deploy step is still manual.

## History / how we got here (context for why some things look the way they do)
1. Built as a single Apps Script project serving HTML via `HtmlService` (frontend inlined into `Index.html`/`CSS.html`/`JS_*.html`, built from `frontend/` source via a `build.js` script).
2. User asked for a real design pass — applied a navy/trust color palette + Lexend/Source Sans 3 typography via the `ui-ux-pro-max` skill, plus accessibility fixes (label associations, `role="alert"`, focus states).
3. User then asked for the frontend to be genuinely standalone HTML so it could be deployed to GitHub Pages independent of Apps Script. This was a real architecture change, not just a file reorg:
   - `Code.gs` rewritten as a JSON-only API (`doGet`/`doPost`/`API_ACTIONS`).
   - `frontend/common.js`'s `runServer()` rewritten from `google.script.run` to `fetch()`.
   - `build.js` and the generated `Index.html`/`CSS.html`/`JS_*.html` were deleted — no longer needed.
   - Verified live with `curl`: confirmed `Access-Control-Allow-Origin: *` and a real Sheet-backed response.
   - Discovered along the way that the existing deployment was pinned to an old version snapshot (see gotcha above) and had to explicitly `clasp deploy -i` to publish the new API code to the existing URL.

4. User then asked for a separate `admin.html` reflecting a real 3-stage approval chain — Reviewed/Approved/Authorized to Disburse. Built: `Config.gs`'s `STAGE_ORDER`, `RequestService.gs`'s `advanceRequestStage` (replacing the old single-step `updateRequestStatus`), `Validation.gs`'s `validateStageTransition_`, `Setup.gs` migrated to add per-stage `*By`/`*Date` columns, `frontend/admin.html` as a genuinely separate page, `admin.js`'s one-action-per-stage UI.
5. User then corrected two things about that just-built workflow:
   - **Stage order was backwards** — real order is **Approved → Reviewed → Authorized to Disburse**, not Reviewed → Approved. Fixed in `Config.gs`'s `STAGE_ORDER`, `Setup.gs`'s column order, `RequestService.gs`'s `STAGE_FIELD_NAMES`, `admin.js`'s `NEXT_ACTION_BY_STATUS`, `common.js`'s `AUDIT_TRAIL_STAGES`.
   - **Free-text actor names weren't good enough** — added real per-role PIN login. New `Approvers` sheet (`Name, Role, PIN, Active`); new `ApproverService.gs` (`getApproverByPin_`, `loginApprover`); `advanceRequestStage`'s signature changed from `(requestId, targetStage, actorName, remark)` to `(requestId, targetStage, pin, remark)` — the server now resolves the actor's name from the PIN itself (never trusts a client-supplied name) and additionally checks the PIN's role matches `REQUIRED_ROLE_BY_STATUS[currentStatus]` before allowing the action. `admin.html` gained a PIN-entry gate (`admin.js`'s `showAdminView`/`currentApprover`) shown once per page load; the PIN is kept in memory and resent with every action so the server can re-verify it every time (not just at login).
   - Verified the whole POST pipeline still works after this change (`curl` testing note: Apps Script POST responses are a `302` to a `googleusercontent.com` content URL computed *before* the redirect — `doPost` already ran, so the redirect target only needs GET; forcing `curl -X POST` together with `-L` breaks this, but real browsers/`fetch()` handle it fine).
6. User then asked to replace PIN login with **User ID + password**, and for `admin.html`'s "Approved by" to show the person's real full name (it had been showing a login-handle-looking string like "jayriel.photo" because the PIN scheme's `Name` column was, in practice, being filled with a login handle, not a real name). Also renamed the "Payroll" nav label/page copy to **"Approvers"** (their pick from a set of suggested names) since the three roles aren't necessarily Payroll department staff.
   - `Approvers` sheet schema changed again: `Name, Role, PIN, Active` → `UserID, Password, FullName, Role, Active`.
   - `ApproverService.gs`: `getApproverByPin_` → `getApproverByCredentials_(userId, password)`; `loginApprover(pin)` → `loginApprover(userId, password)`.
   - `RequestService.gs`'s `advanceRequestStage` signature: `(requestId, targetStage, pin, remark)` → `(requestId, targetStage, userId, password, remark)` — writes `approverResult.fullName` (not the old PIN-resolved `name`) to the audit trail.
   - `admin.js`/`admin.html`: PIN field replaced with separate User ID + password fields; `currentApprover` is now `{fullName, role, userId, password}`; every action resends both credentials (same "log in once, server re-verifies every call" pattern as before).
   - Verified live via `curl` that the new `loginApprover(userId, password)` signature round-trips correctly against the deployed backend.
   - **Plain text password storage** was again the explicit, confirmed choice (same trade-off as the PIN before it) — user picked it over SHA-256 hashing when asked, for simplicity of Sheet-based account management.
   - **Confirmed working end-to-end**: user re-ran `setupSheets()` and populated the `Approvers` sheet themselves — a full Approve → Review → Authorize cycle with 3 different real people (Jayriel Guardacasa, Mae Jean Manalo, Gilbert Alontaga) showed correct full names in the audit trail, not User IDs.
7. User then asked to rename the terminal "Authorized" stage to **"Disburse"/"Disbursed"** in the UI, and to auto-compute a **crediting date** — the Friday of the current week (rolling forward to next Friday if authorized on a Sat/Sun). Confirmed via clarifying questions: label-only rename (no new backend stage/status value), roll-forward on weekend, and show the date both as a new table column and in the audit trail line.
   - Backend: `Setup.gs` adds a `CreditingDate` column to `Requests`. `RequestService.gs` adds `computeNextCreditingFriday_()` (Monday-indexed week math, Friday = index 4, roll forward by adding 7 if already past) and stamps it only when `targetStage === STATUS_AUTHORIZED`. Also added `STAGE_DISPLAY_LABEL` so the `Remarks` log line reads "Disbursed by X" instead of "Authorized by X" — the internal `STATUS_AUTHORIZED`/`STAGE_ORDER` value is still literally `'Authorized'`, unchanged, only display text changed.
   - Frontend: `common.js` gets a parallel `STATUS_DISPLAY_LABELS` map (`Authorized` → `'Disbursed'`) used by `statusBadge()`; `renderRequestsTable()` gained a "Crediting Date" column (shared by both `index.html`'s My Requests and `admin.html`'s queue); `buildAuditTrailHtml_`'s `AUDIT_TRAIL_STAGES` entry for that stage now reads "Disbursed" and appends "— crediting on [date]" when present. `admin.html`'s filter dropdown option text changed (value stays `"Authorized"`, display text now "Disbursed").
   - Verified live via `curl` that the existing already-authorized test request correctly has no `CreditingDate` (it predates this feature) — new authorizations going forward will get one.

8. User then asked for several smaller fixes/polish items in one session:
   - **Terminology rename**: "Employee ID" → **"Biometric ID no."** in the employee-facing ID-entry screen — `frontend/index.html` (heading/label/placeholder) and `frontend/employee.js` (the "Please enter your..." validation message), plus the three backend error strings in `EmployeeService.gs`'s `getEmployeeByID` (required/not-found/inactive). The underlying `EmployeeID` field/column name is unchanged — this was a display-text-only rename, same pattern as the earlier "Authorized"→"Disbursed" display rename.
   - **CSS bugfix**: `admin.html`'s login Password field was rendering at native browser size (narrow, short) instead of matching the User ID field, because `styles.css`'s shared input-styling selector list was missing `input[type="password"]` entirely. Fixed by adding it alongside `input[type="text"]` etc.
   - **Mobile responsive pass**: both pages had almost no responsive behavior beyond the line-item grid and header. Added a `max-width: 640px` breakpoint in `styles.css` that turns `table.data-table` (the shared list/detail tables from `common.js`'s `renderRequestsTable`/`buildLineItemsHtml_`) into stacked label:value cards instead of forcing horizontal scroll — this also fixed a nested-table double-scroll problem in the expandable detail rows. `common.js` cell markup gained `data-label` attributes to drive the card labels. `.btn-small`/`.btn-icon-only` (Approve/Reject, line-item remove) bumped from 36px to 44px minimum on all viewports (touch-target guideline). `.identity-card` and `.admin-actions` gained dedicated small-screen stacking rules instead of relying on generic flex-wrap. Desktop appearance (≥640px) is unchanged.
   - **New business rule**: expense line-item dates must be within the last 1 month and cannot be in the future. Enforced authoritatively server-side in `Validation.gs`'s `validateSubmission_` (rejects with a per-line error), and mirrored client-side via `min`/`max` attributes set on each date input in `employee.js`'s `addLineItemRow` (so the native date picker also blocks out-of-range dates).
   - All of the above backend changes (`EmployeeService.gs`, `Validation.gs`) were pushed and deployed live via `clasp push -f` + `clasp deploy -i`.

9. User then asked for a **Meal Allowance Utility** under a new "Employee Utilities" tab — a self-serve calculator for a duty-based meal/midnight allowance, computed from an external biometric attendance log (a separately published Google Sheet, not part of this app's own data), independent of the existing liquidation-request pipeline. Built entirely additively (no existing function's behavior changed):
   - New third tab "Utilities" in `index.html`'s employee tab bar; `employee.js`'s `setEmployeeTab` was generalized from a 2-way to a 3-way tab switch (same behavior preserved for the two existing tabs) to support it.
   - New `frontend/meal-allowance.js` (loaded only by `index.html`): fetches and parses the published attendance CSV (`ATTENDANCE_CSV_URL` in `config.js`) client-side with a small quoted-CSV parser (the source data has embedded commas in Name/Address fields), searches employees via a new backend action, lets the user pick which Start IN / End OUT pair from that day's records to use, computes duty hours + Regular Meal Allowance (flat ₱100 for 5+ hours) + Midnight Allowance (tiered ₱50/₱100/₱150 by the End OUT clock-out time — see the code comment on `maComputeMidnightAllowance_` for the exact boundaries and the ambiguity in how they were originally specified), and saves the confirmed record.
   - New backend file `MealAllowanceService.gs`: `searchEmployeesForUtility(query)` (employee search by ID or name, reusing `SheetService.gs`'s existing helpers) and `saveMealAllowanceRecord(payload)` (validates and appends to a new `MealAllowances` sheet tab — a standalone payroll reference log, **not** wired into the `Requests`/`RequestLines` approval pipeline, and unrelated to the existing "Meal Allowance" *expense category* despite the shared name).
   - Minimal necessary wiring additions to existing files: `Config.gs` (`SHEET_MEAL_ALLOWANCES` constant), `Setup.gs` (one new `createOrMigrateSheet_` call), `IdGenerator.gs` (`generateMealAllowanceId_()`), `Code.gs` (two new `API_ACTIONS` entries), `frontend/common.js`'s `READ_ONLY_ACTIONS` array (one new entry), `frontend/config.js` (`ATTENDANCE_CSV_URL`), and `.claspignore` (had to whitelist the new `MealAllowanceService.gs` by name, same as every other backend file — it uses an explicit per-file allowlist, not a wildcard).
   - Confirmed via `curl` that the published-CSV redirect chain sends permissive CORS headers, so the frontend fetches it directly with no backend proxy needed.
   - Pushed and deployed live. **`setupSheets()` still needs to be re-run once** from the Apps Script editor to actually create the `MealAllowances` tab before `saveMealAllowanceRecord` will work (it currently fails with "Sheet not found" until that's done).

10. User then evolved the Meal Allowance utility further, plus made a UI pass on New Request and the header:
   - **"Add to New Request" hand-off**: after saving a Meal Allowance record, a button now switches to New Request and auto-fills a pre-filled line item (Date, Amount, Description) via `meal-allowance.js`'s `maHandleAddToNewRequest_`, reusing `employee.js`'s existing `addLineItemRow()`/`updateRunningTotal()` rather than duplicating line-item logic.
   - **Auto-attached photo proof, category locked**: the End OUT attendance scan's `Photo Link` (a column already present in the source CSV, previously unused) is now carried through the whole flow and becomes that line item's receipt automatically — `maLockRowAsMealAllowance_` injects a locked `Meal Allowance` option into that specific row's category `<select>` (disabled so it can't be changed) and replaces the file-upload field with a read-only "View attendance photo" link, storing the URL on `row.dataset.receiptUrl`. If the End OUT record has no photo, "Add to New Request" is blocked with a warning (the record is still saved to the `MealAllowances` log either way). Since Meal Allowance lines now always originate from the utility, **"Meal Allowance" was removed from the manual Category dropdown** in `index.html`'s line-item template — manual entry is Fare/Accommodation only; `Config.gs`'s `CATEGORIES` backend list is unchanged (still accepts `'Meal Allowance'` from this auto-fill path). `RequestService.gs`'s `submitLiquidationRequest` gained a `line.receiptUrl` branch — if present, it's stored directly as `ReceiptFileURL` with no Drive upload. `MealAllowanceService.gs`/`Setup.gs` also log the photo link (`PhotoLink` column) on each saved record for reference.
   - **Search locked to self**: the utility's employee search (by ID or name, look up *any* employee) was removed entirely — it now always auto-syncs to whoever is currently logged in (`maSyncSelectedEmployee_` mirrors `common.js`'s `currentEmployee`), so an employee can only ever compute their own attendance-based allowance, never someone else's. The `searchEmployeesForUtility` backend action still exists (harmless, unused by the current UI) but nothing in the frontend calls it anymore.
   - **New Request UX simplification**: the form no longer auto-adds an empty "Line 1" on login — it starts completely empty with just the "+ Add Line Item" button (`resetLineItems()` no longer calls `addLineItemRow()`). The "Line N" numbered badge was removed from every line-item card entirely (`renumberLineItems()` deleted). The remove (trash) button can now clear a line item down to zero, since starting empty is now the normal state.
   - **Header logo**: replaced the generic SVG brand icon with the actual Photoline logo image (`frontend/logo.png`) in both `index.html` and `admin.html`, floating with no border/card background, sized ~72px tall (went through a few size iterations — extra-large was tried and dialed back for balance). User plans to crop the source image tighter themselves for a cleaner fill later.
   - Backend changes (`RequestService.gs`, `MealAllowanceService.gs`, `Setup.gs`) pushed and deployed live. **`setupSheets()` needs to be re-run again** to pick up the new `PhotoLink` column on `MealAllowances`.

11. User then asked for the Meal Allowance utility's "Regular Meal Allowance" to stop being a flat ₱100 and instead automate from GPS against a new published reference sheet of stores (coordinates, regional bracket amount, and per-store assigned Tech/Area Head personal override amounts), plus removed the auto-computed Midnight Allowance tiers entirely (the code itself flagged its 3rd tier as too broad) in favor of a plain manual amount field. This went through several real-data-driven corrections in one session:
    - **v1** (`maResolveDutyLocation_`): matched both Start IN and End OUT GPS to the nearest reference store within 500m — required both to agree.
    - **v2**: a real case (SM Baliwag) showed the *reference* coordinate itself was rounded/imprecise (~1,084m off from real GPS) even though it was genuinely the right store — widened to 1.5km with Destination-text corroboration required beyond 500m.
    - **v3**: a second real case (C. Center) showed real attendance GPS itself can drift several km (Start IN 2,391m off, End OUT 4,564m off) even for a confirmed-correct, confirmed-assigned employee — the user clarified Start IN is often logged from a different location (employee starts their day elsewhere) so location should resolve from **End OUT only**, and that name-matching should be **primary**, with distance only breaking ties between same-scoring name matches or serving as a last-resort tight (500m) fallback when there's no name match at all (`maFindStoreMatchesByName_` + token-overlap scoring, stopword-filtered).
    - **v4 (final)**: the user then pointed out staff are sometimes sent to places outside the listed stores entirely (confirmed via a real "Tandang Sora" case — not in the reference sheet at all) — since the peso bracket only depends on the broad region, not the exact store, `maResolveDutyLocation_` was simplified to just use the nearest reference row unconditionally (no name-matching, no cutoff) as a stand-in for "which region is this". Name-matching code (`maFindStoreMatchesByName_`/`maNormalizeNameTokens_`/`maStoreNameTokens_`) was deleted as dead weight. The per-employee Tech/Area Head **personal override** is still gated by proximity (`MA_ASSIGNED_OVERRIDE_RADIUS_METERS`, 1.5km) but was corrected to scan the *entire* store table for the employee's own assigned row (by Biometric ID) rather than only checking whichever store happened to be globally nearest — an unrelated closer store could otherwise hide a legitimate nearby assigned-store match.
    - Also added to the New Request hand-off (`maHandleAddToNewRequest_`/`maLockRowAsMealAllowance_`): Base Location now auto-fills as `"<City> — <Area/Region>"` and locks (read-only) when the duty location resolved; Description now shows the actual point-to-point duty (`"<Start destination> → <End destination> (<hrs>)"` instead of a generic date string); Amount is now locked (read-only) unconditionally; and the Date field is now also locked (previously only Category/Receipt were).
    - Backend (`MealAllowanceService.gs`/`Setup.gs`): `saveMealAllowanceRecord` and the `MealAllowances` sheet gained `MatchedStore, City, Town, AreaRegion, AllowanceSource` columns for the payroll log's audit trail. `setupSheets()` needed re-running for these.
    - All changes verified by simulating the matching logic in Node against the real downloaded CSV data (not just live UI testing) — this repeatedly caught cases the initial design missed before the user even had to report them live.

12. User then described the real approval structure, which is a **category-based routing model**, not the flat single-Approver-account behavior that existed before: (1) an employee who is themself an **Area Head** → approved by **Jayriel Guardacasa**; (2) a **Technical** staff member → approved by **Cris Taglucop**; (3) an **Audit** staff member → approved by **Lanilyn Balane**; (4) a plain **store employee** (none of the above) → approved by *their own store's* assigned Area Head. Also asked for a "Mother Branch" field on New Request (which store an employee belongs to) and confirmed Meal Allowance utility access should be restricted to Area Head/Technical/Audit only (plain store staff get Fare/Accommodation only, no meal allowance at all). Built from a second new published reference sheet (a store directory with duplicate/blank headers, read by fixed column index, not header name) — see `CLAUDE.md`'s Architecture section for the exact column layout and file list. Key points not obvious from the code alone:
    - The fixed columns naming Jayriel/Cris/Lanilyn (with their Biometric IDs) are read live from the directory sheet each time, not hardcoded — if the org reassigns who holds these 3 roles, updating the published sheet is enough, no code/deploy needed.
    - This only changes the **Pending → Approved** stage's authorization. Reviewer/Authorizer (Mae Jean/Gilbert) are completely unaffected — still the same unscoped role check as before.
    - **Fallback is deliberately permissive**: if an employee's category/store can't be resolved (directory unreachable, or a Staff employee's `BaseLocation` doesn't match any listed store), `advanceRequestStage` falls back to "any active Approver-role account can approve" rather than blocking the request — same philosophy as the Meal Allowance GPS fallback above.
    - New `Approvers` sheet column `BiometricID` lets the backend compare "who's actually logging in" against "who the directory says is required" — **Cris Taglucop and Lanilyn Balane currently have no login accounts at all** (they only exist as fixed reference values in the directory, not in the roster) and need brand new `Approvers` rows created; Jayriel's existing row needs `BiometricID = 783` added. Per-store Area Heads need the same treatment one row per person for the Staff-routing case to actually take effect for their store — until then it safely falls back to "any Approver".
    - **Debugging note**: first live test threw `ReferenceError: getStoreDirectoryRows_ is not defined` — `StoreDirectoryService.gs` hadn't been pushed yet (`clasp push -f` needed after any new backend file, on top of being whitelisted in `.claspignore`). Second issue after pushing: the fetch silently returned null — turned out to be Apps Script's one-time authorization prompt for the *first-ever* `UrlFetchApp` call in this project (this codebase had never made a server-side external HTTP call before this feature); granting it on re-run fixed it.
    - Also added `Setup.gs`'s `applyBaseLocationDropdown_()` (called automatically at the end of `setupSheets()`): turns `Employees.BaseLocation` into a real dropdown of exact store names sourced from the same directory sheet, since a free-text mismatch there (e.g. "SM Baliwag" vs "Baliwag") is exactly what silently breaks both the Mother Branch display and the Staff-routing lookup — caught live via a real employee (Sabater, BIO 51814) whose blank `BaseLocation` meant no Mother Branch showed and no store-scoped approver could be resolved for him.

13. Same session, continued refining the category-based routing feature with several more real-data-driven fixes:
    - Added a 5th category, **HeadOffice** (an employee's Biometric ID listed under the directory's column 30, `REGULAR (HO)`), routing to a shared fixed **"ADMIN"** approver (BIO `9999`, columns 28/29) — also grants Meal Allowance utility access alongside Area Head/Technical/Audit.
    - **Department-based Technical/Audit detection**: `isTechnicalDepartment_`/`isAuditDepartment_` (loose match on `Employees.Department`, e.g. "TEC"/"Technical", "Aud"/"Auditing") as a fallback when an employee isn't the *one specific* person the directory lists as a store's assigned Tech/Auditor — many employees can carry that department code without being that unique per-store assignee. Mirrored in both `StoreDirectoryService.gs` and `employee.js`.
    - Base Location's native `<datalist>` suggestion (added earlier this session) rendered inconsistently/ugly across browsers — replaced with a hand-rolled suggestion dropdown (`employee.js`'s `wireLocationAutocomplete_`, styled `.li-location-suggestions` list in `styles.css`) that filters the same store list as-you-type instead.
    - Meal Allowance's New Request hand-off: Base Location was locked read-only when GPS resolved a store — **un-locked it**, since the auto-filled store name is only a stand-in for the *region*, not necessarily the literal establishment (real duty sometimes happens somewhere not in the store list at all). Date/Amount/Category/Receipt stay locked.
    - **Approver queue scoping**: `admin.html`'s Pending list showed every Pending request to every logged-in Approver regardless of category — confusing even though the write-side (`advanceRequestStage`) was already correctly scoped. `getAllRequestsForPayroll(statusFilter, approverBiometricId)` now filters Pending rows to only the ones that specific approver is actually meant to act on (Reviewer/Authorizer queues stay unscoped/unaffected); `admin.js` only sends `biometricId` for Approver-role logins.
    - **Staff routing now prefers the request's own line-item location over the employee's static `Employees.BaseLocation`** — confirmed via a real case (an employee whose line item said "SM Cebu" was showing in an unrelated Area Head's queue because her `BaseLocation` field pointed elsewhere/was stale). `resolveRequiredApprover_` gained a `requestLineLocation` param, tried first, falling back to `BaseLocation` only if the line location is blank/unmatched. Both `advanceRequestStage` (new `getFirstLineBaseLocation_`) and `getAllRequestsForPayroll` (batched — one pass over `RequestLines`, not per-row) pass this through.
    - **Critical data-integrity bug found in the directory sheet itself, not the code**: the "obvious" Area Head columns (11/12) turned out to be off-by-one-row misaligned with the `STORES` column for 115 of 118 stores (caught by cross-referencing a user screenshot against a fresh CSV pull — e.g. Arca South's column-11 value actually belonged to Ayala Bacolod), and blank outright for 101 of them. The reliably-aligned pair turned out to be columns 24/25 (`BIO ID`/`APPROVERS`, immediately followed by `STORES` at 26). Switched `STORE_DIR_COL_AREHEAD_BIO`/`_NAME` to 24/25 in both `StoreDirectoryService.gs` and `employee.js`, with a loud code comment warning future readers not to "fix" it back to the obvious-looking 11/12. This was the actual root cause of a real Area Head (Ochin Ibay, SM Cebu) never receiving her queue items — not a bug in the routing logic itself.
    - Also hit (and worked around) a `clasp push`/`deploy` crash — the CLI itself ran out of memory (`FATAL ERROR: ... JavaScript heap out of memory`), unrelated to any code change. Retrying with `NODE_OPTIONS="--max-old-space-size=4096" clasp push -f` (and the same for `deploy`) fixed it — worth trying first if this recurs, before assuming a code/config problem.

14. User then reported that refreshing/reloading either page logged them out (no session persistence existed anywhere in the frontend — `currentEmployee`/`currentApprover` were plain in-memory JS vars, and both pages' bootstrap scripts unconditionally forced the login view on every load). Added `sessionStorage`-based persistence (survives refresh, clears on tab/browser close — the user explicitly chose this over `localStorage`'s longer-lived "remember me"):
    - `common.js` gained `SESSION_KEY_EMPLOYEE`/`SESSION_KEY_APPROVER` constants.
    - `employee.js`: login flow refactored through a new `completeEmployeeLogin_(employee)` (also saves to `sessionStorage`), plus `restoreEmployeeSession_()` called from `index.html`'s bootstrap before falling back to the login view; logout clears the stored session.
    - `admin.js`: same pattern via `restoreApproverSession_()`/`initAdminView()`, **but the password is deliberately never persisted** (the user's explicit choice, to avoid storing a plaintext credential in browser storage) — only `{fullName, role, userId, biometricId}` is saved. Approve/Reject actions already re-prompt for the password via `window.prompt` whenever `currentApprover.password` is missing (a pre-existing pattern from the PIN/password redesign) — this now also covers the "just restored from a refresh" case for free, no new UI needed.

15. Same session, user then asked for two related feature adds, planned via a written spec/plan (`docs/superpowers/specs/2026-09-12-request-validation-and-receipt-preview-design.md`, `docs/superpowers/plans/2026-09-12-request-validation-and-receipt-preview.md`) and built with subagent-driven-development (fresh implementer + spec-compliance review + code-quality review per task):
    - **Required-field highlighting**: `employee.js`'s `handleSubmitRequest` now runs `validateRequiredLineFields_()` on Submit click (not real-time) — any line item missing Date/Category/Location/Amount/Description gets a red `.input-error` highlight (new CSS in `styles.css`) and focus jumps to the first invalid field; clears as each field is edited. Receipt was *initially* left optional in this pass (matching the user's choice at the time) — see item 16 below where that was reversed.
    - **Receipt/line-item preview modal**: clicking any line item row (both `index.html`'s My Requests, view-only, and `admin.html`'s queue) opens a shared full-screen modal (`common.js`'s `ensureReceiptModal_`/`openLineItemPreview_`, injected into the DOM once and reused) showing the receipt image plus Date/Category/Location/Description/Amount. On `admin.html`, Amount becomes editable — with its own "Save Amount" button, separate from Approve/Reject — only when it's currently that logged-in Approver/Reviewer/Authorizer's own turn to act on the request (`admin.js`'s `isLineEditableForCurrentApprover_`, reusing the existing `REQUIRED_ROLE_BY_STATUS` map). Saving calls a new backend action, `updateLineItemAmount(requestId, lineId, newAmount, userId, password, remark)` (`RequestService.gs`, registered in `Code.gs`'s `API_ACTIONS`), which deliberately mirrors every guard `advanceRequestStage` already has — role check, the same Pending-stage category/store routing re-check via `resolveRequiredApprover_`, `LockService` locking — rather than inventing a separate authorization path; it also recomputes the request's `TotalAmount` from a full re-sum of that request's lines (not a delta) and appends an audit-trail line to `Remarks` (e.g. "Amount edited by X: 100.00 → 150.00 (Fare line)"). `admin.js`'s existing password-reprompt-if-missing logic was extracted into a shared `ensureApproverPassword_()` reused by both Approve/Reject and Save Amount.
    - Old raw `<a href target=_blank>` receipt links (`common.js`'s `buildLineItemsHtml_`) were replaced — the whole line-item row is now the click target (`class="line-detail-row" data-line-id="..."`), opening the modal instead of navigating away.
    - All 6 code tasks individually passed spec-compliance + code-quality review; a final holistic cross-file review afterward found no blocking issues. Backend pushed and deployed (`clasp push -f` + `clasp deploy -i`), live-smoke-tested via `curl` against the deployed `/exec` URL.

16. Still the same session, several follow-up refinements to the receipt preview modal, driven by real usage:
    - **Zoom/pan + bigger desktop modal**: `common.js` gained `wireImageZoomPan_(img, pane)` — mouse-wheel zoom (clamped 1×–4×, center-anchored not cursor-anchored, simpler/robust), drag-to-pan once zoomed (clamped so the image can't be dragged fully out of view, using `img.offsetWidth/offsetHeight` since CSS `transform` doesn't affect layout), two-finger pinch-to-zoom and one-finger pan via the Pointer Events API (covers mouse+touch in one code path), and double-click to reset. All zoom/pan state lives in closure variables re-created fresh on every modal open (the `<img>` element itself is rebuilt each time), so no explicit reset-on-close was needed. `styles.css`'s `.receipt-modal` grows to ~100vw × 100vh (true edge-to-edge, no rounded corners/backdrop padding) at a `min-width: 900px` desktop breakpoint — the user's explicit ask after an initial 95vw/95vh version wasn't "full screen" enough.
    - **Bug found and fixed: the receipt image never actually rendered** — `DriveService.gs`'s `uploadReceiptFile_` stores `driveFile.getUrl()`, which is a Drive *viewer HTML page* URL (`.../file/d/<ID>/view?...`), not raw image bytes, so it could never load in an `<img src>` and always silently fell through to the "Preview not available" fallback. Fixed purely client-side (no backend/schema change, so it retroactively fixes every already-submitted receipt too): `common.js`'s new `driveThumbnailUrl_(url)` regex-extracts the Drive file ID and rewrites it to `https://drive.google.com/thumbnail?id=<ID>&sz=w2000` (a real image-serving endpoint — conveniently also generates a page-1 preview image for PDF receipts) for the `<img src>` only; "Open receipt in new tab" still uses the original URL.
    - **Bug found and fixed: drag-to-pan didn't work** — `<img>` elements have native browser drag-and-drop ("ghost image" drag) that hijacks the mouse-drag gesture before custom `pointermove` panning code ever sees it. Fixed with `draggable="false"` on the `<img>` plus `-webkit-user-drag: none; user-select: none;` in CSS.
    - **Download button added**: a small icon button (top-left of the modal, mirroring the close button's top-right position) links to `driveDownloadUrl_(url)` (`https://drive.google.com/uc?export=download&id=<ID>`, same regex-extraction pattern as the thumbnail helper) — lets the viewer grab the original full-resolution file from Drive, since the on-screen thumbnail is intentionally a downscaled/compressed preview for fast loading.

17. Finally, user reversed the earlier "Receipt stays optional" choice from item 15 and added a compression requirement:
    - **Receipt is now required, photo-only**: `index.html`'s file input label changed to "Receipt (Photo, required, max 5MB)", `accept` narrowed from `"image/*,application/pdf"` to `"image/*"`. `employee.js`'s `validateRequiredLineFields_` gained a file check per row — valid if `row.dataset.receiptUrl` is already set (the Meal Allowance hand-off's auto-attached photo — its file input is replaced entirely, see `maLockRowAsMealAllowance_` in `meal-allowance.js`) or the `.li-file` input has a selected file; missing gets the same `.input-error` highlight as the other required fields. `Validation.gs`'s `validateSubmission_` (the authoritative server-side check) gained the matching requirement — a line is now invalid unless `line.receiptUrl` or `line.file` is present. `Config.gs`'s `ALLOWED_MIME_TYPES` dropped `'application/pdf'`.
    - **Client-side compression toward ~1MB before upload**: since Apps Script has no image re-encode API, this has to happen in the browser before the base64 payload is ever sent. New `employee.js` function `compressImageForUpload_(file)`: skips files already ≤1MB, otherwise draws to an off-screen `<canvas>` (capping the longer dimension at 2500px — generous, rarely the limiting factor), re-encodes as JPEG via `canvas.toBlob`, stepping quality down from 0.9 in 0.1 increments until ≤1MB or a 0.5 quality floor (stops there even if still slightly over, rather than degrading legibility further — this was the user's explicit requirement: "malinaw pa rin ang resolution basta visible ang text/numbers"). Wired into `collectLineItems()` ahead of the existing `readFileAsBase64` call. `Config.gs`'s `MAX_RECEIPT_BYTES` (the server-side ceiling) dropped from 5MB to 2MB — headroom above the ~1MB target for that quality-floor edge case, while still much tighter than before.
    - Backend changes (`Config.gs`, `Validation.gs`) pushed and deployed; live-smoke-tested via `curl` (confirmed the deployment is live and `validateSubmission_` runs — a fake Employee ID test hit the employee-lookup guard first, as expected, since that check runs before the per-line receipt check).

19. User then asked for a **batch export** of processed requests, planned via the brainstorming skill's clarifying-questions flow (`docs/superpowers/specs/2026-09-12-batch-export-design.md`, `docs/superpowers/plans/2026-09-12-batch-export.md`) and built with subagent-driven-development (fresh implementer + spec-compliance review + code-quality review per task), with a mid-implementation design revision:
    - **v1 (jsPDF)**: Tasks 1-5 of the original plan built a CSV export (`admin.js`'s `csvField_`, `EXPORT_CSV_HEADERS`, `buildExportCsv_`, `downloadTextFile_`) plus a client-generated PDF via the jsPDF library (CDN-loaded), including a new backend action `getReceiptImageBase64` whose sole purpose was fetching a receipt's raw image bytes server-side so jsPDF's `addImage` could embed it without hitting a canvas-tainting error on the cross-origin Drive thumbnail URL.
    - **Revision (v2)**: after these were already implemented and reviewed, the user pointed to a sibling project (`photolinepayroll/attendance-app`'s `admin.html`) whose export feature uses a simpler, already-proven pattern — a browser print-preview window instead of a client-generated PDF file. Confirmed via clarifying questions and re-planned (`docs/superpowers/specs/2026-09-12-batch-export-design.md`'s "Revision note (v2)"). Reverted: the `getReceiptImageBase64` backend action, the jsPDF CDN `<script>` tag, and all jsPDF drawing code (summary-table row layout, `addReceiptPages_`'s sequential-fetch loop, y-position/pagination math). The CSV builder was kept exactly as built in v1 — unaffected by the revision.
    - **Final shipped behavior**: one "Export Reviewed/Disbursed" button in `admin.html`'s queue (visible to any logged-in approver role, no role gating, no date-range filter) triggers `admin.js`'s `handleExportClick_`, which calls `getAllRequestsForPayroll` for `'Reviewed'` and `'Authorized'`, merges the results, downloads the CSV, and opens a print-preview report (`buildExportReportHtml_`) via `window.open('', '_blank')` + `document.write()` — a summary table (Status column already showing "Disbursed" for `Authorized` via `STATUS_DISPLAY_LABELS`) followed by one full-page receipt `<img>` per line item using the existing `driveThumbnailUrl_()` on-screen-modal helper (no backend involvement — the browser fetches each thumbnail as a normal cross-origin image, exactly as the receipt preview modal already does), then a missing-receipts note for any line with no `ReceiptFileURL`. A code-review pass during implementation caught and fixed a Safari/Firefox popup-blocker timing bug (`window.open` must be called synchronously in the click handler, before the `getAllRequestsForPayroll` round-trip — a placeholder page is written immediately and swapped for the real report once data resolves) and a duplicate-helper cleanup.
    - **Verification performed** (final task, no real browser available in this environment): confirmed the deployed `/exec` URL (deployment `AKfycbyymBuUmMtShtXcw9YB8z-L9xsNwxIhnDZFSZJbt36wpWjyAQz4tDxZi-8CrVonRLoiSg`) is live at version `@29`; `node --check frontend/admin.js` passes; re-read `buildExportReportHtml_`/`handleExportClick_`/`csvField_`/`buildExportCsv_` end-to-end in the current file to confirm correct wiring; wrote and ran a fresh jsdom end-to-end test (loads `common.js`+`admin.js` into a real jsdom DOM, mocks `runServer` with deferred promises, clicks `#btn-export`) that confirmed `window.open` fires synchronously before the mocked data resolves (asserted via call-order tracking), a placeholder is written first and the real report second, the report HTML contains a receipt `<img>` for lines with a `ReceiptFileURL`, the missing-receipt note for a line without one, and the correct "Disbursed"/"Reviewed" labels — all checks passed. Also hit the live `/exec` URL directly with `curl` for both `getAllRequestsForPayroll('Reviewed')` (returned real joined request+line data) and `('Authorized')` (returned `[]` — no currently-disbursed requests, a valid empty result, not an error).
    - **Genuinely NOT verified — flagged for the user to check personally**: real-browser popup-blocker behavior (Safari/Firefox specifically), the actual print-preview visual appearance and pagination when printing/saving as PDF, and clicking the actual Export button in a real browser session end-to-end.

20. Same session, several more real-data-driven corrections and two new features, planned via
    plan mode with clarifying questions each time (no written spec docs this round — plans
    lived in Claude's plan-mode file, summarized here instead):
    - **Export UI split + print-report layout**: the single "Export Reviewed/Disbursed" button
      (item 19) was split into two independent buttons — "Export CSV" and "Print Preview" —
      each doing its own fetch (`admin.js`'s `fetchExportableRequests_`/`handleExportCsvClick_`/
      `handleExportReportClick_`). The print-preview report's receipt layout changed from one
      receipt per page to bucketed pages: Fare/Accommodation get 2-per-page (stacked, legible
      full-size), Meal Allowance gets 6-per-page in a 2x3 grid — explicit
      `@page { size: letter portrait; }` added since none existed before.
    - **Photo rotation added** to the shared receipt preview modal (`common.js`'s
      `wireImageZoomPan_` now returns `{rotateLeft, rotateRight}`, 90° increments, composes
      with existing zoom/pan via `transform: translate() scale() rotate()` — rotate is
      right-most/inner-most so it doesn't change what "horizontal"/"vertical" mean for pan).
    - **Real, confirmed data bug found and fixed**: `STORE_COORDINATES_CSV_URL`'s published
      sheet has duplicate column headers (`"BIO ID"` and `"REGULAR (AUDIT/TEC/STAFF)"` each
      appear twice — once for real per-store data, once for an unrelated "Technical Staff
      Roster" sub-table crammed into the same sheet). `common.js`'s old header-keyed
      `csvToObjects_` silently used the wrong (roster) column for every row, which was making
      the plain regional-bracket Regular Meal Allowance compute to ₱0 for ordinary Staff
      employees — confirmed live via a real report (Jan Marnelle Insigne, BIO 863, showing
      ₱0.00 at SM Aura instead of the correct ₱100 NCR bracket). Fixed with a new
      `parseStoreCoordinatesCsv_` in `common.js` that restores the two affected fields by
      fixed column index (2 and 3), used by both `meal-allowance.js` and a new Mother-Branch
      lookup in `employee.js`.
    - **Meal Allowance "own store" rule corrected**: previously any duty within 1.5km of ANY
      store where the employee was listed as assigned Tech/Area Head paid ₱0 (wrong — this
      was this session's own earlier, since-corrected fix). The sheet already encodes which
      *specific* assigned store is the employee's true home branch via the literal text
      `"MOTHER BRANCH"` in that row's amount cell (confirmed live: BIO 373/Cacho has a real
      ₱150 rate at Harbor Point, a store they cover, but `"MOTHER BRANCH"` text at SM Tarlac,
      their actual home) — `maResolveRegularAllowance_` now pays ₱0 only at the row literally
      marked that way, and the real override amount at any other assigned/covered store.
      `employee.js`'s identity-card "Mother Branch" display now also checks this same marker
      (via a new `resolveMotherBranchFromCoordinates_`) and prefers it over the separately-
      maintained `STORE_DIRECTORY_CSV_URL` sheet when the two disagree.
    - **Meal Allowance midnight-crossing duty support**: `#ma-duty-date` gained a "crosses
      midnight" checkbox that reveals a second date field, so a Start IN/End OUT pair spanning
      two calendar days can be found (`maHandleLoadAttendance_` previously hard-filtered to one
      date, silently excluding any End OUT record dated the next day). Midnight Allowance's
      manual input is now only shown when End OUT falls in the 6:00 PM–6:00 AM window
      (`maIsInEveningToMidnightWindow_`) instead of always being available regardless of time.
    - **GPS audit link added**: every saved Meal Allowance record now includes a Google Maps
      link built from the End OUT record's own coordinates (new `EndGpsMapLink` column,
      `MealAllowanceService.gs`/`Setup.gs`), and the same link travels into the actual
      liquidation request when handed off via "Add to New Request" (new `GpsMapLink` column on
      `RequestLines`, `RequestService.gs`/`Setup.gs`) — shown as a "View GPS Map Link" link next
      to "View attendance photo" on the New Request row, and as a "GPS Location: View Map" row
      in the shared receipt preview modal, so it's visible to the employee AND every approval
      role reviewing the request (not just buried in the internal payroll log). An earlier
      attempt appended the raw URL as text inside the Description field — corrected after the
      user flagged it as awkward/wrong; the link is now a proper field, not description text.
    - All backend changes in this item were pushed and deployed (`clasp push -f` +
      `clasp deploy -i`) and confirmed live; `setupSheets()` was re-run twice (once for
      `MealAllowances.EndGpsMapLink`, once for `RequestLines.GpsMapLink`) and confirmed by the
      user with a real saved entry showing a populated, clickable map link.
    - Work committed in two commits: `f8cbc17` (export split/layout/rotation + Meal Allowance
      data fixes + midnight-crossing support) and `3713bfc` (GPS link moved from Description
      text to a proper field).

**Two more changes were planned (via plan mode, full plan preserved at
`C:\Users\Gilbert\.claude\plans\update-plan-separate-the-lexical-riddle.md` on this machine)
and are mid-implementation when this session ended — see CLAUDE.md's "Planned work" section
for the exact done/not-done breakdown, summarized here:**
- **Zoom/pan edge-visibility fix — DONE, uncommitted.** Root cause: `wireImageZoomPan_`'s pan
  clamp used the image's un-rotated `offsetWidth`/`offsetHeight` even at 90°/270° rotation,
  where the rendered bounding box has them swapped — permanently hiding part of a rotated
  image from panning. Fixed in `common.js`'s `applyTransform()` (swaps effective width/height
  when `rotation` is 90 or 270 before computing the clamp). Confirmed via first-principles
  re-derivation that 0°/180° has no separate bug. No further work needed on this item.
- **New "Timesheet" category — partially done, uncommitted, NOT deployed.** A manually-
  selectable category (unlike Meal Allowance, injected only via hand-off) for attaching a
  reference timesheet photo used by reviewers to cross-check a request's other lines: no
  Amount/Location/Description, a Cut-off date range instead of one date, receipt still
  required. Backend (`Config.gs`, `Setup.gs`, `RequestService.gs`, `Validation.gs`) and the
  `frontend/index.html` template markup are done locally but **not pushed/deployed** and
  **`setupSheets()` has not been re-run** (so `CutoffEndDate` doesn't exist on the live
  `RequestLines` sheet yet). Still to do: `frontend/employee.js` (the `applyCategoryLayout_`
  helper and its wiring into `addLineItemRow()`/`collectLineItems()`/
  `validateRequiredLineFields_()`), `frontend/common.js` (`formatLineDateDisplay_`/
  `formatLineAmountDisplay_` helpers, `buildLineItemsHtml_` and receipt-modal display
  updates), `frontend/admin.js` (CSV export column, print-report caption fix). Resume by
  editing `frontend/employee.js` next, per the plan file's exact code.

21. Resumed the session after a usage-limit interruption and finished both items left
    mid-implementation in item 20 (per `CLAUDE.md`'s "Recently completed" section and the plan
    file `C:\Users\Gilbert\.claude\plans\update-plan-separate-the-lexical-riddle.md`):
    - Zoom/pan fix was already done and committed to the working tree from the prior session —
      no further work needed.
    - Finished the Timesheet category's frontend wiring exactly per the plan:
      `frontend/employee.js` (`LINE_ITEM_FIELDS`, `applyCategoryLayout_`, `addLineItemRow()`,
      `collectLineItems()`, `validateRequiredLineFields_()`), `frontend/common.js`
      (`formatLineDateDisplay_`/`formatLineAmountDisplay_`, `buildLineItemsHtml_`, the receipt
      modal's details pane), and `frontend/admin.js` (`EXPORT_CSV_HEADERS`/`buildExportCsv_`,
      `buildExportReportHtml_`'s caption logic). All backend pieces (`Config.gs`, `Setup.gs`,
      `RequestService.gs`, `Validation.gs`) and `frontend/index.html`'s template were already
      done from the prior session and needed no changes.
    - `node --check` passed on all three touched frontend files.
    - Pushed and deployed live (`clasp push -f` then `clasp deploy -i` against deployment
      `AKfycbyymBuUmMtShtXcw9YB8z-L9xsNwxIhnDZFSZJbt36wpWjyAQz4tDxZi-8CrVonRLoiSg`, now at
      version `@32`); confirmed live via `curl` against `getAllRequestsForPayroll`.
    - **Still needed, not done this session**: re-run `setupSheets()` from the Apps Script
      editor to materialize the `CutoffEndDate` column on the live `RequestLines` sheet (a
      real Timesheet submission will fail/misbehave until then), and a real-browser
      end-to-end test of the whole Timesheet flow (add line → toggle category → submit →
      view in My Requests/admin queue/receipt modal/CSV export/print-preview report) — nothing
      in this session touched a real browser.

22. Same day, the user actually started testing in a real browser and immediately hit a
    recurring "Unexpected token '<'" / "Login failed" / "Export failed" error on nearly every
    action (Biometric ID lookup, Approver login, the Pending queue, Export). Root-caused
    (confirmed via live `curl`/Node tests, not guessed): Apps Script's GET/POST flow always
    redirects to a one-time `script.googleusercontent.com` content URL, and that hop
    intermittently 404s — transient, since the exact same call reliably succeeds on an
    immediate retry. Two fixes, both planned via plan mode with the user's explicit sign-off on
    every trade-off (publishing 3 more sheets to CSV, accepted staleness, accepted duplicated
    routing logic) — see `CLAUDE.md`'s new "CSV-based read paths..." section for the full
    technical writeup, summarized here:
    - **Moved 3 read-only, high-frequency lookups off Apps Script onto the same
      published-CSV-parsed-client-side pattern** already used for the attendance/store
      reference sheets: Employees (Biometric ID login), and Requests+RequestLines (My Requests,
      the Approver queue, and CSV/print-preview export) — new
      `EMPLOYEES_CSV_URL`/`REQUESTS_CSV_URL`/`REQUEST_LINES_CSV_URL` in `frontend/config.js`,
      published by the user mid-session. The Approver queue's Pending-only routing scope was
      ported client-side too (`common.js`'s new `resolveRequiredApprover_`, plus
      `resolveEmployeeCategory_`/`STORE_DIR_COL_*` moved there from `employee.js` so `admin.js`
      can reuse them) — verified by running the exact routing simulation in Node against the
      live published CSVs and confirming an exact match against live `getAllRequestsForPayroll`
      results for two real accounts (Jayriel/783, Cris/33) before considering it done. All
      mutations (`submitLiquidationRequest`, `advanceRequestStage`, `updateLineItemAmount`,
      `loginApprover`, `saveMealAllowanceRecord`) deliberately untouched — still Apps Script.
    - **Added a silent auto-retry** (`common.js`'s `fetchJsonWithRetry_`, wired into the one
      shared `runServer()`) for the mutations that do still hit the flaky echo-redirect —
      retries once after 400ms before surfacing an error, covering all 5 remaining mutations
      automatically since they all go through `runServer()`.
    - The user explicitly asked whether the *Approvers* sheet (which holds plaintext passwords)
      could also move to CSV for the same speed/reliability reason — **declined**, since
      publishing it would make every Approver's password fetchable by anyone with the link, a
      real new exposure (unlike Employees/Requests, which are no more exposed via CSV than they
      already are via the existing open, unauthenticated API).
    - **Found and fixed a real bug this change introduced**: `requestsCsvCache`/
      `requestLinesCsvCache`/`employeesCsvCache` are fetched once and cached for the whole page
      session — so without something to bridge the gap, an Approve/Reject/Amount-edit/new
      submission would succeed on the server but never disappear/appear in the list until a full
      page reload (worse than the pre-existing "CSV can lag a few minutes" trade-off the user had
      already accepted for page-load speed — this was "never updates at all this session," caught
      when the user reported "pending approve/reject dapat mawawala, unless refresh"). Fixed with
      optimistic client-side cache patching right after each mutation's success response —
      `common.js`'s `patchCachedRequestStage_` (Approve/Reject), `patchCachedLineAmount_` (Save
      Amount), and `patchCachedNewRequest_` (new submission, called from `employee.js`'s
      `handleSubmitRequest` right before switching to My Requests). All three verified directly
      in Node against the real cached CSV data — confirmed a patched request's Status changes
      immediately and disappears from a Pending-filtered list, and a synthetic new request
      appears correctly alongside an employee's real existing ones without disturbing them.
    - Also converted `admin.js`'s Export CSV/Print Preview (`fetchExportableRequests_`) to the
      same CSV-based `loadJoinedRequests_` path — it's read-only and never Pending-scoped, so no
      extra routing logic was needed there.
    - **Not yet done**: none of this session's frontend changes have been committed to git (the
      backend/Timesheet changes from item 21 were already pushed/deployed, but nothing from item
      22 touches the backend — it's 100% frontend, no push/deploy/setupSheets() needed). Also
      still outstanding from item 21: `setupSheets()` re-run for `CutoffEndDate`, and a full
      real-browser Timesheet end-to-end pass.

23. New session, three separate small plans executed back to back (each via plan mode with
    clarifying questions), all pushed to Apps Script Head (`clasp push -f`) but **not yet
    deployed live** (`clasp deploy -i` not run this session) and not yet committed to git as
    of writing this entry:
    - **Sat–Wed submission window, bulk approve/disburse, export PDF fit fix.**
      `Validation.gs` blocks new submissions on Thursday/Friday (Manila time), naming the
      reopening Saturday and the week's disbursement Friday; mirrored client-side in
      `employee.js` with a banner + disabled Submit button. `common.js`'s
      `renderRequestsTable` gained optional checkbox/"select all" support; `admin.js` uses it
      to let the Reviewer/Authorizer advance many requests at once with a running total,
      reusing the existing single-request `advanceRequestStage` call in a sequential loop
      (not `Promise.all`, to avoid hammering `LockService`). The print-preview export's
      2-up/6-up receipt layout was fitting only 1 receipt per page instead of 2/6 — root
      cause was `.receipt-page` using `min-height: 90vh` (a viewport unit, meaningless when
      printed) with no real `height`, so children's `height: 100%` never resolved. First fix
      (giving `.receipt-page` a real `height: 255mm`) still didn't work — browsers don't
      reliably resolve flex/grid *percentage* heights during print pagination either. Final,
      confirmed-working-in-principle fix: explicit millimeter heights per cell (124mm × 2,
      82mm × 3) instead of any percentage/flex-grow chain. Added a grand-total row to the
      export summary too.
    - **Admin split into "Liquidation Requests" + "Reviewed & Disbursed" tabs.** The single
      queue+dropdown mixing all five statuses was confusing for Reviewer/Authorizer — split
      into a live queue (Pending/Approved/Rejected/All) and a history tab (Reviewed —
      still actionable for the Authorizer — plus Authorized/Disbursed, pure history), with
      Export CSV/Print Preview moved into the history tab since they only ever exported that
      exact status pair. Confirmed via clarifying questions with the user each time.
    - **Shorter sequential Request IDs + audit filters + a UI polish fix.**
      `IdGenerator.gs`'s `generateRequestId_()` replaced the long timestamp+random ID
      (`REQ-20260912-122045-176`) with a persistent-counter short ID (`REQ#000001`,
      `REQ#000002`, ...) via `PropertiesService`, safe under the existing `LockService` lock
      `submitLiquidationRequest` already holds when calling it. The "Reviewed & Disbursed"
      tab (the permanent audit trail — already showed full, uncapped history by construction)
      gained Employee Name and Date Requested (from/to, on `DateSubmitted`) filters alongside
      the existing Status dropdown, and was hidden entirely for Approver-role logins
      (`applyAdminTabVisibility_`) since only Reviewer/Authorizer need it. Also fixed the
      Export CSV/Print Preview buttons visually being spread far apart by
      `.card-header-row`'s 3-way `justify-content: space-between` — grouped them into a
      `.header-actions` wrapper so they sit tight together.
    - **Still needed**: `clasp deploy -i` to make the three `.gs` changes
      (`Validation.gs`/`RequestService.gs`/`IdGenerator.gs`) live on the real `/exec` URL —
      Head-only so far, per the user's explicit "locally only for checking" request earlier
      in the session. A real-browser pass on all of the above (bulk-select UX, the fixed PDF
      page-fit, the new admin tabs/filters, and confirming a real submission actually gets a
      `REQ#000001`-style ID) — nothing in this session was checked in an actual browser.
      `git commit`/`push` to GitHub, plus this same doc-update pass, are the user's explicit
      next ask (see the message that triggered writing this entry).

24. New session, resumed and confirmed via `clasp deployments` that item 23's backend changes
    were already deployed live (deployment `@34`) despite the commit message/doc note saying
    "Head-only" — the deploy had actually been run at the end of that session, just not
    reflected back into the docs at the time. Then the user showed a screenshot of a newly
    added sub-table in the published `STORE_COORDINATES_CSV_URL` sheet: **BIO ID / SENIOR
    HEAD / Area-Region / Meal Allowance**, currently one person (Jayriel Guardacasa, BIO 783)
    with a different peso amount per broad region (₱200 for MINDANAO/VISMIN/NORTH LUZON/SOUTH
    LUZON/CAVITE AREA, ₱100 for NCR AREA). Planned via plan mode with clarifying questions
    (confirmed: treat as a general, data-driven "Senior Head" role category, not hardcoded to
    Jayriel; source from the same sheet, not a new one) and implemented:
    - Live-fetched and parsed the real CSV in Node first to confirm the exact column layout
      (columns 24-27) before writing any code — same verification discipline as the earlier
      store-directory column-index work.
    - `frontend/common.js`'s `parseStoreCoordinatesCsv_` gained fixed-column-index reads for
      the new columns, stored under collision-safe keys (`SeniorHeadBioId`/`Name`/`Region`/
      `Amount`), plus a new `buildSeniorHeadBracket_()` that scans all rows into a
      `{bioId: {region: amount}}` lookup — picks up any future Senior Head added as a new row
      with no code change. `frontend/meal-allowance.js`'s `maResolveRegularAllowance_` checks
      this bracket first (region-wide, no proximity radius, unlike the existing per-store
      Tech/Area Head override), falling through to the existing paths if the employee isn't
      listed or their current region isn't in their table.
    - **Real bug found and fixed as a side effect**: the sheet edit that added the Senior Head
      columns reused two header names already in use elsewhere in the same row —
      `"Area/Region"` (already at column 17) and `"Meal Allowance"` (already at column 5) —
      which silently broke the existing header-keyed parsing the same way an earlier session's
      `BIO ID`/`REGULAR (AUDIT/TEC/STAFF)` duplicate-header bug did (see `common.js`'s existing
      comment on that class of bug, now updated to describe both rounds). Confirmed live: 113
      of 119 stores' `Area/Region` was reading blank (breaking the on-screen "Location"
      display), and every Tech-role personal override amount was silently resolving to 0.
      Fixed with the same fixed-column-index pattern as the first round.
    - Verified directly against live data (not just `node --check`): re-fetched the real
      published CSV in Node, ran the new parsing/bracket-building/resolution functions against
      it, and confirmed `Area/Region` is now non-blank for all 119 rows, a real Tech override
      amount resolves correctly (150, not 0), BIO 783 resolves to ₱200 at a MINDANAO-region
      store and ₱100 at an NCR-region store (matching the screenshot exactly), and an unrelated
      employee at the same stores still gets the flat regional bracket, unaffected.
    - 100% static frontend change (`common.js`, `meal-allowance.js`) — no backend push/deploy
      or `setupSheets()` needed, live immediately. **Not yet checked in a real browser** — only
      verified via the Node simulation against live CSV data.
    - `CLAUDE.md`/`resume.md` updated and this session's changes committed/pushed to GitHub as
      the user's explicit next ask.

25. New session, two Approvers-side usability requests, planned via plan mode (Explore agents
    surveyed the existing receipt modal and bulk-select code first, then clarifying questions on
    scope) and built entirely in the frontend (`common.js`, `admin.js`, `admin.html`,
    `styles.css`) — no backend changes, no deploy needed:
    - **Messenger-style Prev/Next attachment navigation in the receipt modal.** Clicking a line
      item still opens the same shared modal, but if the request has 2+ line items it now shows
      Prev/Next arrow buttons plus an "N / total" counter overlaid on the image pane, and
      Left/Right arrow keys navigate too — matching how Facebook Messenger's single-attachment
      viewer works. `wireLineItemRows_` now resolves the clicked line's *index* within
      `request.lines` (the full array was already sitting in scope, no new plumbing needed) and
      hands off to a new `openLineItemPreviewWithNav_(lines, index, computeLineOptionsFn)`, which
      recomputes the editable/onSaveAmount pair for whichever line is currently shown (needed
      since Save Amount must always target the *currently displayed* line, not the originally
      clicked one) and re-invokes the existing `openLineItemPreview_` — zoom/pan/rotation state
      naturally resets per attachment since a fresh `<img>` is built every call, matching
      Messenger's own behavior. The existing single global `keydown` listener (already handling
      Escape) was extended to also read `modal.currentNav.onPrev`/`onNext` for the arrow keys,
      rather than adding a new listener per modal open.
    - **Bulk select extended to every approval stage, including Reject.** Previously bulk
      select-all only existed for Approved→Reviewed and Reviewed→Authorized, and only ever did
      the forward action — no bulk on Pending (deliberately excluded before) and no bulk Reject
      anywhere. Confirmed via clarifying questions that both should be added: the Pending queue
      an Approver sees is already server-side scoped to only their routed requests, so
      bulk-approving within that pre-filtered list carries no new authorization risk (`advanceRequestStage`
      still independently re-checks routing per item regardless). Removed the
      `statusFilter !== 'Pending'` exclusion in `loadAdminRequests`, and extended
      `makeBulkController_` with a second "Reject Selected" button sharing the same checkboxes/
      running-total/confirm/password-gate/sequential-processing flow as the forward action —
      only the target stage (`'Rejected'`) and confirm wording differ. Both bulk bars in
      `admin.html` gained the new button, wrapped in a `.bulk-action-buttons` flex group.
    - **Bug found and fixed along the way (CSS): nav/download/rotate buttons weren't scoped to
      the image pane.** `.receipt-modal-image-pane` had no `position: relative`, so every
      absolutely-positioned overlay button appended inside it (download, rotate, and the new
      Prev/Next/counter) was actually positioning itself relative to the whole `.receipt-modal`
      card — harmless by coincidence for top-left-anchored buttons, but the new right-anchored
      Next button and center counter would land at the edge/center of the *entire* modal
      (bleeding into the details pane on desktop's side-by-side layout) instead of the image
      area. Fixed with one `position: relative` on `.receipt-modal-image-pane`.
    - **Real, confirmed bug found and fixed, unrelated to the two features above**: user reported
      expanding a request row on the "Reviewed & Disbursed" tab showed the row highlighting as
      expanded but the line-items panel stayed completely blank, no console error. Verified with
      a Node+jsdom harness against the real live published CSVs (not just code inspection) that
      `buildLineItemsHtml_`/`renderRequestsTable` correctly produce the full 9-line-item table for
      the exact reported request (`REQ-20260912-122045-176`) in isolation — ruling out a data or
      parsing bug. Root cause found by simulating **both admin tabs rendered at once** (as
      `admin.html` actually does — both tables stay in the DOM simultaneously, just CSS-hidden
      when inactive): `toggleRow`'s panel lookup (`common.js`) used a global
      `document.getElementById('detail-panel-' + idx)`, but both tabs' tables number their rows
      from 0, so `detail-panel-0` existed twice in the document and `getElementById` always
      grabbed the *first* one — silently writing content into the other (hidden) tab's panel
      while the currently-visible one stayed empty. No exception, since the wrong panel was still
      a valid element. Fixed by scoping the lookup to `container.querySelector('#detail-panel-' +
      idx)` instead of a global id search. Re-verified the exact collision scenario (two tables,
      both idx=0) in the jsdom harness after the fix — the correct table's panel now renders its
      9 lines and the other tab's panel is confirmed untouched.
    - `node --check` passes on both touched `.js` files. **Not yet checked in a real browser** —
      verified via Node/jsdom simulation against live CSV data only; still to confirm personally:
      Prev/Next arrows position correctly and don't overlap the details pane on desktop, arrow-key
      navigation, bulk-approve on the Pending queue, and bulk-Reject on all three bars.

26. New session, three more user-reported issues, planned via plan mode with Explore agents +
    clarifying questions. All 100% frontend (`frontend/common.js`, `frontend/admin.js`,
    `frontend/admin.html`) — no backend push/deploy needed:
    - **Mobile "Failed to fetch" fix.** Root-caused via an Explore agent: `common.js`'s
      `fetchJsonWithRetry_()` only ever retried when the response body was bad JSON (the known
      transient Apps Script echo-redirect 404) — a genuinely rejected `fetch()` promise (a
      dropped/unstable cellular connection) propagated straight through as a raw
      `TypeError: Failed to fetch`, shown to the user verbatim in `employee.js`'s
      `setMessage(errorEl, err.message, true)` call sites. There was also no timeout anywhere,
      so a stalled connection could hang indefinitely instead of failing fast. Fixed with a new
      shared `fetchWithRetry_()`: wraps every request in a 25s `AbortController` timeout plus one
      silent 400ms-backoff retry on actual network failure (not just bad JSON), and throws a
      friendly `"Connection problem — please check your signal and try again."` message once
      retries are exhausted. `fetchJsonWithRetry_` (every RPC call — login, submit, every
      mutation) and a new `fetchTextWithRetry_` (the Biometric ID login's CSV lookup,
      `loadEmployeesCsv_`, previously a bare unretried `fetch()`) both build on it.
    - **Approver queue visibility — two passes, self-corrected mid-session.** First pass (per the
      user's initial ask, "approvers can see only the list what request they approve"): hid the
      Status filter dropdown entirely for Approver-role logins and hardcoded their queue view to
      `Pending` only (`applyAdminTabVisibility_` hiding `#admin-status-filter-field`,
      `loadAdminRequests()` forcing `statusFilter = 'Pending'`). The user then came back (in
      Filipino) clarifying that went too far — they also want to see requests **they've already
      approved**, not just their live Pending queue. Corrected: restored the dropdown (removed
      the hiding logic) and instead widened the existing `resolveRequiredApprover_` routing-scope
      check in `loadAdminRequests()` — previously gated to `req.Status === 'Pending'` only — to
      apply to every Status option (Pending/Approved/Rejected/All), since the check itself is
      stage-independent (resolved from the employee's Department/BaseLocation and the request's
      own line location, not from `Status`). End result: an Approver's dropdown still offers all
      four options, but every one of them is now scoped to only the employees routed to that
      specific Approver — switching to "Approved" shows their own approval history, not
      everyone's. Reviewer/Authorizer's separate "Reviewed & Disbursed" tab/filter was untouched
      by either pass.
    - **Print Preview: approver names added to each receipt page.** The export report's summary
      table (page 1) already showed `ApprovedBy`/`ReviewedBy`/`AuthorizedBy` with dates — but the
      individual receipt image pages further down only captioned Request ID/Employee/Date/
      Category/Amount, confirmed via an Explore agent before writing any code. Added a second
      caption line per receipt in `buildExportReportHtml_` — "Approved by X · Reviewed by Y ·
      Authorized by Z" (only the stages that have actually happened; `ApprovedBy`/`ReviewedBy`
      always present since only Reviewed/Authorized statuses are exportable, `AuthorizedBy` only
      once Disbursed) — reusing the exact field names already present on the request object, no
      backend or CSV changes needed.
    - `node --check` passes on all touched files. **Not yet checked in a real browser** —
      throttled/offline-toggle retry behavior, the Approver dropdown's per-status scoping, and
      the new receipt-caption line all still need a manual pass. `CLAUDE.md`/`resume.md` updated
      and this session's changes committed/pushed to GitHub as the user's explicit next ask.

27. New session, user asked for an Authorizer-only emergency escape hatch from the existing
    Sat–Wed submission window: search an employee, grant them a 1-hour, self-expiring
    exemption so they can submit during the normally-blocked Thu/Fri window. Planned via
    plan mode: an Explore agent first mapped every existing pattern to reuse (credential/
    role-gate shape from `advanceRequestStage`, sheet-migration pattern, the
    already-unused-but-functional `searchEmployeesForUtility`), then three clarifying
    questions were asked and answered before writing the plan — re-granting an already-
    exempted employee **replaces** with a fresh 1-hour window (no merge/reject); the
    Authorizer's panel **shows a live list** of everyone currently exempted, not just a bare
    grant form; and the Authorizer can **manually revoke** an active exemption early via a
    per-row button, not only let it expire naturally. Built and deployed same session:
    - New backend file `ExemptionService.gs` (whitelisted in `.claspignore`) and a new
      `SubmissionExemptions` sheet tab, following every existing convention exactly:
      `getActiveExemptionForEmployee_`/`isExemptionRowActive_` derive "active" as
      `RevokedDate` blank AND `ExpiresAt > now` (no boolean status column); revoke is
      always a soft update, never a row delete, so the sheet is its own audit trail;
      `grantSubmissionExemption`/`revokeSubmissionExemption` mirror `advanceRequestStage`'s
      exact credential-resolve → role-gate → `LockService` pattern, hardcoded to
      `ROLE_AUTHORIZER` rather than looked up from a status map since this isn't a
      stage-advance action.
    - `Validation.gs`'s `submissionWindowError_()` — the single call site, from
      `validateSubmission_` — changed from zero-arg to accepting `employeeId`, checking for
      an active exemption before returning the Thu/Fri block message. Purely a lazy
      timestamp comparison at call time — no cron, no trigger, nothing that "closes" an
      exemption except the next read simply no longer counting it as active.
    - `admin.html`/`admin.js` gained a new tab (initially labeled "Emergency Exemption",
      renamed to **"Submission Exemption"** after the user asked for a plainer label
      following a short suggestions-and-pick exchange — only user-facing text changed, the
      file/sheet/function names stayed as `ExemptionService.gs`/`SubmissionExemptions`/etc.),
      gated to `currentApprover.role === 'Authorizer'` only — a **positive** role check,
      the opposite shape from the existing history tab's negative `!== 'Approver'` gate,
      since granting a submission bypass is specifically an Authorizer-level power nobody
      else should even see the option for. Employee search reuses
      `searchEmployeesForUtility` (`MealAllowanceService.gs`) — its first real frontend
      consumer, previously defined but completely unused. The active-exemptions list has a
      purely cosmetic client-side 30-second countdown (`setInterval`, only ticking while
      that tab is actually showing, cleared on tab switch/logout) — the server-side
      timestamp comparison is what's actually authoritative regardless of any client drift.
    - `employee.js`'s submission-window UX mirror (`applySubmissionWindowState_` and the
      real submit-click guard in `handleSubmitRequest`) became exemption-aware via a new
      `checkMySubmissionExemption` read action, deliberately **failing closed** on any
      error — unlike this app's fail-open routing fallback elsewhere (a UX convenience),
      this is a security-relevant gate, so a check failure should only ever produce a
      wrongly-blocked submit, never a wrongly-allowed one; `Validation.gs` stays the real
      authority regardless of what this client mirror shows.
    - `Code.gs` gained 4 new `API_ACTIONS`; `common.js`'s `READ_ONLY_ACTIONS` gained the 2
      pure-read ones (`checkMySubmissionExemption`, `getActiveSubmissionExemptions`) so they
      route via GET.
    - **Verified**: `node --check` passed on every touched frontend file; a throwaway Node
      simulation (scratchpad, not committed) of the active/expired/revoked/re-grant-
      replaces/non-Thu-Fri-never-blocks logic all passed. Pushed (`clasp push -f`, confirmed
      `ExemptionService.gs` was actually in the uploaded file list — the `.claspignore`
      allowlist footgun this repo has hit before) and deployed live (`clasp deploy -i`
      against the existing deployment ID, now `@35`). `setupSheets()` was re-run by the user
      directly in the Apps Script editor (execution log confirmed "Setup complete." with no
      errors) to create the `SubmissionExemptions` tab — a live `curl` smoke test against
      `getActiveSubmissionExemptions` failed with `"Sheet not found"` *before* that run and
      returned `[]` correctly *after*, confirming both that the deployed code path is real
      (not silently no-op-ing) and that the tab now exists.
    - **Not yet done**: the actual Authorizer search → grant → see-in-list → countdown →
      revoke flow has not been exercised in a real browser, nor has an exempted employee's
      Submit button actually being confirmed to re-enable and a real submission succeeding
      during a live Thu/Fri window. `CLAUDE.md`/`resume.md` updated and this session's
      changes committed/pushed to GitHub as the user's explicit next ask.

28. New session, user reported the app "lagging" on submit/upload/data-loading under
    multi-user load and suggested a first-come-first-served queue so concurrent access
    wouldn't crash/lag Google Sheets. Planned via plan mode: an Explore agent first
    confirmed the backend already serializes every mutation through one shared
    `LockService.getScriptLock()` (so "one at a time" already existed), then three
    clarifying questions settled the approach (lightweight tuning, not a full ticket
    queue; exact processing order doesn't matter; retries should be silent, no visible
    "queued" UI) before a Plan agent designed the fix, refined after reading the actual
    files (`RequestService.gs`, `DriveService.gs`, `IdGenerator.gs`) — the plan's
    original "temporary Drive folder token" idea for pre-lock uploads was replaced with
    a cleaner two-phase-lock design once `generateRequestId_()`'s fast
    `PropertiesService` counter (no external I/O) was confirmed, preserving the
    existing `<EmployeeID>/<RequestID>/` Drive folder convention exactly. Built and
    deployed same session:
    - `submitLiquidationRequest` (`RequestService.gs`) split into 3 phases: a short
      lock just to generate `requestId`/`lineId`s, unlocked Drive receipt upload(s)
      using that real ID, then a second short lock for the actual `Requests`/
      `RequestLines` Sheet writes — since all 5 mutation entry points in this app
      (submit, advance-stage, edit-amount, grant/revoke exemption) share one
      script-wide lock, this was blocking every queued action app-wide, not just other
      submissions, on Drive's real external-API latency. Accepted tradeoff: a Sheet
      write failing after a successful Phase-2 upload orphans that file in Drive — no
      rollback built (no test suite, rare failure path, more Drive API surface isn't
      worth it for this), documented explicitly in `CLAUDE.md` instead.
    - `waitLock` raised `10000` → `20000` on `submitLiquidationRequest` (both phases),
      `advanceRequestStage`, `updateLineItemAmount`; left at `10000` on the two rare
      Authorizer-only exemption actions. `SheetService.gs`'s uncached full-sheet reads
      and per-field writes were deliberately left alone this pass — shared by every
      other backend file, riskier to touch without test coverage, and not the dominant
      lag source once Drive I/O moved out of the lock.
    - `frontend/common.js`'s `fetchJsonWithRetry_` gained a second, independent retry
      budget that fires only on a well-formed `{success:false, error:'System is
      busy...'}` response (`500/1000/2000/4000ms` backoff) — silent from the user's
      perspective (existing spinner keeps showing), and layered after the existing
      network/malformed-JSON retry without touching `runServer` or any call site.
    - Pushed (`clasp push -f`) and deployed (`clasp deploy -i`, now `@36`); confirmed
      live via `curl` against `getAllRequestsForPayroll` for both `Reviewed` and
      `Authorized` filters.
    - **Separate follow-up same session**: user shared a screenshot showing visible lag
      typing into the Authorizer's Submission Exemption search box. Root cause: that
      search called the Apps Script action `searchEmployeesForUtility` (full, uncached
      `Employees` sheet read) on every debounced keystroke. Fixed by porting the same
      search logic to a new `frontend/common.js` function,
      `searchEmployeesFromCsv_()`, run against the already-cached published Employees
      CSV (`loadEmployeesCsv_()`, the same cache the Biometric ID login uses) — 100%
      frontend, no backend change, live as soon as `admin.js`/`common.js` are served.
      Verified against the real live published CSV in Node (not just code
      inspection): searching "celis" correctly matches employee 150 (Celis, Louwin).
    - Work committed and pushed to GitHub as commit `9061ea9`
      ("Reduce lock contention lag and speed up exemption employee search").
    - **Not yet done**: no real-browser or real-concurrent-multi-user test of any of
      this — cannot be simulated via curl/Node alone. Specifically unverified: whether
      lag/"System is busy" failures actually drop under real concurrent load; whether
      the 20s `waitLock` ever makes a single user wait uncomfortably long in silence;
      whether the busy-retry could mask a genuinely stuck backend behind repeated
      silent retries; the orphaned-Drive-file edge case actually occurring; and that
      the Submission Exemption search actually feels fast in a real browser.

29. Same session, right after the concurrency fix went live, the user shared a screenshot of
    an Approver ("Mjean.photo") hitting "Login failed: Connection problem — please check your
    signal and try again." on `admin.html`, happening intermittently for multiple people (not
    just one person's device). Investigated via plan mode with an Explore agent before
    touching anything: confirmed this specific message can only come from `common.js`'s
    `fetchWithRetry_` when the raw `fetch()` promise itself rejects or the 25s
    `AbortController` timeout fires after retries run out — structurally unrelated to the
    concurrency fix just shipped (`loginApprover` never returns `{success:false,...}`, so the
    new busy-retry branch can't even match it, and its backend path has no `LockService` call
    at all). Most likely cause given it hit multiple people: Apps Script's known
    cold-start/echo-redirect dance occasionally outlasting the old 1-retry budget, or a brief
    real network drop — not a code bug. User confirmed the fix direction (make retries more
    forgiving, same shape as the busy-retry backoff just built). Raised `fetchWithRetry_`'s
    default attempts from 2 to 3 (1 retry → 2 retries) with a new increasing backoff schedule
    `NETWORK_RETRY_DELAYS_MS = [400, 1200]` replacing the old fixed 400ms delay;
    `fetchJsonWithRetry_`'s default moved to match since both share one counter.
    `FETCH_TIMEOUT_MS` (25s) left unchanged. 100% frontend (`common.js`), no backend deploy.
    - **Verified**: `node --check` passes; a Node simulation of the retry indexing confirmed
      exactly 3 total attempts with 400ms then 1200ms backoff.
    - **Cannot verify without it recurring in the wild**: the root cause was inferred, not
      directly observed (no way to reproduce a cold-start or network drop on demand), so
      there's no way to confirm this actually resolves the intermittent login failures until
      the affected users try again.

30. New session, resumed via `resume.md`/`CLAUDE.md`, then the user asked to update the
    "Print Preview" export report: arrange the summary table by Employee ID, and show a
    summary total of expenses per employee grouped by their Crediting Date (disbursement
    Friday) — itemized request/description pages and the Approved/Reviewed/Verified columns
    stay as-is. Planned via plan mode (an Explore agent first mapped the exact current
    structure of `buildExportReportHtml_`/`fetchExportableRequests_`/`loadJoinedRequests_`,
    confirmed field names and that the Authorizer→Verifier rename only touched display text
    — `AuthorizedBy`/`AuthorizedDate`/`STATUS_AUTHORIZED='Authorized'` are all still the real
    internal names; a Plan agent then designed the grouping approach), plus three clarifying
    questions confirmed: group by Employee ID then subtotal per Crediting Date within each
    employee (not one flat per-employee subtotal); CSV export stays untouched (Print Preview
    only); and the itemized receipt pages should also reorder to match the new Employee
    ID/Crediting Date grouping so the whole report reads as coherent per-employee packets.
    100% frontend (`frontend/admin.js` only) — no backend, schema, or CSV export change.
    - New pure helper `groupRequestsForReport_(requests)`: sorts by `EmployeeID` (numeric-
      aware string compare) then `CreditingDate` (blank/null sorts last within an employee —
      a legacy/not-yet-disbursed row reads as "not yet scheduled," not "earliest"), then
      buckets into `{employeeId, employeeName, creditingDate, requests: [...]}` groups.
    - `buildExportReportHtml_`'s summary-table build now walks these groups instead of the
      flat `requests` array, inserting a `subtotal-row` ("Subtotal — <EmployeeName> —
      Crediting <date|N/A>", summing that group's `TotalAmount`) after every group with 2+
      requests — single-request groups skip the subtotal since it would just repeat that
      one row's own Total column. (The overall grand-total row's own `<tfoot>` wrapper was
      later removed — see the follow-up below.) A new `.subtotal-row` CSS rule (light gray
      background + bold, prints fine
      in black-and-white) was added next to the existing `.grand-total-row` rule in the
      report's inline `<style>` block (the whole report is a single generated HTML string
      with inline CSS, not `styles.css` — confirmed by reading the file before editing).
    - The itemized receipt-page build (2-up Fare/Accommodation, 6-up Meal Allowance
      buckets) now iterates the same `groups` structure rather than the flat array, so
      receipt pages follow the same Employee ID → Crediting Date order as the summary
      table — the bucketing/chunking/caption logic itself is byte-for-byte unchanged.
    - **Verified**: `node --check frontend/admin.js` passes; a standalone Node test of
      `groupRequestsForReport_` against synthetic multi-employee/multi-date data confirmed
      numeric-aware Employee ID ordering, blank-`CreditingDate`-sorts-last, and correct
      subtotal-eligibility (2+ request groups get a subtotal row, single-request groups
      don't) — all assertions passed.
    - **Not yet done**: no real-browser check of the subtotal row's visual styling in an
      actual print/PDF render, or whether the reordered receipt-page sequence reads well
      end-to-end — flagged for the user to check personally. `CLAUDE.md`/`resume.md`
      updated and this session's change committed/pushed to GitHub as the user's explicit
      next ask; no `clasp push`/`clasp deploy` needed since nothing backend changed.
    - **Same-session follow-up**: user then reported the Print Preview's Grand Total row
      was printing on every page of the summary table instead of once at the end. Root
      cause: it was wrapped in `<tfoot>`, and Chrome/Firefox repeat a table's `<tfoot>` at
      the bottom of every printed page a multi-page table spans (mirroring how `<thead>`
      repeats at the top) — the `subtotal-row`s added above were unaffected since those
      are plain `<tbody>` rows. Fixed by moving the Grand Total into a plain
      `<tr class="grand-total-row">` appended as the last row of `<tbody>` instead of a
      `<tfoot>` — a `<tbody>` row only ever renders once, wherever it falls in the table's
      content flow, so it now lands on the table's actual last page. Also added a static
      two-column **signature block** (blank underline + label + Date line for "Reviewer"
      and "Verified by") right after `</table>` and before the itemized receipt pages, for
      a physical pen signature on the printed copy — planned via plan mode with two
      clarifying questions (placement: right after the summary table, not at the very end
      of the document; content: a blank line only, not pre-filled with the recorded
      `ReviewedBy`/`AuthorizedBy` names, since those are already shown per-row in the
      table). Appears exactly once per report, not per employee group or per page.
      **Verified**: `node --check` passes; rendered `buildExportReportHtml_` in Node
      against mock request data and confirmed no `<tfoot>` remains anywhere in the output,
      the Grand Total row is the last child of `<tbody>`, and the signature block appears
      exactly once. **Not yet checked in a real browser** — the signature block's actual
      print appearance and whether it ever splits awkwardly across a page break. Committed
      and pushed to GitHub as the user's explicit next ask; still 100% frontend, no
      backend/deploy step needed.

31. Same session, user asked for two more related changes: (1) Export CSV/Print Preview
    should let Payroll actually select what gets printed — e.g. by Crediting Date, by
    name — instead of always exporting every Reviewed/Disbursed request; and (2) once a
    disbursement cycle finishes (the day after a request's Crediting Date), that request
    should disappear from the employee's own "My Requests" view, but stay visible forever
    to Reviewer/Verifier for audit reference. Planned via plan mode: an Explore agent
    first confirmed exact current behavior — `fetchExportableRequests_` independently
    re-fetched every Reviewed/Authorized request regardless of the history table's own
    Status/Employee Name/Date Requested filters; an Approver-role login's queue
    (`loadAdminRequests`'s `queueStatuses`) already never includes Reviewed/Authorized in
    any filter state, so it was already impossible for an Approver to see a Disbursed
    request at all, date or no date; and the Reviewed & Disbursed tab is Reviewer/Verifier-
    only and explicitly the permanent, unfiltered audit trail — then three clarifying
    questions confirmed: reuse/extend the existing history filter bar for exports (add a
    Crediting Date range) rather than a separate export panel; the hide rule is a plain
    calendar "today > CreditingDate" cutoff, no business-day skipping; and the hide rule
    only touches My Requests (no Approver-side change needed, since it was already moot
    there). 100% frontend (`admin.html`, `admin.js`, `common.js`, `employee.js`).
    - Extracted `loadAdminHistory`'s inline filter logic into a shared
      `getFilteredHistoryRequests_(allRequests)` (Status/Name/Date Requested, now also
      Crediting Date range), used by both the on-screen render and
      `fetchExportableRequests_` — so Export CSV/Print Preview now export exactly what's
      currently on screen instead of an independent unfiltered fetch.
    - Added two new date inputs (`admin-history-crediting-date-from`/`-to`) to the same
      filter bar as the existing Date Requested range, wired the same way. Composes with
      AND alongside the existing filters; a `Reviewed`-status row (no `CreditingDate` yet)
      is excluded whenever the crediting-date range is actively narrowing, since it has
      nothing to compare against.
    - New `isPastCreditingDate_(creditingDateStr)` in `common.js` (calendar-only "today >
      CreditingDate" comparison, local midnight-to-midnight, CreditingDate itself still
      shows). `employee.js`'s `loadMyRequests()` filter gained a check to drop an
      `Authorized` request once its CreditingDate is past — silent, no "N hidden" note,
      matching the existing precedent set by the Approver queue's own silent scoping.
    - **Verified**: `node --check` passes on all four touched files; a standalone Node
      test of the filter-composition logic and `isPastCreditingDate_` against synthetic
      data confirmed correct AND-composition across all four export filters, and that a
      My-Requests simulation hides a request credited yesterday, keeps one credited today,
      and never hides a non-Authorized request — all assertions passed.
    - **Not yet done**: no real-browser check that Export CSV/Print Preview actually
      reflect an applied Crediting Date filter end-to-end, or that a real Disbursed
      request disappears from an employee's My Requests the day after its CreditingDate
      (can't be verified live without a real date rollover or adjusted test data).
      `CLAUDE.md`/`resume.md` updated and this session's change committed/pushed to
      GitHub as the user's explicit next ask; no backend/deploy step needed.

32. Same session, user (in Filipino) asked for a more direct export mechanism: check
    exactly which requests (e.g. 3 specific ones) and only those go into Print
    Preview/Export CSV; remove the "Date requested — from/to" filter entirely; and
    clean up the filter bar's UI/UX. Confirmed via clarifying questions (also in
    Filipino): one shared checkbox column, always available on the "Reviewed &
    Disbursed" table regardless of status filter or role (previously checkboxes only
    rendered when filtering "Reviewed" as a Verifier, for bulk-disburse — that gate
    needed decoupling from "can select rows for export"); and when nothing is
    checked, export falls back to the existing filtered-view behavior, unchanged.
    100% frontend (`admin.html`, `admin.js`, `styles.css`).
    - New module-level `historyExportSelection_`, reset every `loadAdminHistory()`
      run. `renderRequestsTable` is now always called with `selectable: true`; its
      `onSelectionChange` always updates `historyExportSelection_`, and additionally
      calls `historyBulkController_.updateSelection` only when the existing
      bulk-disburse eligibility (`bulkEligible`) also happens to be true — so the
      same checkbox column now serves two independent purposes without either one
      blocking the other.
    - `fetchExportableRequests_` checks the explicit selection first (bypassing all
      filters when non-empty) before falling back to `getFilteredHistoryRequests_`.
    - Removed `admin-history-date-from`/`-to` (the `DateSubmitted`-based "Date
      requested" range) entirely — fields, filter logic, and event listeners all
      deleted. The Crediting Date range filter (added last session) is unaffected.
    - Filter bar restyled into a `.filter-panel` (light inset background, small
      "Filters" header, new "Clear filters" button resetting Stage/Name/Crediting
      Date and reloading) instead of floating fields directly under the card
      header; added a small "N requests selected — export will use only these"
      hint line near the export buttons so the otherwise-invisible selection
      effect on Export is visible.
    - **Verified**: `node --check` passes; confirmed no dangling references to the
      removed date-filter IDs remain anywhere in `frontend/`; a standalone Node
      test confirmed an explicit selection of 3 is returned exactly (ignoring an
      active Status filter that would otherwise exclude them), an empty selection
      falls back to the filtered view, and a stale selected ID is silently ignored.
    - **Not yet done**: no real-browser check of the new filter-panel/hint visual
      appearance, checking specific rows and confirming Export CSV/Print Preview
      include exactly those, or the "Clear filters" button. `CLAUDE.md`/`resume.md`
      updated and committed/pushed to GitHub as the user's explicit next ask; no
      backend/deploy step needed.

33. New session, resumed via `resume.md`/`CLAUDE.md`, then the user asked for a
    correction to the post-cycle hiding behavior from item 30: confirmed the existing
    Disbursed-hiding rule (hidden from the requestor's My Requests and every
    Approver the day after cycle end, but permanently visible to Reviewer/Verifier
    for audit reference) was already correct as-is, and asked to extend the same
    rule to **Rejected** requests too. 100% frontend (`common.js`, `employee.js`,
    `admin.js`, `admin.html`), no backend/deploy needed.
    - Renamed `common.js`'s `isPastCreditingDate_` → `isPastCutoffDate_` (one call
      site, low risk) since it's now used for two different cutoff dates —
      `CreditingDate` for Disbursed, `RejectedDate` for Rejected — not just crediting
      date. Logic itself (strictly-after-today's-calendar-date, local time) is
      unchanged.
    - `employee.js`'s My Requests filter gained a second cutoff check: a Rejected
      request with a `RejectedDate` in the past also drops off, same as Disbursed.
    - `admin.js`'s "Liquidation Requests" queue tab (shared by every role) gained the
      same cutoff check for Rejected — it disappears from the live queue for
      Approver/Reviewer/Verifier alike the day after rejection.
    - `admin.js`'s "Reviewed & Disbursed" tab (visible only to Reviewer/Verifier, via
      the pre-existing `applyAdminTabVisibility_` role gate) gained `Rejected` as a
      third permanent status alongside Reviewed/Authorized — new "Rejected" option
      added to `admin-history-filter` in `admin.html`, `historyStatuses` in
      `getFilteredHistoryRequests_` extended to include it. This is the request's new
      permanent home once it ages out of the live queue, mirroring how Disbursed
      already worked.
    - **Bug found and fixed along the way, exposed by this change rather than
      pre-existing on its own**: `buildExportReportHtml_`'s per-receipt caption
      unconditionally read `'Approved by ' + req.ApprovedBy`, assuming every
      exportable request had been approved — true for Reviewed/Authorized, but not
      for a request Rejected at the Pending stage before any Approver ever acted on
      it (would have printed "Approved by undefined"). Made every segment
      (Approved/Reviewed/Verified/Rejected by) conditional on that field actually
      being present.
    - Deliberately left `EXPORT_CSV_HEADERS`/`buildExportCsv_` unchanged — no new
      `RejectedBy`/`RejectedDate` columns added, since the backend already appends a
      "Rejected by X: remark" line to `Remarks`, which the CSV already exports;
      adding dedicated columns wasn't asked for and would be scope creep beyond the
      visibility fix.
    - **Verified**: `node --check` passes on all three touched JS files; confirmed no
      dangling references to the renamed `isPastCreditingDate_` remain anywhere in
      `frontend/`; a standalone Node simulation of the cutoff boundary (today/
      yesterday/tomorrow) confirmed today and future dates are never "past" and a
      date one day in the past always is. **Not yet checked in a real browser**: a
      real Rejected request actually disappearing from the queue/My Requests the day
      after rejection (can't be verified live without a real date rollover or
      adjusted test data), and the new "Rejected" option's appearance/behavior in the
      Reviewed & Disbursed tab and its CSV/Print Preview export.

34. New session, resumed via `resume.md`/`CLAUDE.md`, then the user reported that
    submitting a new request sometimes takes a long time and ends up appearing in
    "My Requests" **3-5 times, each with a different sequential RequestID**. Root
    cause found by tracing the actual retry/lock code (not guessed): `submitLiquidationRequest`
    (`RequestService.gs`) has no idempotency key at all — every call unconditionally
    generates a new `REQ#000xxx` and appends full new rows — while `frontend/common.js`'s
    `fetchWithRetry_`/`fetchJsonWithRetry_` retry layer (added for mobile network
    resilience, see item 28) resends the *exact same POST body* as a brand-new request
    on a 25s timeout/network failure/busy response, and aborting the client's `fetch()`
    does **not** cancel the Apps Script execution already running server-side (confirmed
    via the existing 302→echo-redirect-URL comment already in `common.js`) — so a slow
    submission (Phase 2's unlocked Drive upload is the likely slow part) can finish
    successfully on the server while the client, having already timed out and retried
    2-4 more times, ends up creating that many independent duplicate requests.
    - Backend fix, `RequestService.gs`'s `submitLiquidationRequest`: added a dedupe
      layer keyed by a new `payload.clientRequestId`, using
      `CacheService.getScriptCache()` (same primitive `StoreDirectoryService.gs`
      already uses) — reuses the existing Phase 1 `LockService` lock rather than
      adding a new one. Before validation, a `clientRequestId` whose final result is
      already cached short-circuits to that cached result (no new ID, no re-upload,
      no re-write). Inside the Phase 1 lock, an `'IN_PROGRESS'` marker is written for
      a first-seen `clientRequestId` before releasing the lock; a near-concurrent
      duplicate call that finds that marker releases the lock and does a short bounded
      poll (`Utilities.sleep`, ~15s total) waiting for the original call's real result
      to appear, returning it once it does — rather than returning a generic error or
      racing to do the same Drive upload/Sheet writes twice. A poll timeout, and every
      failure path in Phase 2/3, fall back to/clear the marker respectively so a
      genuinely failed submission can still be retried fresh rather than getting stuck
      replaying `IN_PROGRESS` or a stale failure forever. Calls with no
      `clientRequestId` (e.g. a stale cached frontend page) behave exactly as before —
      fully backward compatible, no schema/`setupSheets()` change.
    - Frontend fix, `frontend/employee.js`'s `proceedWithSubmit_`: generates one
      `clientRequestId` (new `generateClientRequestId_()` helper added to
      `frontend/common.js`, `crypto.randomUUID()` with a `Date.now()+Math.random()`
      fallback) once per submit click, before the `runServer('submitLiquidationRequest', ...)`
      call — since `fetchWithRetry_`/`fetchJsonWithRetry_` resend the same `options`
      object (and thus the same JSON body) across all of their own internal retries,
      this ID stays identical across every automatic retry of that one click, which is
      exactly the case the backend needs to collapse into one result. A later manual
      re-click (only possible after the button re-enables on a genuine terminal error)
      gets a fresh ID and is treated as a new, separate submission — an accepted, much
      rarer edge case, not the reported bug.
    - Deliberately left `common.js`'s retry/timeout/busy-backoff logic itself
      untouched — it's a working, documented mitigation for transient network/
      echo-redirect failures used by every other action in the app (logins,
      approvals, etc.); the actual bug was that `submitLiquidationRequest` alone had
      no way to tell "this is the same attempt retried" from "this is a new attempt,"
      which this fix addresses directly instead of weakening retries app-wide.
    - **Verified**: `node --check` passes on both touched frontend files and on a
      temp-renamed copy of `RequestService.gs`; a standalone Node simulation of the
      cache-based dedupe state machine (replay-after-success returns the *original*
      `requestId` instead of creating a new one; a concurrent retry against an
      `IN_PROGRESS` key waits and returns the original's real result once published;
      independent `clientRequestId`s never interfere with each other; a failure clears
      the marker so a genuine resubmit isn't stuck) — all assertions passed. `clasp
      push -f` + `clasp deploy -i` against the existing live deployment
      (`AKfycbyymBuUmMtShtXcw9YB8z-L9xsNwxIhnDZFSZJbt36wpWjyAQz4tDxZi-8CrVonRLoiSg`,
      now `@38`) succeeded; a live `curl` smoke test (two identical POSTs with the same
      `clientRequestId`, using a deliberately-invalid Employee ID so nothing gets
      written to the live Sheet) confirmed the deployed code runs without error and
      returns consistent, well-formed JSON on both calls.
    - **Not yet done, by explicit user choice**: a true end-to-end live test (submit
      a real request twice with the same `clientRequestId` and confirm only one real
      row/RequestID results) was offered and the user chose to skip it rather than
      write test data into the live production Sheet/Drive — asked to confirm via the
      next genuine user submission instead. Also not yet observed: whether this
      actually eliminates the reported duplicates in the wild (the root cause was
      inferred from code tracing, not directly reproduced), and how the ~15s
      `IN_PROGRESS` poll behaves under real concurrent load from multiple different
      employees submitting near-simultaneously (should be unaffected, since it's keyed
      per-`clientRequestId`, but hasn't been observed live).

35. New session, resumed via `resume.md`/`CLAUDE.md`, then the user asked (in Filipino)
    to add a filter for employee name or Bio ID to the "Liquidation Requests" tab in
    `admin.html`, used by Approvers/Reviewers/Verifiers to find requests. Confirmed via
    clarifying questions: one combined search box ("Search by name or Bio ID") rather
    than two separate fields, and the same combined search added to the "Reviewed &
    Disbursed" history tab too (which previously had a separate Employee Name-only
    filter, see item 14), for consistency across both tabs. 100% frontend
    (`frontend/admin.html`, `frontend/admin.js`), no backend/schema/deploy needed — in
    this app "Bio ID" is just `EmployeeID` (the employee-facing UI already renamed
    "Employee ID" to "Biometric ID no.", item 8; there is no separate BiometricID field
    on Employees — that column only exists on the `Approvers` sheet, identifying
    approvers, not employees), and `EmployeeID`/`EmployeeName` are already present on
    every request object from `loadJoinedRequests_()`.
    - **Queue tab** (`view-admin-queue`): the previously bare Stage `<select>` is now
      wrapped in a `.filter-panel` (reusing the exact structure/CSS from the history
      tab's filter bar, item 14 — no new CSS needed) with a `.field-row` containing the
      Stage select alongside a new `#admin-queue-search-filter` text input, plus a new
      `#btn-clear-queue-filters` (`.btn-link`) that resets Stage to `'Pending'` and the
      search box to empty, then reloads.
    - **History tab**: the existing `#admin-history-name-filter` field was renamed to
      `#admin-history-search-filter` with the same "Search by name or Bio ID" label/
      placeholder, replacing its name-only behavior.
    - `admin.js`'s `loadAdminRequests()` and `getFilteredHistoryRequests_()` both gained
      an identical combined-match check — a lowercased substring match against either
      `req.EmployeeName` or `String(req.EmployeeID)` — computed once per call and ANDed
      into the existing status/routing/cutoff-date filter chain each function already
      had. `fetchExportableRequests_` needed no changes since it already delegates to
      `getFilteredHistoryRequests_`, so Export CSV/Print Preview automatically respect
      the new search box too, same as the Crediting Date range filter before it.
    - **Verified**: `node --check frontend/admin.js` passes; grepped the repo to confirm
      no remaining references to the old `admin-history-name-filter` id anywhere in
      `frontend/`. **Not yet checked in a real browser** — searching by partial name,
      searching by Bio ID, and "Clear filters" resetting both tabs correctly all still
      need a manual pass.

36. Same day, new ask: Approver/Reviewer/Verifier need to flag a single attachment on a
    request as **not part of the expenses** — amount automatically 0, with a remarks
    reason. Confirmed via clarifying questions: "Include again" allowed (restores the
    original amount), reason required, employee sees the "Not included" tag + reason in
    My Requests, and Export CSV/Print Preview keep the line labeled "Not included"
    (not dropped).
    - **Backend** (`RequestService.gs`, `Code.gs`, `Setup.gs`): new POST action
      `setLineItemExclusion(requestId, lineId, excluded, reason, userId, password)`.
      `updateLineItemAmount`'s guard chain (credentials → role for current status →
      Pending routing BiometricID check → line belongs to request) was extracted
      unchanged into `authorizeLineEdit_`, and its re-sum + Remarks append into
      `recomputeRequestTotalAndAppendRemark_`; both actions use them. Exclude saves
      `OriginalAmount`, sets `Amount=0`, `Excluded=TRUE`, `ExcludedReason`, `ExcludedBy`;
      include-again restores and clears. `updateLineItemAmount` now refuses an excluded
      line. Timesheet lines can't be excluded. Four new `RequestLines` columns added to
      `setupSheets()`'s header list.
    - **Frontend** (`common.js`, `admin.js`, `styles.css`): `isLineExcluded_`, a
      "Not included" badge + reason in the shared line-items table (so the employee sees
      it too) with a struck-through amount, modal controls ("Mark as Not included" with
      required reason / "Include again") shown under the same gate as Save Amount,
      `patchCachedLineExclusion_` for instant UI update, `setLineItemExclusion_` in
      `admin.js`, `Excluded`/`ExcludedReason` CSV columns, Print Preview caption suffix.
    - **Verified**: `node --check` on all touched files; Node simulation of the real
      `RequestService.gs` against an in-memory sheet + of the cache patch — all
      assertions passed. Deployed `@39`; live `curl` returned the expected
      bad-credentials JSON.
    - **Not yet done**: user must re-run `setupSheets()` in the Apps Script editor to
      create the four columns. Not yet checked in a real browser.

37. New session, the user shared screenshots of real duplicate rows (`REQ#000203/204/205`,
    `REQ#000201/202` — same employee, same amount, same day, but different sequential
    RequestIDs) and asked to fix it, following up on item 16/34's idempotency fix. Traced
    the real root cause (not guessed) via a `/code-review` on the reported symptom: item
    16's `clientRequestId` dedupe only collapses an *automatic* frontend retry of the same
    submit click — these duplicates carried **different** RequestIDs, meaning the server
    saw genuinely distinct `clientRequestId`s, i.e. separate manual Submit clicks. Chain:
    `submitLiquidationRequest` can legitimately run long under load (two 20s lock waits
    plus an unbounded Phase 2 Drive upload); a same-`clientRequestId` retry only polls the
    dedupe cache for ~15s before giving up and returning `{success:false, error:'System is
    busy, please try again.'}`; `frontend/common.js`'s `fetchJsonWithRetry_` already
    silently retries that up to 4x (~1 more minute), but once exhausted the error reaches
    `frontend/employee.js`'s `proceedWithSubmit_`, which re-enables the Submit button
    without clearing the still-filled-in form; the user, seeing the form untouched, clicks
    Submit again — which mints a **brand-new** `clientRequestId`, completely bypassing the
    cache, and appends a real second row.
    - **Content-based fallback dedupe (the actual fix)**: `RequestService.gs` gained
      `findRecentDuplicateRequest_(employeeId, lineRows)` + `buildLineSignature_`/
      `buildLineSignatureKey_`, called at the very start of Phase 3 (already inside
      `lock2`, so it's serialized against every other concurrent submit the same way the
      rest of the app already is) — looks for an existing **Pending** request from the
      same `EmployeeID`, submitted within `DUPLICATE_SUBMIT_WINDOW_MS_` (3 minutes), whose
      line items match (Date/Category/BaseLocation/Amount/Description, order-independent).
      If found, the append is skipped entirely and the existing request's ID is returned as
      a normal success — same shape as a cache hit, just discovered by content instead of
      by `clientRequestId`, so it catches a genuine manual resubmit regardless of what ID it
      carries. Because it runs under the shared lock, two near-simultaneous duplicate
      attempts still resolve safely: whichever wins the lock first writes the real row, the
      other finds it and coalesces (its own Drive upload, if any, is orphaned — the same
      accepted tradeoff already documented for Phase 2/3 failures).
    - **Modest poll-window increase**: `SUBMIT_DEDUPE_POLL_ATTEMPTS_` raised from `10` to
      `20` (~15s → ~30s), giving a same-`clientRequestId` retry more room to catch a slow
      original call finishing before falling back to the content-based check above.
    - **Frontend message tweak**: `proceedWithSubmit_` now shows "Your submission may still
      be processing — please check My Requests before submitting again." specifically for a
      busy-retry failure (matched via the same `/busy/i` pattern `common.js` already uses),
      instead of the bare "System is busy, please try again." — steers the user away from
      an uninformed resubmit, though the content-based check above is now the real safety
      net regardless of what the user does next.
    - **Verified**: `node --check` on `frontend/employee.js`; a standalone Node simulation
      of `buildLineSignature_`/`findRecentDuplicateRequest_`'s logic against synthetic data
      (duplicate submitted 30s ago is detected; one 5 minutes ago is not, outside the
      window; a different employee with an identical signature is not; a recent request
      with one differing line is not; a non-Pending/Authorized match is ignored;
      multi-line requests match regardless of line order) — all 6 assertions passed.
      `clasp push -f` + `clasp deploy -i` → live at `@40`; live `curl` smoke test (POST
      with a deliberately-invalid Employee ID, following the documented 302→echo-URL dance)
      confirmed the deployment runs and correctly rejects at the employee-lookup guard
      before ever reaching the new dedupe logic, so nothing was written to the live Sheet.
    - **Not yet done, by explicit choice** (same reasoning as item 16): a true end-to-end
      live test — two genuinely separate manual submissions of identical data within the
      3-minute window, confirming only one real row results — was not run against
      production data, to avoid writing test rows into the live Sheet/Drive. Whether this
      actually eliminates the duplicate clusters reported in the screenshots has not been
      directly observed yet, only reasoned through from the traced root cause.

38. Same-day follow-up: the user shared screenshots of two *new* duplicate clusters —
    `REQ#000225/227` (Genita Reyes) — asking again what the real cause was. Rather than
    guessing, pulled the live `REQUESTS_CSV_URL`/`REQUEST_LINES_CSV_URL` CSVs directly via
    `curl` to get real timestamps and real line-item content instead of trusting the
    screenshots alone. Found two distinct situations bundled in what looked like one
    recurrence:
    - `REQ#000203/204/205` (Patani) all predate item 37's Sep 29 1:20 AM deploy —
      expected, already-documented pre-fix gap, not a new bug.
    - `REQ#000225/227` (Genita) — submitted **171 seconds apart**, inside item 37's
      3-minute dedupe window, and diffing the two requests' 11 line items in the
      `RequestLines` CSV confirmed they're byte-identical (Date/Category/BaseLocation/
      Amount/Description all match, only `ReceiptFileURL` differs, as expected from two
      separate Drive uploads) — happened **after** item 37's fix was live. A genuine gap
      in the deployed fix, not a repeat of the old known issue.
    - **Root cause, found by reading the deployed code against the real timing**:
      `submitLiquidationRequest`'s Phase 2 captures `now = new Date()` *before* running
      Drive uploads (that's what becomes `DateSubmitted`). But `findRecentDuplicateRequest_`
      computed a **fresh** `new Date().getTime()` at check-time, inside Phase 3 — i.e.
      *after* the current (second) submission's own Drive uploads had already run. For an
      11-receipt submission, that upload delay alone can add tens of seconds, so by the
      time the check actually executed, real elapsed time since the first request's
      `DateSubmitted` had already crept past 180s, even though the two requests' own
      recorded `DateSubmitted` values were only 171s apart. The window was effectively
      shrunk by however long the second submission's own upload took — exactly the
      scenario (many receipt photos) most likely to produce a slow original that
      provokes a manual resubmit in the first place.
    - **Fix** (`RequestService.gs`): `findRecentDuplicateRequest_` now takes an explicit
      `referenceTimeMs` param instead of computing its own timestamp; the call site
      passes `now.getTime()` (the same Phase-2-start value already captured before
      uploads) — anchoring the window to "how long ago did the user actually click
      Submit," not "how long ago did the check happen to run." Also widened
      `DUPLICATE_SUBMIT_WINDOW_MS_` from 3 to 5 minutes for extra headroom, confirmed
      with the user beforehand (options offered: 5 min / 10 min / keep 3 min +
      anchoring-only).
    - **Verified**: syntax-checked via `new Function(src)`; a standalone Node harness
      (stubs `getAllRowsAsObjects_`/`Utilities`/`Session`, loads only the
      constants+helpers portion of `RequestService.gs` into a `vm` context — same
      approach as prior sessions' simulations) reproduced the **exact live Genita
      scenario** (171s apart + simulated upload delay) and confirmed the fix catches it;
      plus 7 more assertions (5-min window boundary at 299s/301s, different employee,
      different line content, non-Pending candidate, order-independent line matching,
      and a missing `referenceTimeMs` failing safe rather than silently misbehaving) —
      8/8 passed. `clasp push -f` + `clasp deploy -i` → live at `@41`; live smoke test
      confirmed both a GET read action and the POST submit path (deliberately-invalid
      Employee ID, following the documented 302→echo-URL redirect) work on the new
      deployment, nothing written to the live Sheet.
    - **Live data cleanup**: asked the user whether to reject the 3 existing duplicate
      rows (REQ#000227, REQ#000204, REQ#000205) via a one-off script or leave them for
      manual cleanup — user chose to reject them manually through `admin.html`'s normal
      flow (real credentials, proper audit trail) rather than have a script touch
      production data directly. Left untouched (still `Pending`) as of this session.
    - **Not yet done, by explicit choice** (same reasoning as items 16/37): no real
      end-to-end live duplicate test was run against production data. Whether the fix
      actually eliminates future occurrences isn't directly observed yet, only reasoned
      through from the traced root cause and confirmed via the Node harness reproducing
      the exact live failure that was found.

## Known loose ends / not yet done
- **Items 14-17 above (session persistence, receipt preview modal + zoom/pan/download, receipt required + compression) have not been manually tested in a real browser.** Split status, confirmed by asking "has this actually been working?" and checking rather than assuming:
    - **Confirmed live via `curl` against the deployed `/exec` URL** (server-side logic, testable without a browser): `updateLineItemAmount` rejects bad credentials; `submitLiquidationRequest` now rejects a line with no `file`/`receiptUrl` (`"Line 1: a receipt photo is required."`) and rejects a PDF mime type (`"receipt file type not allowed (application/pdf)."`); the file picker's `accept="image/*"` change means a PDF can't even be selected anymore. A full successful-submission test was deliberately skipped to avoid writing real test data into the production Sheet/Drive.
    - **Genuinely NOT verified — client-side-only, `curl` can't exercise it**: the actual **compression step** (`compressImageForUpload_` in `employee.js` — canvas re-encode toward ~1MB, quality stepped down from 0.9 to a 0.5 floor). It's in the deployed code and passes `node --check`, but nobody has yet uploaded a real large receipt photo and confirmed the file that lands in Drive is actually ~1MB and still legible. Likewise untested: session persistence across refresh, the zoom/pan/drag/download modal interactions, and the Approver Save Amount UI flow.
    - Worth a real end-to-end pass: log in on both pages and refresh; submit a request with a blank field and with no receipt (should block on both); open a receipt preview and try scroll-zoom, drag-pan, double-click-reset, and the download button; as an Approver during their own turn, edit and save a line item's Amount; select a large photo as a receipt and confirm it actually shrinks toward ~1MB while staying legible.
- Old unused `Index.html`/`CSS.html`/`JS_Common.html`/`JS_Employee.html`/`JS_Admin.html` files still sit in the **remote** Apps Script project (clasp doesn't delete remote files that vanish locally) — harmless but could be manually deleted in the Apps Script editor for cleanliness.
- Old `Name`/`PIN` columns (from the PIN scheme, before User ID + password) and older `ProcessedBy`/`ProcessedDate` columns (from the original single-step approval) are all sitting unused in the `Approvers`/`Requests` sheets — `createOrMigrateSheet_` only adds missing columns, never removes old ones. Worth a manual cleanup pass in the Sheet UI at some point, not urgent.
- No automated tests exist anywhere in this project.
- Security model is intentionally incremental, not fully "real" — User ID + password login is a step up from free-text names (server-verified identity+role on every action) but passwords are plain text with no rate-limiting/session expiry. Documented in `CLAUDE.md`; don't silently "harden" this further (hashing, real accounts, etc.) without an explicit ask.
- **`Approvers` sheet needs real data entered** (see item 12 above): `BiometricID` for Jayriel (783, confirmed done); brand-new login rows for Cris Taglucop (33) and Lanilyn Balane (452) — confirmed done, both already have working logins with correct `BiometricID`s; a shared **"ADMIN"** login row with `BiometricID = 9999` for HeadOffice-category routing (item 13) — not yet confirmed set up; and one row per per-store Area Head who should be able to approve their own store's plain-staff requests (several confirmed already set up — Richard Bual/SM Calamba, Ochin Ibay/SM Cebu, others — but not necessarily all 118 stores). Until a given store's Area Head has a row, that store's Staff-category requests fall back to "any active Approver" — not stuck, just unscoped.
- **Some employees' `Employees.BaseLocation` values predate the new dropdown** and may not exactly match a store name in the directory sheet (known case: Sabater, BIO 51814, was blank) — worth an audit pass across the whole `Employees` sheet now that the dropdown will flag mismatches with Sheets' invalid-data warning. Note this matters less than it used to for routing specifically, since Staff-category routing now prefers the request's own line-item location first (item 13) — `BaseLocation` is only the fallback.
- **Janelyn Taglucop Angcay (BIO 51077)** was expected by the user to be an Area-Head-category person (routing to Jayriel) but isn't currently listed anywhere in the directory sheet — resolves as plain Staff instead. If she's meant to be Area Head, she needs adding to the directory's columns 24/25 (paired with any store in column 26) — a data fix, not code.
- **The directory sheet's columns 11/12 are dead/misleading data** (see item 13's row-misalignment bug) — worth flagging to whoever maintains that external sheet, since they could either be cleaned up/removed, or fixed to realign with `STORES`, at which point revisit whether `StoreDirectoryService.gs`/`employee.js` should switch back or a maintainer explicitly confirms 24/25 should remain authoritative long-term.
- **Batch export (item 19) print-preview window has not been tested in a real browser.** Deployment/syntax were confirmed live, and the export logic was verified end-to-end with a jsdom simulation plus live `curl` calls against `getAllRequestsForPayroll`, but a jsdom test can't see actual rendering. Still outstanding, for the user to check personally: whether the popup actually opens (vs. gets blocked) in real Safari/Firefox/Chrome; the print-preview report's real visual appearance (summary table styling, receipt image sizing/legibility); and the browser's print dialog/"Save as PDF" pagination behavior when a request has multiple lines with receipts.

39. **Backend speed pass: per-execution memo, batched Sheet writes, CacheService for
    Employees/Approvers/SubmissionExemptions, and timing logs.** Users reported lag on login,
    submit, and status updates. Tracing showed the main cost was wasted Sheet API calls, not
    a missing cache: every `SheetService.gs` helper re-ran `openById` + a header read (~6-8x per
    `advanceRequestStage`), `updateRowFields_` wrote one cell at a time, submit did one
    `appendRow` per line, and `getEmployeeByID` ran twice per submit. Deployed `@42`.
    - `SheetService.gs`: `getSheet_`/`getHeaderMap_` memoized in plain globals (one execution
      only, so never stale across calls; `resetSheetMemo_()` is called by `Setup.gs` after it adds
      columns). `updateRowFields_` writes each run of *contiguous* changed columns with one
      `setValues` and never rewrites untouched cells (so a text ID can't be re-parsed as a
      number). New `appendRowsFromObjects_` (submit Phase 3 writes all lines in one call),
      `getRowObject_` (one read per request row instead of one per cell), `timeStep_(label)`
      (logs `[timing] label @ +Nms` to the Executions log, used in submit/`advanceRequestStage`/
      `loginApprover`).
    - New `CacheLayer.gs` (whitelisted in `.claspignore`): chunked JSON cache (30k chars per
      chunk; one `CacheService` value is capped at 100KB), and a per-sheet **version token** -
      a reader captures the token before reading, every write bumps it
      (`invalidateSheetCache_`, called from all three write helpers), so a reader that raced a
      writer stores under a dead version and is never served. Any cache error falls back to a
      direct sheet read. `getAllRowsAsObjects_(sheet, {fresh:true})` bypasses it.
      TTLs: Employees 300s, Approvers 120s (holds plaintext passwords, so shorter; a deactivated
      approver can remain valid up to 120s - accepted, same security-model stance as the rest of
      the app), SubmissionExemptions 30s plus invalidate-on-write (`isExemptionRowActive_` still
      evaluated on every read). **Requests/RequestLines are deliberately never cached** -
      status, routing and recompute decisions must read fresh data. The TTL map is built in a
      function, not at file top level, because Apps Script file load order means `Config.gs`'s
      `SHEET_*` constants may not exist yet. `clearAllCaches_()` (run from the editor) forces
      hand-edits to Employees/Approvers to show immediately.
    - `StoreDirectoryService.gs` now uses the chunked cache (the old single `put` silently failed
      over 100KB, which made every approver resolve as "not found") plus a per-execution memo so
      the directory isn't re-parsed per Pending row.
    - Redundant reads removed: `validateSubmission_` hands its verified Employee row back via
      `validatedEmployee_` (no second Employees read); `getAllRequestsForPayroll` reads
      RequestLines once and `buildRequestsWithLines_` indexes lines by RequestID instead of an
      O(R x L) filter; `advanceRequestStage`/`authorizeLineEdit_` read the request row once.
    - **Verified**: syntax checks; a Node `vm` harness (fake Sheet/Cache) confirmed one
      `openById` across many helper calls, a contiguous batched update is a single `setValues`
      with the untouched text cell intact, a >100KB chunked round trip, invalidation, `fresh`
      bypass, an evicted chunk giving a miss, and fallback when the cache throws; a regression
      run of the real `.gs` files confirmed `advanceRequestStage`, a wrong-role rejection,
      `submitLiquidationRequest` (including the `clientRequestId` replay) and
      `getAllRequestsForPayroll` behave the same, with `openById` calls per advance down from
      ~6-8 to 1. Live smoke test (GET list, bad-credential login via the 302 redirect) passed.
    - **Not yet done / cannot verify here**: whether real users see faster login, submit and
      Approve. Read the `[timing]` lines in the Apps Script Executions log for the real numbers.
      This does not address Drive upload time, shared-lock contention, or Apps Script cold
      start / the 302 redirect behind the intermittent "Connection problem".

40. **Print Preview: exactly one emphasized total per employee per disbursement.** On the printed
    hard copy an auditor couldn't tell which figure is "what this employee gets for this
    disbursement". `frontend/admin.js`'s `buildExportReportHtml_` now applies a per-group rule
    (group = one `EmployeeID` + one `CreditingDate`, from `groupRequestsForReport_`): a group with
    **one** request emphasizes that request's own row; a group with **2+** requests keeps its request
    rows plain and emphasizes only the subtotal row. Both use the new `.emphasis-row` style: **bigger
    bold text** (12px; the user rejected a row tint/borders) with a **yellow background on the Total amount
    cell only** (`.total-cell`, `print-color-adjust: exact` so it survives printing), replacing the old gray `.subtotal-row`
    look. The whole report also now prints **all black** — text, table lines/borders, signature
    lines, table header (white bg, black text) (a `filter: grayscale(100%)` on receipt
    images was tried and **removed**: it made Chrome's print preview hang on "Loading preview..." with many
    receipts; images stay in their original color — use the print dialog's "Black and white" Color option). Also `tr { page-break-inside: avoid }`. Same
    employee on two Crediting Dates = two groups, so each gets its own emphasized line. An earlier
    attempt (highlight *every* request row plus a `#` column) was wrong per the user and was reverted
    before commit. Columns, Grand Total, signature block, receipt pages, CSV export and the
    "subtotal only for 2+" rule are unchanged. 100% frontend, no deploy needed.
    - **Verified**: `node --check`; a Node `vm` harness rendering the real function (3 requests
      for one employee -> plain rows + emphasized subtotal; 1 request -> emphasized row, no subtotal;
      same employee on two dates -> both rows emphasized) confirmed exactly one emphasized line per
      group, Grand Total last and not emphasized, no `<tfoot>`, one signature block. **Not yet checked
      in a real browser or printed PDF** (look on paper, color and black-and-white, page breaks).
    - **Follow-up: print page size is now long bond 8.5 x 13 in** (`@page { size: 215.9mm 330.2mm; margin: 12mm }`,
      user's choice over US Legal 8.5x14 / a custom 11x13). Because the receipt layouts use explicit mm heights
      (see item 6), they were recomputed for the taller ~306mm content area: 2-up cells 124mm -> 147mm, 6-up rows
      82mm -> 97mm (both still exactly 2 / 6 receipts per page). Summary table needs no change - it just flows
      onto fewer pages. **Not yet checked in a real printed PDF**: that exactly 2 and 6 receipts still fit per page.
    - **Follow-up: Bio ID column in Print Preview; table stays portrait with normal text wrapping.**
      `buildExportReportHtml_` has a new "Bio ID" column (`EmployeeID`, right after Request ID) — only the
      column, not added to the subtotal label or receipt captions, to save paper; Subtotal/Grand Total
      `colspan`s adjusted (3 -> 4). Two layout experiments were **tried and rejected by the user** and fully
      removed: (1) `white-space: nowrap` + an inline shrink-to-fit script (font got unreadably small in
      portrait), (2) a named landscape `@page summary` for the summary section. Final: same portrait long-bond
      `@page` as the receipts, wrapping allowed, table font 11px (`em`-based padding/emphasis), and
      `@media print { body { margin: 0 } }` since `@page` already provides the 12mm margin (the body's own
      16px was doubling up). **Not yet checked in a real printed PDF** (page count / fit).

41. **Meal Allowance: Mother Branch ₱0 zone is 1.5km; nearest assigned store wins.** The single 5km
    assigned-store radius let a Mother Branch and a nearby covered branch both match, and
    `maResolveRegularAllowance_` (`frontend/meal-allowance.js`) took the first in sheet order. Now: a
    "MOTHER BRANCH" row qualifies only within `MA_MOTHER_BRANCH_ZERO_RADIUS_METERS` = 1500 (rule from the
    user: within 1km = at home, the 1-1.5km band also pays no allowance, so effectively 1.5km); other
    assigned rows keep `MA_ASSIGNED_OVERRIDE_RADIUS_METERS` = 5000; among qualifying rows the **nearest**
    wins regardless of sheet order. Senior Head bracket and the regional fallback are unchanged. 100%
    frontend, no deploy.
    - **Verified**: `node --check`; a Node `vm` harness against the real function (MB at 0.9/1.4km -> 0,
      1.6km -> regional, covered branch within 5km -> override, nearest wins with MB first or last,
      non-assigned employee -> regional) all passed. **Not yet checked in a real browser** or against live
      BIO 373/470 data.

42. **Cloudflare Worker migration: explored, then cancelled.** User asked whether Apps Script could be replaced by
    the Google Sheets API behind a free server (Cloudflare Workers + Durable Object lock, Sheets stays the
    database). Built and deployed a prototype (read actions, login, mutations, submit/dedupe, a test copy of the
    spreadsheet); outputs matched live Apps Script and were 3-5x faster. Found that the Sheets API allows only
    ~60 reads and ~60 writes per minute per service account (batched every mutation to 1 read + 1 write), that
    dates must be written as `M/d/yyyy H:mm:ss` text to display like Apps Script's (Safari can't parse ISO with a
    space), and a service account could not yet be proven able to upload receipts (Drive folder never shared).
    User then cancelled and asked to return to the previous state: both Workers deleted, `worker/` and the
    service-account key file removed locally. The user then revoked the key in Google Cloud and deleted the
    `TEST COPY` spreadsheet, so nothing from the attempt remains except an empty `photoline-expenses.workers.dev`
    subdomain and the Google Cloud project with Sheets/Drive APIs enabled. Only `.gitignore` gained lines that
    keep `frontend/Dfiles/` out of git.

43. **Faster Submit/Approve inside Apps Script (see CLAUDE.md item 42 for the full design).** Backend deployed
    `@43`: `reserveRequestId`, `uploadReceipt` (one photo per call, no lock), `advanceRequestsBatch` (one lock,
    one read, shared `advanceOne_` guards), idempotent replay (`alreadyApplied`), submit accepts a reserved
    `requestId`. Frontend (committed + pushed to `main` as `d95cb62`): `outbox.js` (IndexedDB outbox, background reserve -> parallel photo
    uploads -> submit, resumes after refresh, Retry/Discard on failure), `employee.js` (Submit saves locally and
    jumps to My Requests; pending cards), `admin.js` (optimistic Approve/Reject + background batch queue with
    restore-on-failure banner). Verified with Node harnesses (32 backend, 14 outbox + IndexedDB resume, 13
    approver-queue checks) and the real pages in jsdom; the user ran it locally against the live backend and
    **confirmed it works**; **not yet checked on a phone (iOS Safari) or under real multi-user load, and no real
    timings yet**. Next: watch the `[timing]` lines in the Apps Script Executions log, and do a phone pass
    (11-photo submit, weak signal, refresh mid-upload, bulk approve ~10, failure paths). The three duplicate
    requests REQ#000227/204/205 (item 38) are still Pending for the user to reject in `admin.html`.


44. **Meal Allowance priority fix (see CLAUDE.md item 43).** 51077 at an assigned store (Limketkai) showed 200
    instead of 75 because the Senior Head bracket was checked before the assigned-store proximity override. Order
    is now assigned store -> Senior Head -> regional. Pushed to `main` (`6edff44`); awaiting the user's retest
    after GitHub Pages updates. If still 200: need the End OUT GPS for 2026-10-09 to check the 5km radius / sheet data.

45. **ADMIN can approve Area Head requests (see CLAUDE.md item 44).** `approverMatchesRequired_` + `bioIds` in
    `StoreDirectoryService.gs`/`common.js`; used by `RequestService.gs` and `admin.js`. Pending: the user must run
    `clasp push -f` and `clasp deploy -i` for the backend part, and confirm the ADMIN `Approvers` row has
    BiometricID 9999 / Role Approver.

    Status update (2026-10-10): still waiting on the backend deploy for item 45. The live site still returned the old
    "Only Guardacasa, Jayriel Quinto can edit line items" error for ADMIN. No `clasp`/login here and the user has no
    computer, so the plan is the manual Apps Script editor paste + New version deploy (see CLAUDE.md item 44 status).
    Also open: user's retest of the Meal Allowance fix (item 44) for BIO 51077 on 2026-10-09 after Pages updates.

45. **Submission Exemption can also allow older receipts (+1 to +3 months).** The existing Verifier-only,
    1-hour exemption (`ExemptionService.gs`) gained an optional `extraMonths` (0-3) argument on
    `grantSubmissionExemption` and a new `ExtraMonths` column on `SubmissionExemptions` (re-run `setupSheets()`;
    blank on old rows = 0). `Validation.gs`'s date check uses `1 + getActiveExtraMonthsForEmployee_()` months
    back for that employee only while the exemption is active (same expiry/revoke/replace rules as before; a
    grant always also lifts the Thu/Fri block). Frontend: "Older receipts" dropdown on admin.html's exemption
    tab, `ExtraMonths` shown in the active list; `employee.js`'s `applyDateRangeExemption_` widens the date
    inputs' `min` and shows a note (fails closed to 1 month). `checkMySubmissionExemption` now returns
    `extraMonths`. **Backend change: needs `clasp push -f` + `clasp deploy -i` + `setupSheets()`.** Verified
    with syntax checks and a Node harness for the active/expired/revoked/legacy/cap logic; not run in a browser.
