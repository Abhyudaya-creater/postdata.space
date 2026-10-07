# Postdata Report Builder — Open Source BI Research

This document analyzes open-source BI and query-builder architectures to guide the design of Postdata's native Report Builder.

---

## 1. Project A: DashForge (`plexusone/dashforge`)
- **Purpose**: AI-powered dashboard and visual query creation platform.
- **Useful Ideas**:
  - Declarative JSON widget model mapping chart types directly to structured query parameters.
  - Convergence of AI-generated insights and manual dashboard widgets using the exact same schema.
  - Lightweight widget metadata separating query intent from presentation layout.
- **Potential Dependency**: None (PlexusOne ecosystem is Go/full-stack oriented).
- **License**: Permissive / MIT-style.
- **What We Adopt**:
  - Unifying AI-generated reports and manual visual reports onto a single declarative specification (`ReportSpec`).
  - Separation of visual configuration (chart type, axes, legend) from raw data retrieval.
- **What We Do Not Adopt**:
  - Full multi-widget canvas runtime or GrokifyQL query language. Postdata is an add-on running inside Google Sheets and outputs directly to spreadsheet tabs and native spreadsheet charts.

---

## 2. Project B: Superset Dashboard Builder (`EnxDev/superset-dashboard-builder-demo`)
- **Purpose**: Interactive dashboard canvas demo showing grid layout, drag-and-drop widget arrangement, and filter scoping.
- **Useful Ideas**:
  - Two-pane layout: Data/Field configuration drawer on one side, live interactive canvas preview on the other.
  - Clear visual slot configuration: Dragging or selecting fields into defined roles (Dimensions slot, Metrics slot, Breakdown slot).
- **Potential Dependency**: `react-grid-layout` or `dnd-kit` (evaluated for canvas).
- **License**: MIT.
- **What We Adopt**:
  - Slot-based visual configuration (Dimension slot, Measure/Aggregation slot, Breakdown/Time grain slot).
  - Immediate sample preview panel that updates based on configuration.
- **What We Do Not Adopt**:
  - Complex grid canvas or multi-widget drag/resize layout. A Google Sheets sidebar is ~300px to 450px wide; an intricate multi-column dashboard grid inside an add-on sidebar creates poor UX and high bundle overhead.

---

## 3. Project C: React Query Builder (`reactquerybuilder/reactquerybuilder`)
- **Purpose**: Governed, structured query and filter builder UI component.
- **Useful Ideas**:
  - Type-aware operator selection: Only offering relevant operators based on field data type (e.g. `between` for dates and numbers; `contains`/`starts_with` for text; `equals` for picklists).
  - Explicit rule model: `{ fieldId, operator, values }` without client-side SQL generation.
  - Strict validation of parameter counts (e.g. `between` requires 2 parameters, `is_null` requires 0).
- **Potential Dependency**: `react-querybuilder` (MIT).
- **License**: MIT.
- **What We Adopt**:
  - Operator filtering based on semantic field type (`text`, `number`, `date`, `picklist`, `boolean`).
  - Strict structured filter payload matching Postdata's existing backend `ReportFilter`.
- **What We Do Not Adopt**:
  - External npm package dependency inside Google Apps Script iframe. To maintain zero bundle overhead, rapid loading, and no third-party CDN vulnerability, we implement a clean native lightweight filter builder conforming to the same model.

---

## 4. Project D: Lightdash (`lightdash/lightdash`)
- **Purpose**: Modern open-source BI platform built on governed semantic models (dbt/YAML).
- **Useful Ideas**:
  - Clear semantic separation between **Dimensions** (attributes to slice by) and **Metrics** (aggregations like sum, count, average).
  - Governed joins: Users never write SQL joins; the semantic layer infers and validates relationship paths.
  - "Explore" experience: Browsing entities, picking dimensions and metrics, selecting a chart type, and running a governed query.
- **Potential Dependency**: None (heavy TypeScript/Node backend).
- **License**: MIT.
- **What We Adopt**:
  - Grouping fields into **Dimensions** vs **Measures** with friendly labels, source entity, and types.
  - Governed relationship resolution: Users pick related dimensions through verified relationship paths without raw SQL join knowledge.
  - Type-safe aggregation validation (preventing `sum` on text or `average` on picklists).
- **What We Do Not Adopt**:
  - Heavy dbt compilation layer. Postdata discovers PostgreSQL schemas dynamically and builds the `SemanticCatalog` directly from live metadata.

---

## 5. Project E: Apache Superset (`apache/superset`)
- **Purpose**: Enterprise open-source data exploration and visualization platform.
- **Useful Ideas**:
  - Chart control panel dynamically altering available inputs based on selected visualization type:
    - Bar / Column: X-Axis (Dimension), Y-Axis (Metric), Sub-breakdown (Legend).
    - Line: Temporal X-Axis (Date), Time Grain, Metric.
    - Pie / Donut: Slice Dimension, Metric.
    - Table: Dimensions and Metrics list.
    - KPI: Single Metric, Comparison Metric.
- **Potential Dependency**: None.
- **License**: Apache 2.0.
- **What We Adopt**:
  - Dynamic visual control forms that adapt strictly to the chosen chart type.
  - Client-side validation preventing queries when required slots (like metric for KPI, or time grain for line) are missing.
- **What We Do Not Adopt**:
  - Python/Flask backend, Druid/Presto connectors, celery workers, or complex slice/form-data schemas.

---

## 6. Project F: MetricFlow (`dbt-labs/metricflow`)
- **Purpose**: Semantic layer metric definition engine compiling queries into optimized SQL.
- **Useful Ideas**:
  - Time grains (`day`, `week`, `month`, `quarter`, `year`) as first-class citizens of the metric specification.
  - Safe metric aggregation rules: Pre-aggregated metrics vs on-the-fly aggregations.
- **Potential Dependency**: None.
- **License**: Business Source License / Apache.
- **What We Adopt**:
  - Time grain selection for date dimensions matching PostgreSQL `DATE_TRUNC`.
  - Canonical aggregation types: `count`, `count_distinct`, `sum`, `avg`, `min`, `max`.
- **What We Do Not Adopt**:
  - Complex multi-hop metric derivation DAGs.

---

## 7. Comparative Synthesis Matrix

| Aspect | Open Source Benchmark | Postdata Adoption Decision | Rationale |
| :--- | :--- | :--- | :--- |
| **Specification** | Superset Form-Data / Lightdash Metric Explorer | Native `ReportSpec` (already in `packages/shared/src/ai.ts`) | Keeps AI Analyst and Manual Builder on 100% identical backend pipeline. |
| **Field Browser** | Lightdash Explore Drawer | Semantic Field Tree (Dimensions, Measures, Time, Filters) | Clean categorization based on `SemanticType` from `SemanticCatalog`. |
| **Visual Form** | Superset Visual Controls | Context-sensitive visual slot mapper (X, Y, Legend, Grain) | Ensures only valid combinations can be previewed or saved. |
| **Filter Builder** | React Query Builder rules | Governed Type-Aware Filter Rows (`field`, `operator`, `values`) | Safe parameterized SQL generation without client-side SQL concatenation. |
| **Persistence** | Superset Slices / Dashboards in PostgreSQL | Minimal `ReportStore` (Firestore `reports` collection) | Isolate saved reports per user subject without leaking credentials. |
| **Execution** | Heavy BI Worker Pool | Existing `runReportQueryInternal` + Read-Only PostgreSQL Client | Fast, secure, read-only transaction execution inside Cloud Run. |
