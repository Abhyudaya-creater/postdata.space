# ADR 0004 — Generic Schema Discovery and Catalog Architecture

## Context

Phase 1A established a vertical slice for executing specific PostgreSQL queries and importing tabular data into Google Sheets. However, Postdata must not be hard-coded around a static report definition (such as the initial Amura 17-column report). It must support any compatible Kylas CRM database (and standard PostgreSQL instances) by dynamically introspecting schemas, tables, columns, data types, nullability, primary keys, foreign keys, and relationships.

## Decision

1. **Introspection Source**:
   The discovery engine queries PostgreSQL system catalogs (`pg_namespace`, `pg_class`, `pg_attribute`, `pg_constraint`, `pg_type`, `pg_description`) using parameterized queries within a `BEGIN READ ONLY` transaction and strict `statement_timeout`. We chose `pg_catalog` over `information_schema` because:
   - `pg_catalog` delivers full visibility into views, materialized views, foreign tables, and partitioned tables.
   - `pg_constraint` reliably exposes multi-column foreign keys and primary keys as structured arrays (`conkey`, `confkey`), eliminating ambiguous joins present in `information_schema.key_column_usage`.
   - `pg_catalog` queries are significantly faster and execute with zero customer business data inspection.

2. **Physical Metadata vs. Semantic Enrichment Separation**:
   The discovery layer returns only physical database facts (`SchemaCatalog`).
   - Generic heuristics (e.g. humanized identifier labels) are strictly marked with `displayConfidence: "inferred"`.
   - Business meaning, Kylas CRM entity semantics, picklist metadata, and report definitions belong strictly in subsequent semantic layers (Phase 1C+).
   - No assumptions are made about specific table names (`leads`, `pipeline`, etc.) or fixed column sets. Custom tenant columns automatically surface because physical catalogs are introspected directly.

3. **Cardinality Inference**:
   Relationship cardinality between source and target tables is computed by comparing foreign key columns against unique constraints and primary keys on the source table:
   - If the source foreign key column set matches the source table's primary key or a unique constraint $\rightarrow$ `one-to-one`.
   - Otherwise $\rightarrow$ `many-to-one`.
   - If columns cannot be determined $\rightarrow$ `unknown`.
   - Relationships with complete source/target columns are flagged as `autoJoinEligible: true`.

4. **Preservation of Source NULL Semantics**:
   - `nullable: boolean` faithfully mirrors PostgreSQL `NOT attnotnull`.
   - Unset defaults or comments remain `null` rather than empty strings or fabricated placeholders.

5. **Security and Secret Boundaries**:
   - Introspection is strictly read-only.
   - Database credentials, passwords, and secret references never appear in the discovery API output or logs.
   - Sensitive field candidates (`password`, `token`, `secret`, `ssn`) are flagged with `sensitivity: "credential"`, and PII candidate fields are flagged with `sensitivity: "pii_candidate"`.
   - Discovery endpoints require Google OIDC authentication and enforce connection ownership isolation.

6. **Extensibility**:
   The response format (`SchemaCatalog`) is versioned (`1.0.0`) and designed to accommodate future connectors (MySQL, BigQuery) without changing the core catalog contract.
