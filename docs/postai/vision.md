# PostAI Vision: Autonomous Conversational Analytics for PostgreSQL

## 1. Executive Summary
PostAI is an autonomous conversational analytics workspace integrated into Postdata. It sits **above** the governed reporting pipeline to empower non-technical users and analysts to discover data, formulate multi-step analytical plans, generate insights, and build production dashboards in Google Sheets—all while preserving Postdata's zero-secret security and read-only database governance.

## 2. Core Philosophy & Principles

### The Report Builder Remains Authoritative
AI accelerates and orchestrates analytical workflows; AI **never replaces** the Report Builder or generates arbitrary, ungoverned SQL.
- The UI Report Builder remains the primary canonical editing environment.
- PostAI emits structured artifacts (`ReportSpec`, `SemanticModel`, `DashboardSpec`) that open directly into the Report Builder and Google Sheets.

### Governed Execution Over Freeform SQL
- Traditional "Text-to-SQL" agents suffer from hallucinations, arbitrary destructive mutations, SQL injection risks, and uncontrolled database load.
- PostAI adheres strictly to the **Postdata Semantic Pipeline**:
  ```
  PostAI Plan Step
        │
        ▼
  PostAI Governed Tool
        │
        ▼
  SemanticCatalog / ReportSpec
        │
        ▼
  ReportSpecCompiler ──► QueryPlanner ──► SqlRenderer ──► SQLGuard
        │
        ▼
  PostgreSQL BEGIN READ ONLY (Parameterized, Timeout-bounded)
  ```

### Human-in-the-Loop Governance
- Critical operations (such as large query executions or automated sheet creation) enforce explicit approval gates (`AWAITING_APPROVAL`).
- Users can inspect execution logs, review plan steps before execution, and edit generated specs at any time.

## 3. The 7 Pillars of PostAI
1. **Conversational Analytics**: Natural language dialogue grounded in live schema and semantic catalog metadata.
2. **Automated Data Discovery**: Automatic cataloging of entities, metrics, picklist pairs, and relationships.
3. **Semantic Modeling**: Automated derivation of business entities and multi-hop relationship graphs.
4. **Data Preparation & Validation**: Pre-execution validation of filters, time grains, and aggregations.
5. **Multi-Widget Dashboard Generation**: Composing coherent sets of reports and KPI cards into cohesive dashboards.
6. **Native Google Sheets Visualization**: Direct compilation into Google Sheets tables and native charts.
7. **Proactive Insights**: Automated anomaly detection, trend explanations, and actionable metric summaries.
