# ADR 0005 — Kylas CRM Semantic Catalog Layer

## Context

Phase 1B introduced generic PostgreSQL schema introspection (`SchemaCatalog`), providing physical schema metadata (tables, columns, data types, primary keys, foreign keys, cardinality) without business interpretation.

Postdata requires a semantic layer to translate physical PostgreSQL structures into CRM business entities (Leads, Deals, Contacts, Companies, Pipelines, Stages, Owners, Products, Activities, Conversions) and user-facing selectable fields.

Crucially:
- The product schema must **not** be hard-coded around the initial Amura 17-column report.
- The semantic layer must interpret any compatible Kylas CRM PostgreSQL database dynamically.
- Custom/tenant-specific columns must be surfaced automatically without code modifications.
- Source database `NULL` values must be strictly preserved (never fabricated into "Unknown", "N/A", "0", or "Organic").
- Ambiguities in denormalized or duplicate physical columns must be surfaced explicitly rather than silently guessed.

## Decision

1. **Strict Layer Boundary**:
   The architecture strictly separates physical discovery from semantic interpretation:
   ```
   Physical PostgreSQL Database (pg_catalog)
                   ↓
   SchemaCatalog (Phase 1B — Generic PostgreSQL)
                   ↓
   KylasSemanticCatalogBuilder (Phase 1C — Semantic Adapter)
                   ↓
   SemanticCatalog (Entities, Fields, Relationships, Confidence, Templates)
                   ↓
   Future Generic Report Definition & Query Planner (Phase 1D)
   ```
   `introspector.ts` remains 100% database-generic. All Kylas-specific business knowledge is isolated inside `services/api/src/semantic/` and exposed via `GET /api/v1/semantic/catalog`.

2. **Mapping Confidence Tiers**:
   Every entity, field, and relationship path carries an explicit confidence level:
   - `verified`: Physical schema matches known Kylas core entities and columns supported by physical catalog evidence (e.g. `leads.first_name`, `pipeline.name`, `users.email`).
   - `inferred`: Dynamic/custom tenant columns (e.g., `batch_number`, `custom_score`) or standard columns whose semantics are heuristically deduced from naming and physical data type.
   - `ambiguous`: Redundant or denormalized physical columns that duplicate primary paths (e.g., `created_at_timestamp` vs `created_at`, `lead_owner_name` vs `users.name` via `owner_id`), preserving transparency without guessing.
   - `unmapped`: Non-semantic or internal tables/views not recognized as Kylas business entities.

3. **Dynamic Picklist Pairing**:
   Kylas CRM PostgreSQL schemas store single-select picklists as denormalized pairs directly on the entity table: `column_id` (bigint) + `column_name` (varchar).
   The builder dynamically identifies and groups these into `PicklistPair` metadata (`{ idColumn, nameColumn }`), assigning `semanticType: "picklist"` to the human-readable `_name` column and linking it to the underlying surrogate ID.

4. **Multi-Pipeline & Pipeline Stage Separation**:
   In Kylas CRM, `pipeline.entity_type` partitions pipelines across entities (`LEAD`, `DEAL`).
   Stage foreign keys (`pipeline_stage_id`) link to `pipeline_stage.id`, and `pipeline_stage.pipeline_id` links back to `pipeline.id`. The semantic catalog models these multi-hop relationship paths (`lead -> pipeline_stage -> pipeline`) with verified step-by-step join predicates.

5. **Dynamic / Custom Tenant Column Surfacing**:
   Columns discovered in physical tables that do not belong to the standard Kylas core column definitions are automatically surfaced with `isCustom: true`, `confidence: "inferred"`, and appropriate semantic types inferred from PostgreSQL physical types. No code changes are required when a customer adds custom fields in Kylas CRM.

6. **Preservation of NULL Semantics**:
   The semantic layer preserves physical `nullable` facts and mandates that source `NULL` values are passed through intact. Fake defaults, sentinel values, or synthetic string replacements are strictly forbidden.

7. **Decoupling Acceptance Templates from Product Schema**:
   The Amura 17-column report is modeled strictly as a `ReportTemplate` (`template_amura_17_leads`) referencing semantic fields and relationship paths. It serves as an acceptance and verification test case, while the semantic catalog exposes the full entity-relationship graph.

8. **Security & Ownership**:
   Semantic catalog endpoints require Google OIDC authentication and enforce connection ownership isolation. Database connection credentials never enter the semantic layer or its output contracts.
