# Postdata Report Builder — Current State Analysis

## 1. Overview
This document records the exact state of the Postdata reporting engine, data models, UI layer, chart generation, and execution lifecycle as inspected directly in the repository before the Report Builder upgrade.

## 2. Current Architecture & Pipeline
Postdata currently implements a unified reporting and AI execution pipeline:

```
[Google Sheets Sidebar]
         │ (ReportSpec or ReportDefinition via ScriptApp.getIdentityToken())
         ▼
[Cloud Run API: /api/v1/reports/preview | /api/v1/reports/execute]
         │
         ├── Google OIDC Auth & Token Verification (auth.ts)
         ├── User Connection Ownership Check (Firestore: connection-store.ts)
         ├── Database Password Retrieval (Secret Manager: secret-store.ts)
         ├── Introspection & Semantic Catalog Discovery (semantic-service.ts)
         │
         ├── ReportSpecCompiler.compile() OR ReportValidator.validate()
         │        └── Produces ResolvedReport (groupBy, selects, filters, sorts)
         │
         ├── QueryPlanner.plan()
         │        └── Generates abstract QueryPlan (joins, aliases, parameters)
         │
         ├── SqlRenderer.render()
         │        └── Renders parameterized SQL ($1, $2, ...)
         │
         ├── validateReadOnlySql() (SQLGuard)
         │        └── Enforces read-only SELECT invariants
         │
         └── executeReadOnlyReport() (PostgreSQL Client)
                  └── Runs in READ ONLY transaction with statement_timeout
                           │
                           ▼
                  [Normalized Result]
                           │
                           ▼
             [Google Sheets / Sidebar Render]
```

## 3. Current ReportSpec Schema (`packages/shared/src/ai.ts`)
The analytical report specification currently defined in the shared types:
```typescript
export type MeasureAggregation = "count" | "count_distinct" | "sum" | "avg" | "min" | "max";

export type TimeGrain = "day" | "week" | "month" | "quarter" | "year";

export type RecommendedChartType = "table" | "bar" | "column" | "line" | "pie" | "donut";

export type ReportSpecDimension = {
  fieldId: string;
  alias?: string;
  relationshipPathId?: string;
};

export type ReportSpecMeasure = {
  fieldId: string;
  aggregation: MeasureAggregation;
  alias: string;
  relationshipPathId?: string;
};

export type ReportSpecTimeDimension = {
  fieldId: string;
  grain: TimeGrain;
  alias?: string;
  relationshipPathId?: string;
};

export type ReportSpecSort = {
  fieldId?: string;
  alias?: string;
  direction: "asc" | "desc";
};

export type ReportSpec = {
  id: string;
  title: string;
  description: string;
  primaryEntityId: string;
  dimensions?: ReportSpecDimension[];
  measures: ReportSpecMeasure[];
  timeDimension?: ReportSpecTimeDimension;
  filters?: ReportFilter[];
  sorting?: ReportSpecSort[];
  limit?: number;
  chartType: RecommendedChartType;
  confidenceReason?: string;
};
```

## 4. Current SemanticCatalog Schema (`packages/shared/src/semantic.ts`)
- **SemanticCatalog**: version, database, sourceConnector (`postgresql`), adapter (`kylas-crm`), entities, and acceptance templates.
- **SemanticEntity**: id (e.g. `lead`, `deal`, `company`, `user`), displayName, category (`core`, `pipeline`, etc.), physicalSource (schema, table), primaryKeyFieldId, fields, and relationships.
- **SemanticField**: id, entityId, name, displayName, description, physicalSource (schema, table, column), dataType, semanticType (`identifier`, `text`, `number`, `currency`, `datetime`, `date`, `boolean`, `picklist`), nullable, sensitivity, picklistPair.
- **SemanticRelationshipPath**: id (e.g. `lead->user`), fromEntityId, toEntityId, displayName, joinType (`left`), cardinality (`many-to-one`, `one-to-one`), steps.

## 5. Supported Dimensions, Measures, & Aggregations
- **Dimensions**: Any categorical, text, picklist, boolean, or identifier column on the primary entity or reachable related entity.
- **Time Dimensions**: Date and datetime columns with supported grains (`day`, `week`, `month`, `quarter`, `year`) converted to SQL `DATE_TRUNC(grain, col)`.
- **Measures**:
  - `sum`, `avg`: strictly validated against numeric and currency fields.
  - `min`, `max`: validated against numeric, currency, date, and datetime fields.
  - `count`, `count_distinct`: valid on any field.
- **Grouping**: When measures are present, all dimensions and time dimensions are automatically added to SQL `GROUP BY`.

## 6. Supported Filter Operators (`packages/shared/src/reporting.ts`)
- `equals`, `not_equals`
- `greater_than`, `greater_than_or_equal`
- `less_than`, `less_than_or_equal`
- `between` (requires exactly 2 values)
- `in`, `not_in` (requires non-empty array of values)
- `contains` (rendered as `ILIKE '%' || $N || '%'`)
- `starts_with` (rendered as `ILIKE $N || '%'`)
- `is_null`, `is_not_null` (no parameters)

All filters are executed with parameterized placeholders ($1, $2, ...) and never string-interpolated.

## 7. Supported Visuals / Chart Types
- **In ReportSpec**: `table`, `bar`, `column`, `line`, `pie`, `donut`.
- **In Google Sheets (Code.gs)**:
  - `table`: writes data rows and frozen header row.
  - `bar`: `SpreadsheetApp.ChartType.BAR`
  - `column`: `SpreadsheetApp.ChartType.COLUMN`
  - `line`: `SpreadsheetApp.ChartType.LINE`
  - `pie`: `SpreadsheetApp.ChartType.PIE`
  - `donut`: `SpreadsheetApp.ChartType.DOUGHNUT`
  - Chart is automatically positioned at row 2, column `colCount + 2`.

## 8. Current UI Architecture (`apps/sheets-addon/Sidebar.html`)
- Standalone HTML/CSS/Vanilla JS served inside Google Sheets Add-on iframe via `HtmlService.createTemplateFromFile("Sidebar")`.
- State managed in a central `state` object:
  - `connectionId`, `connectionInfo`, `catalog`, `activeNavTab` (`ai` | `reports` | `connection`), `mode` (`preset` | `custom`).
- Top-level navigation tabs:
  - `✨ AI Analyst`: Database analysis recommendations + natural language report assistant.
  - `Reports`: Sub-tabs for `Preset Reports` and `Custom Report Builder`.
  - `Connection`: PostgreSQL database connection form and status banner.
- Existing Custom Report builder:
  - Step 1: Select root entity.
  - Step 2: Search and pick fields from a flat list (raw selected fields without distinction between dimensions and measures).
  - Step 3: Add basic filters.
  - Step 4: Add basic sorts.
  - Step 5: Preview sample / Write to sheet.
  - Deficiencies: No dimension vs measure distinction, no visual chart selection in the builder, no visual configuration (X-axis, Y-axis), no aggregation builder, no report saving/loading.

## 9. Current Report Persistence
- **Status: None.**
- Only database connection metadata is persisted in Firestore collection `connections`.
- User-created reports are completely transient and lost when the sidebar reloads.
