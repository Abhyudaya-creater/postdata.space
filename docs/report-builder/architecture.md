# Postdata Report Builder — Architecture Decision Record (ADR)

## Status
Accepted

## Context
Postdata provides PostgreSQL-to-Google Sheets reporting with an AI Analyst and a basic Custom Report builder. While the backend query engine, compiler, and planner are robust, the user interface for report authoring in the Sheets add-on sidebar is currently divided into "Presets" and a flat field picker. 

Users need a BI-grade visual report builder (inspired by tools like Looker Studio, Power BI, and Lightdash) to configure dimensions, measures, aggregations, time grains, filters, and charts with live preview and sheet creation—without breaking existing architecture, without introducing second SQL generators, and without allowing LLMs to touch raw SQL.

## Architecture Decisions

### 1. Single Unified Canonical Contract: `ReportSpec`
- **Decision**: Postdata will NOT create a new or competing report specification. The existing `ReportSpec` (`packages/shared/src/ai.ts`) is the single canonical data structure for all analytical reports.
- **Data Flow**:
```
┌─────────────────┐       ┌─────────────────┐
│   AI Analyst    │       │ Report Builder  │
│  (NL to Spec)   │       │   (Visual UI)   │
└────────┬────────┘       └────────┬────────┘
         │                         │
         │   Validated ReportSpec  │
         └───────────┬─────────────┘
                     ▼
            [ ReportSpec JSON ]
                     │
                     ▼
        [ ReportSpecCompiler.compile ]
                     │
                     ▼
             [ ResolvedReport ]
                     │
                     ▼
           [ QueryPlanner.plan ]
                     │
                     ▼
          [ SqlRenderer.render ]
                     │
                     ▼
       [ validateReadOnlySql (SQLGuard) ]
                     │
                     ▼
      [ PostgreSQL Client (READ ONLY) ]
                     │
                     ▼
             [ Report Result ]
                     │
        ┌────────────┴────────────┐
        ▼                         ▼
 [ Sidebar Preview ]     [ Google Sheets Output ]
                          (Data + Native Charts)
```
- **Rationale**: Both manual visual authoring and generative AI converge on the exact same schema. Editing an AI recommendation in the Report Builder or sending a manual report to the AI for refinement works seamlessly without translation friction.

### 2. UI Component Architecture for Google Sheets Sidebar
- **Decision**: Implement a native, modular JavaScript/HTML/CSS architecture inside `apps/sheets-addon/Sidebar.html` adhering to the existing zero-build Apps Script distribution model.
- **Dependencies Considered**:
  - `react-grid-layout` / `dnd-kit`: Evaluated and rejected. A Google Sheets sidebar is 300px wide. Complex multi-widget grid manipulation is unwieldy in this viewport and introduces hundreds of kilobytes of unnecessary bundle weight.
  - `react-querybuilder`: Evaluated for filtering. Rejected as an external dependency; instead, we adopt its type-aware rule model directly into our lightweight vanilla JS DOM builder.
  - `ECharts` / `Recharts`: Evaluated for sidebar preview charting. Google Sheets itself provides native chart rendering via `SpreadsheetApp.newChart()`. In the sidebar, lightweight HTML5 SVG / CSS preview cards or minimal SVG spark/bar charts provide fast, crisp visual feedback without multi-megabyte bundle penalties.
- **License Implications**: All adopted design concepts come from MIT or Apache 2.0 open-source projects. No external code is copied; patterns are implemented cleanly and natively in Postdata.

### 3. Separation of Dimensions and Measures in the Data Panel
- **Decision**: The Report Builder Data Panel parses the `SemanticCatalog` to separate fields into:
  - **Dimensions**: Attributes (`text`, `picklist`, `identifier`, `boolean`) and related entity attributes reachable through safe relationship paths.
  - **Measures**: Numerical and currency fields capable of aggregation (`sum`, `avg`, `min`, `max`, `count`, `count_distinct`), plus record count.
  - **Time Dimensions**: `date` and `datetime` fields with granularities (`day`, `week`, `month`, `quarter`, `year`).
  - **Filters**: Semantic fields with type-safe operators.

### 4. Dynamic Visual Configuration
- **Decision**: The visual configuration controls adapt dynamically to the selected chart type:
  - **Column / Bar**: Dimension (X-axis), Measure (Y-axis), Optional Legend, Sort, Limit.
  - **Line**: Date Field (X-axis), Time Grain (`month`, `week`, etc.), Measure (Y-axis).
  - **Pie / Donut**: Category Dimension, Measure (Values).
  - **Table**: Multi-column selection (mix of Dimensions and Measures).
  - **KPI**: Primary Measure, Optional Filter.
- Invalid combinations (e.g. attempting to sum a string column or creating a line chart without a temporal dimension) are disabled in the UI and rejected by `ReportSpecCompiler` on the backend.

### 5. Report Persistence Layer (`ReportStore`)
- **Decision**: Add a minimal, secure report persistence contract:
  - Shared type: `StoredReport` in `packages/shared/src/reporting.ts`:
    ```typescript
    export type StoredReport = {
      id: string;
      ownerSubject: string;
      connectionId: string;
      name: string;
      spec: ReportSpec;
      createdAt: string;
      updatedAt: string;
    };
    ```
  - Backend: `ReportStore` interface with `InMemoryReportStore` (tests) and `FirestoreReportStore` (Cloud Run `reports` collection).
  - API Routes:
    - `GET /api/v1/reports?connectionId=...` (lists reports owned by caller for that connection)
    - `GET /api/v1/reports/:id` (retrieves a report owned by caller)
    - `POST /api/v1/reports` (creates a saved report)
    - `PUT /api/v1/reports/:id` (updates an existing saved report)
    - `DELETE /api/v1/reports/:id` (deletes an existing saved report)
  - Security: Isolated strictly by `ownerSubject` extracted from the verified Google OIDC identity token. Credentials and database secrets are never stored with reports.

### 6. Bidirectional "Ask AI" Integration
- **Decision**: Embed an "Ask AI" assistant bar inside the Report Builder:
  - Clicking "Ask AI" passes the current catalog context and prompt to `POST /api/v1/ai/query`.
  - The returned validated `ReportSpec` immediately populates the Report Builder state.
  - The user can inspect every dimension, measure, filter, and chart type chosen by AI, tweak them manually, preview the query, and create the sheet.

## Non-Negotiable Invariants Preserved
1. No raw SQL generated or executed by the browser or AI.
2. Read-only PostgreSQL transaction execution strictly preserved.
3. Google OIDC identity token authentication enforced on all protected routes.
4. Connection isolation by Google user subject.
5. Google Secret Manager handling of PostgreSQL credentials preserved.
