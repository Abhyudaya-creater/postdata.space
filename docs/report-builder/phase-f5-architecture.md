# Phase F.5 Report Builder Architecture & UX Specification

## 1. Architectural Principles
1. **Preserve Canonical Pipeline**:
   - Sidebar UI → `ReportBuilderState` → `buildReportSpecFromState()` → `ReportSpec` → Cloud Run `/api/v1/reports/execute` (or `/preview`) → `ReportSpecCompiler` → `QueryPlanner` → `SqlRenderer` → `SQLGuard` → PostgreSQL read-only transaction → normalized result → Apps Script → Google Sheet / Chart.
2. **Zero Arbitrary SQL in Browser**: All joins, filters, grouping, aggregations, and date boundaries are constructed server-side in the QueryPlanner and compiled from declarative metadata.
3. **Zero Direct DB Access from Apps Script**: All database operations go through the authenticated Cloud Run API.
4. **Governed Relationship Traversal**: The UI inspects `SemanticEntity.relationships` and allows field selection from related entities using `relationshipPathId`.

## 2. Multi-Entity / Relationship Architecture
- **Semantic Representation**:
  - When a user selects a root entity (e.g. `lead`), the Semantic Data Panel groups fields into:
    1. **Primary Entity Fields** (`lead.*`)
    2. **Related Entities** (`lead->company` → `company.*`, `lead->owner` → `user.*`, `lead->deal_via_conversion` → `deal.*`).
  - Fields selected from a related entity carry `relationshipPathId: "lead->company"`.
- **Compiler & Planner Traversal**:
  - `ReportSpecCompiler` looks up the `relationshipPathId` on `rootEntity.relationships` and verifies that the field exists on `toEntityId`.
  - `QueryPlanner` automatically builds `QueryPlanJoin` left joins, alias mappings (`t0_lead`, `t1_company`), and selects with proper aliases.

## 3. Date Range & Time Filter Architecture
- **Relative Date Presets**:
  - `today`, `yesterday`, `last_7_days`, `last_30_days`, `this_week`, `last_week`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `this_year`, `last_year`, `custom`.
- **Compilation**:
  - Relative date ranges are computed into standard ISO date boundaries or relative filter operators in `ReportSpec` (e.g. `between` `[fromIso, toIso]` or `greater_than_or_equal` `[fromIso]`), fully parameterized for PostgreSQL.

## 4. Typed Filter Builder
- Field categorization dynamically controls available operators:
  - **String / Picklist**: `equals`, `not_equals`, `contains`, `starts_with`, `in`, `not_in`, `is_null`, `is_not_null`.
  - **Number / Currency / Identifier**: `equals`, `not_equals`, `greater_than`, `greater_than_or_equal`, `less_than`, `less_than_or_equal`, `between`, `is_null`, `is_not_null`.
  - **Date / Time**: `relative_range`, `equals`, `before`, `after`, `between`, `is_null`, `is_not_null`.

## 5. Sorting & Top-N
- Sort target can be any selected dimension, time dimension, or measure.
- Direction: `asc` (Ascending) | `desc` (Descending).
- Top-N limit clamped between 1 and 5,000 rows.

## 6. Create-in-Sheet Workflow
- UI Action: `[Create in Sheet]`.
- Calls Apps Script `createReportSheetFromSidebar({ connectionId, reportSpec, sheetName })`.
- Execution:
  1. Calls Cloud Run `/api/v1/reports/execute` with `{ connectionId, reportSpec }`.
  2. Inserts or clears sheet with sanitized name (`Report - [Title]`).
  3. Writes header row and formatted data rows. Freezes row 1.
  4. If `chartType` is not `table`, calls `createOrUpdateReportChart_` to insert native Google Sheets Chart (`COLUMN`, `BAR`, `LINE`, `PIE`, `DOUGHNUT`) positioned to the right of the table data.
  5. Returns `{ sheetName, rowCount, chartCreated, chartType }` and displays positive confirmation with sheet name link.

## 7. AI Analyst ↔ Report Builder Integration
- In AI Analyst tab:
  - Each AI Recommendation card has `[▶ Preview]` and `[✏ Open in Builder]`.
  - AI Assistant prompt result has `[▶ Preview]`, `[📊 Create Sheet]`, and `[✏ Open in Builder]`.
- Clicking `[Open in Builder]`:
  - Switches navigation tab to `Reports` → `Custom Report Builder`.
  - Populates `state.builder` from the AI `ReportSpec`.
  - Refreshes UI slots, dimensions, measures, filters, and charts.
  - Allows immediate customization and execution.

## 8. UI/UX Layout Specification (Optimized for Narrow Sidebar)
- Clean card container design with 12px padding, modern subtle borders, Google Workspace styling.
- Compact 2-column input layouts for filters, sorts, and date pickers.
- Sticky Action Bar: `[▶ Run Preview]` (primary button) + `[📊 Create in Sheet]` (success button).
- Live Preview container with tabbed switch between Visual Chart and Data Table.
