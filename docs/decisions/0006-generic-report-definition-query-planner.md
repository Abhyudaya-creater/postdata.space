# ADR 0006 — Generic Report Definition & Relationship-Aware Query Planner

## Context

Following Phase 1B (Physical Schema Discovery) and Phase 1C (Kylas CRM Semantic Catalog), Postdata requires a generic reporting engine capable of interpreting user report definitions, resolving semantic field references, planning relationship joins across database tables, rendering safe parameterized SQL, and executing read-only previews.

Key requirements:
- The system must be fully generic and driven by `SemanticCatalog`, working for any compatible Kylas CRM database without hardcoded column mappings.
- The Amura 17-column report is strictly an acceptance template (`template_amura_17_leads`), not product schema.
- One-to-many relationships must be rejected safely in Phase 1D rather than multiplying rows or injecting synthetic `DISTINCT`.
- All filter values must be strictly parameterized (`$1`, `$2`, etc.) to prevent SQL injection.
- Database `NULL` values must be strictly preserved.

## Decision

1. **Declarative Architecture Pipeline**:
   The reporting lifecycle is divided into isolated phases:
   ```
   SemanticCatalog (Phase 1C)
           ↓
   ReportDefinition (Declarative JSON contract)
           ↓
   ReportValidator (Server-side semantic resolution & safety gates)
           ↓
   QueryPlanner (Join graph resolution, alias assignment & de-duplication)
           ↓
   QueryPlan (Structured intermediate representation)
           ↓
   SqlRenderer (Deterministic, parameterized SQL with double-quoted identifiers)
           ↓
   validateReadOnlySql (Phase 1A SQL Safety Policy enforcement)
           ↓
   PostgreSQL Execution (BEGIN READ ONLY transaction with statement_timeout)
           ↓
   ReportPreviewResponse
   ```

2. **Server-Side Field & Entity Resolution**:
   Client requests never specify physical schemas, table names, column names, or JOIN clauses. Every field in `selectedFields`, `filters`, and `sorting` must reference a valid server-side semantic `fieldId` in the `SemanticCatalog`.

3. **One-to-Many Safety Enforcement**:
   If a user requests a field or filter traversing a relationship path with `"one-to-many"` or `"many-to-many"` cardinality (e.g. `lead->call_logs`, `lead->tasks`), the `ReportValidator` immediately rejects the report with `ONE_TO_MANY_RELATIONSHIP`. Silently adding `DISTINCT` or allowing uncontrolled Cartesian fan-out is explicitly prohibited.

4. **Join De-Duplication & Multi-Hop Traversal**:
   - Multiple fields referencing the same relationship path (e.g. `user.first_name` and `user.last_name` via `lead->user`) resolve to a single `LEFT JOIN` on the plan.
   - Multi-hop relationship paths (e.g. `lead->deal_via_conversion`) unfold deterministically into sequenced join steps (`leads` $\rightarrow$ `leads_deals_conversions` $\rightarrow$ `deals`) with deterministic aliases (`t0_lead`, `j0_leads_deals_conversions`, `t1_deal`).

5. **SQL Safety & Parameterization**:
   - Filter values are extracted into a parameter array and referenced as `$1, $2, ...`. Values are never concatenated into the SQL string.
   - Identifiers are double-quoted.
   - Rendered SQL passes through `validateReadOnlySql` before execution.
   - Execution occurs inside a `BEGIN READ ONLY` transaction with a strict local `statement_timeout`.

6. **Preservation of Source NULL Semantics**:
   Database `NULL` values are returned verbatim as `null` in row arrays. Sentinel values ("Unknown", "N/A", "0", "Organic") are never injected by the reporting engine.

7. **Preview API**:
   - `POST /api/v1/reports/preview` accepts `{ connectionId, reportDefinition }`.
   - Requires Google OIDC identity token authentication.
   - Enforces connection ownership isolation and classification of database errors without secret leakage.
