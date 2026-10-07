# Phase F.5 Report Builder Product Audit

## 1. Current UI
- **Location**: `apps/sheets-addon/Sidebar.html`
- **Layout**: Single vertical scroll panel inside Google Sheets sidebar containing tabs (`✨ AI Analyst`, `Reports`, `Connection`).
- **Reports Navigation**: Divided into "Preset Reports" and "Custom Report Builder".
- **Visual Builder**:
  - Entity dropdown, 3 categorized field buckets (Dimensions, Measures, Time).
  - Visual slots for charts (X-Axis, Y-Axis, Slices, etc.).
  - Local validation badge.
  - Live Preview container (chart mock/SVG/DOM preview + tabular sample).
- **Usability Gaps**:
  - High density, developer-oriented terminology.
  - No single-click "Create in Sheet" / "Insert Report" workflow from the Builder preview.
  - Multi-entity field discovery is limited to a single entity tree without clean grouped entity navigation.
  - Date filtering lacks relative convenience presets (e.g. "Last 30 Days", "This Month").
  - Filter builder UI lacks typed operators (string vs numeric vs date).
  - Sorting lacks a dedicated UI for Top-N ranking.
  - AI Analyst recommendations are isolated and do not seamlessly load into the Report Builder for user modification.

## 2. Current ReportSpec Capabilities
- **Location**: `packages/shared/src/ai.ts` & `packages/shared/src/reporting.ts`
- **Specification**:
  - `primaryEntityId`: root entity.
  - `dimensions`: `[{ fieldId, alias, relationshipPathId }]`.
  - `measures`: `[{ fieldId, aggregation, alias, relationshipPathId }]`.
  - `timeDimension`: `{ fieldId, grain, alias, relationshipPathId }`.
  - `filters`: `[{ fieldId, relationshipPathId, operator, values }]`.
  - `sorting`: `[{ fieldId, alias, direction }]`.
  - `limit`: clamped number (1 to 10,000).
  - `chartType`: `table` | `bar` | `column` | `line` | `pie` | `donut`.
- **Strengths**: Fully declarative, highly governed, zero raw SQL.

## 3. Current SemanticCatalog Relationship Capabilities
- **Location**: `services/api/src/semantic/` & `packages/shared/src/semantic.ts`
- **Capabilities**:
  - Entities define `relationships: SemanticRelationshipPath[]`.
  - Each path contains: `id` (e.g. `lead->company`, `lead->owner`, `lead->deal_via_conversion`), `fromEntityId`, `toEntityId`, `displayName`, `cardinality`, `steps`.
  - `QueryPlanner` automatically plans multi-hop joins with deterministic aliasing (`t0_lead`, `t1_company`, `j0_lead_deal_conversion`, etc.).
  - `ReportSpecCompiler` validates that any field with `relationshipPathId` belongs to the target entity of a valid relationship from the root entity.

## 4. Current Filter Capabilities
- **Operators**: `equals`, `not_equals`, `greater_than`, `greater_than_or_equal`, `less_than`, `less_than_or_equal`, `between`, `in`, `not_in`, `contains`, `starts_with`, `is_null`, `is_not_null`.
- **Gaps**: UI currently shows a generic text input for filter values without typed operator filtering or relative date range syntax.

## 5. Current Date Capabilities
- `timeDimension` supports grains: `day`, `week`, `month`, `quarter`, `year`.
- Date filtering can compile into standard SQL date comparisons (parameterized) or relative date boundaries.
- Gaps: No UI date picker or relative presets (Today, Yesterday, Last 7/30 days, This/Last Month, etc.).

## 6. Current Sorting Capabilities
- `ReportSort` / `ReportSpecSort` supports sorting by dimension or measure in `asc` or `desc` order.
- `limit` supports Top-N limiting.
- Gaps: UI lacks a clean Sort + Top-N configuration card.

## 7. Current Sheet Write Capabilities
- **Location**: `apps/sheets-addon/Code.gs`
- `writeReportToSheetFromSidebar(sheetName, report)` writes 2D tabular data to a sheet, creates headers, freezes row 1.
- `createAiReportSheetFromSidebar(connectionId, reportSpec, customTitle)` executes a `ReportSpec`, writes data, and calls `createOrUpdateReportChart_`.
- Gaps: The custom Report Builder only had "Run Preview" and lacked the "Create in Sheet" action button.

## 8. Current Chart Creation Capabilities
- **Location**: `apps/sheets-addon/Code.gs` (`createOrUpdateReportChart_`)
- Supports Google Sheets native charts: `BAR`, `COLUMN`, `LINE`, `PIE`, `DOUGHNUT`.
- Positions chart to the right of the data table (`setPosition(2, colCount + 2, 0, 0)`), sets title and legend, prevents duplicate charts.

## 9. Current AI → ReportSpec → Builder Flow
- AI Analyst generates canonical `ReportSpec`.
- `Sidebar.html` had a "Preview" button in AI Analyst that showed AI preview, but did not have an "Edit in Report Builder" button to transfer the AI `ReportSpec` into `state.builder` for manual visual customization.

## 10. Summary of Product Gaps to Address in Phase F.5
1. Add "Create in Sheet" action button and workflow for Report Builder (tables + native Google Sheets charts).
2. Clean, compact, responsive Sidebar UX optimized for Google Sheets narrow sidebar.
3. Governed Multi-Entity / Relationship field navigation in the Semantic Data Panel.
4. Relative Date Range Presets & Custom Date Range filtering.
5. Typed General Filter Builder with field-type-specific operators.
6. Dedicated Sorting & Top-N Limit controls.
7. Clear 6-Step mental model: Data → Fields → Filters → Visual → Preview → Create in Sheet.
8. Seamless "Open in Builder" from AI Analyst recommendations and query results.
9. Informative error, empty, and loading states.
