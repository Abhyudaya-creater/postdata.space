# PostAI Tool Contracts & Taxonomy

## 1. Tool Category Overview

PostAI tools are organized into 5 functional categories:
1. `discovery`: Physical schema introspection.
2. `semantic`: Business entity model and relationship inspection.
3. `reporting`: Declarative report specification building, validation, and preview.
4. `sheets`: Google Sheets spreadsheet and chart destination preparation.
5. `analytics`: Statistical analysis, anomaly detection, and insight generation.

---

## 2. Phase P1A Active Tools (Whitelisted for LLM Agent)

### 1. `discover_schema`
- **Category**: `discovery`
- **Status in P1A**: **ACTIVE**
- **Description**: Inspects physical tables and columns in the target database.
- **Parameters**: `{ forceRefresh?: boolean }`
- **Artifact Produced**: `SCHEMA`
- **Security**: Resolves connection via `connectionId` + `ownerSubject`. Never returns raw passwords.

### 2. `get_semantic_catalog`
- **Category**: `semantic`
- **Status in P1A**: **ACTIVE**
- **Description**: Retrieves business entities, picklist pairs, and multi-hop relationships.
- **Parameters**: `{ entityId?: string }`
- **Artifact Produced**: `SEMANTIC_MODEL`
- **Security**: Zero-secret metadata only.

### 3. `get_relationships`
- **Category**: `semantic`
- **Status in P1A**: **ACTIVE**
- **Description**: Inspects verified join paths between entities from the semantic graph.
- **Parameters**: `{ entityId: string }`
- **Output**: Verified relationship paths with cardinality (`one_to_one`, `many_to_one`, `one_to_many`).

---

## 3. Phase P2 Gated Tools (Authoring & Execution)

The following tools are implemented in the tool registry but are intentionally gated from the LLM prompt in P1A:

### 4. `build_report_spec` (P2)
- **Category**: `reporting`
- **Description**: Constructs a canonical `ReportSpec` from structured dimension and measure specifications.

### 5. `validate_report_spec` (P2)
- **Category**: `reporting`
- **Description**: Validates `ReportSpec` against the live `SemanticCatalog` using `ReportSpecCompiler`.

### 6. `preview_report` (P2)
- **Category**: `reporting`
- **Description**: Executes a read-only preview query within a PostgreSQL transaction.

### 7. `execute_report` (P2)
- **Category**: `reporting`
- **Description**: Full read-only execution for downstream destination writing.

### 8. `create_report_sheet` (P2)
- **Category**: `sheets`
- **Description**: Prepares structured instructions for Google Sheets tab and chart creation.
- **Approval Gate**: `requiresApproval: true`
