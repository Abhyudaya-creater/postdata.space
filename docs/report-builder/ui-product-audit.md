# Postdata Report Builder — UI Product & UX Audit

## 1. Executive Summary
This audit analyzes the real-world product usage findings of the Postdata Report Builder inside Google Sheets, investigates the exact root cause of the "Number of Leads by Month" preview execution failure, evaluates cross-entity relationship capabilities, and synthesizes Supermetrics query builder UX patterns tailored to Google Apps Script's fixed ~300px sidebar constraint.

---

## 2. Execution Bug: "Number of Leads by Month" Preview Failure

### 2.1 Observed Symptom
When testing in real Google Sheets:
- **Configuration**:
  - Report Title: "Number of Leads by Month"
  - Primary Entity: `lead`
  - Time Dimension: `lead.created_at` (Grain: `month`)
  - Measure: `lead.id` (Aggregation: `count`)
  - Sorting: `lead.created_at` (Ascending)
  - Limit: 100
  - Chart Type: `bar`
- **Result**:
  - Preview displays: `Preview Error: Error: Database query execution failed.`
  - Create in Sheet succeeded in certain circumstances or when sorting was omitted.

### 2.2 Root Cause Analysis
1. **Compilation & Query Planning Tracing**:
   - In `ReportSpecCompiler.compile()`, when sorting is configured on `lead.created_at` with `fieldId: "lead.created_at"`, `resolveEntityAndField` resolves `sort.field` as the physical column `"created_at"`.
   - In `QueryPlanner.plan()`, `if (sort.field)` was evaluated **before** checking if the sort target was already in `selects`.
   - As a result, `QueryPlan.orderBy` received `{ tableAlias: "t0", columnName: "created_at", direction: "ASC" }`.
   - `SqlRenderer.render()` rendered:
     ```sql
     SELECT
       DATE_TRUNC('month', "t0"."created_at") AS "lead.created_at",
       COUNT("t0"."id") AS "count_id"
     FROM "public"."leads" AS "t0"
     GROUP BY
       DATE_TRUNC('month', "t0"."created_at")
     ORDER BY
       "t0"."created_at" ASC
     LIMIT 101
     ```
2. **PostgreSQL Execution Failure**:
   - In PostgreSQL, `GROUP BY DATE_TRUNC('month', "t0"."created_at")` groups rows by the truncated timestamp expression.
   - An `ORDER BY "t0"."created_at" ASC` clause orders by the **raw, unaggregated timestamp**, which is neither in the `GROUP BY` clause nor an aggregate.
   - PostgreSQL immediately aborts the transaction with:
     ```text
     ERROR: column "t0.created_at" must appear in the GROUP BY clause or be used in an aggregate function
     ```
   - Similarly, if Top-N sorting is configured on a measure (e.g. `COUNT(lead.id)`), sorting by raw `"t0"."id"` fails with the exact same error because `"t0"."id"` is aggregated, not grouped.

### 2.3 Fix & Prevention Strategy
- In `QueryPlanner.plan()`, order resolution must check if the sort target matches a selected expression (by alias, fieldId, timeGrain, or aggregation).
- When a match is found in `selects`, `QueryPlan.orderBy` must use `columnAlias: matchingSelect.columnAlias`.
- In SQL, `ORDER BY "column_alias" ASC/DESC` is standard and references the evaluated `SELECT` output expression (e.g. `ORDER BY "lead.created_at" ASC` or `ORDER BY "count_id" DESC`), executing validly in PostgreSQL.

---

## 3. Supermetrics UX Research & 300px Sidebar Architecture

### 3.1 Supermetrics Interaction Patterns Studied
- **Clean Information Hierarchy**:
  - Top: Data Source / Entity
  - Core: Metrics (Measures) & Dimensions
  - Temporal: Date Range (Presets & Custom) + Time Grain
  - Refinement: Filters (Field, Operator, Value)
  - Options: Visuals, Sorting, Limits
  - Bottom: Sticky Action Bar (`[Refresh / Preview]`, `[Get Data / Create in Sheet]`)
- **Field Selection**:
  - Searchable picker grouping fields by entity and category (Dimensions vs Metrics).
  - Selected fields displayed as compact removable chips rather than large vertically stacked cards.
- **Progressive Disclosure**:
  - Advanced options (filters, sort, limit) collapse cleanly when not in use.

### 3.2 300px Google Apps Script Sidebar Optimization
- **Fixed Width Constraint**: Google Sheets sidebars cannot be widened via script.
- **Design Principles for 300px**:
  - **Zero Card Sprawl**: Eliminate nested multi-level cards with thick borders and large paddings.
  - **Compact Chips**: Represent selected dimensions, measures, and filters as tight inline chips (`[Lead Source ×]`).
  - **Searchable Field Modal / Popover**: An instant-search dropdown overlay for selecting fields with clear type badges (`Dim`, `Metric`, `Time`, `Currency`).
  - **Visual Segmented Control**: 1-row or 2-row icon grid for chart type selection.
  - **Sticky Action Footer**: Action buttons (`Preview` & `Create in Sheet`) remain fixed at the bottom of the sidebar.

---

## 4. Cross-Entity Reporting Architecture

### 4.1 Relationship Navigation
- The `SemanticCatalog` exposes verified relationship paths (e.g. `lead -> deal_via_conversion`, `lead -> user`, `lead -> company`).
- In the UI, the searchable field picker groups available fields under:
  - **Direct Root Fields** (e.g. `Lead` attributes)
  - **Related Entities** (e.g. `Company · Industry`, `Deal · Estimated Value`, `User · Full Name`)
- Selecting a related field automatically binds its `relationshipPathId` into the `ReportSpec` dimension/measure/filter.

### 4.2 Governed Backend Execution
- `ReportSpecCompiler` resolves `relationshipPathId` against catalog relationships.
- `QueryPlanner` generates deterministic `LEFT JOIN` clauses with alias deduplication (`t1`, `t2`).
- `SQLGuard` verifies read-only safety without allowing arbitrary user SQL.

---

## 5. Proposed Information Architecture for Report Builder

```
┌──────────────────────────────────────────────┐
│ [← Reports]  Report Builder                  │
│ [Report Title Input........................] │
├──────────────────────────────────────────────┤
│ 1. DATA SOURCE                               │
│    Root Entity: [Lead ▼]                     │
├──────────────────────────────────────────────┤
│ 2. FIELDS                                    │
│    Dimensions:  [Lead Source ×] [+ Add]      │
│    Measures:    [Count | count ▼ ×] [+ Add]  │
│    Time:        [Created At ▼] [Month ▼]     │
├──────────────────────────────────────────────┤
│ 3. DATE RANGE & FILTERS                      │
│    Date Range:  [Last 30 Days ▼]             │
│    Filters (0): [+ Add Filter]               │
├──────────────────────────────────────────────┤
│ 4. VISUALIZATION & SORT                      │
│    Chart: [▥ Table] [▮ Col] [▬ Bar] [╱ Line] │
│    Sort:  [Count ▼] [DESC ▼]  Limit: [100]   │
├──────────────────────────────────────────────┤
│ 5. PREVIEW                                   │
│    [Visual | Table]                          │
│    [ Mini Bar Chart / Summary Stats ]        │
├──────────────────────────────────────────────┤
│ [STICKY FOOTER]                              │
│ [ ↻ Preview ]        [ 📊 Create in Sheet ]  │
└──────────────────────────────────────────────┘
```

---

## 6. Product Readiness Checklist
1. **QueryPlanner Order By Fix**: Resolve sort expressions against select aliases to prevent PostgreSQL GROUP BY errors.
2. **Comprehensive Regression Tests**: Test date_trunc + sort combinations for table, bar, column, line charts across all grains.
3. **Cross-Entity Field Picker**: Searchable, grouped selector supporting multi-table traversal.
4. **Supermetrics-Grade 300px UI**: Compact chips, progressive disclosure, clean typography.
5. **Native Sheets Chart Output**: Verified creation of Column, Bar, Line, Pie, and Donut charts alongside structured data.
