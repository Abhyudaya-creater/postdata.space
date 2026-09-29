# Postdata v1 Roadmap

## Phase 0 — Foundation
- [x] GitHub repository
- [x] AGENTS.md
- [x] project skills
- [x] architecture context
- [x] CI foundation
- [x] Google Cloud provisioning scripts
- [x] dedicated runtime/scheduler service-account scripts
- [x] Secret Manager integration
- [x] Firestore connection metadata store
- [x] Google OIDC user authentication design and implementation
- [ ] Execute cloud provisioning in the target Google Cloud project

## Phase 1 — First vertical slice & discovery
### Phase 1A — Initial vertical slice
- [x] Apps Script add-on shell
- [x] Cloud Run API skeleton
- [x] authenticated identity
- [x] PostgreSQL connection test
- [x] safe SQL report execution
- [x] Sheets import
- [x] connection creation API

### Phase 1B — Generic PostgreSQL Schema Discovery & Catalog
- [x] Generic PostgreSQL system catalog introspection (`pg_catalog`)
- [x] Dynamic discovery of tables, views, materialized views, foreign tables
- [x] Column metadata, data type extraction, ordinal position, defaults, comments
- [x] Accurate NULL semantics preservation
- [x] Single and composite primary key detection
- [x] Single and multi-column foreign key detection
- [x] Relationship mapping and safe cardinality determination (`one-to-one`, `many-to-one`)
- [x] Auto-join eligibility calculation
- [x] Heuristic field sensitivity (`credential`, `identifier`, `pii_candidate`, `none`)
- [x] Versioned `SchemaCatalog` contract (`v1.0.0`)
- [x] Authenticated discovery endpoint (`GET /api/v1/discovery/catalog` & `POST /api/v1/discovery/catalog`)
- [x] ADR 0004: Generic Schema Discovery and Catalog Architecture
- [x] Automated unit and integration test suite

### Phase 1C — Kylas CRM Semantic Catalog
- [x] Kylas CRM business entity mapping (Leads, Deals, Contacts, Companies, Users, Pipelines, Stages, Products, Quotations, Activities, Conversions)
- [x] Distinct mapping confidence tiers (`verified`, `inferred`, `ambiguous`, `unmapped`)
- [x] Dynamic tenant picklist pairing (`*_id` + `*_name`)
- [x] Dynamic custom tenant column discovery and surfacing
- [x] Relationship path definitions (direct foreign keys & multi-hop/junction paths)
- [x] Explicit ambiguity detection and documentation (e.g. denormalized redundant columns)
- [x] Strict preservation of database NULL semantics
- [x] Decoupling Amura 17-column report into an acceptance/starter template (`template_amura_17_leads`)
- [x] Authenticated semantic catalog endpoint (`GET /api/v1/semantic/catalog` & `POST /api/v1/semantic/catalog`)
- [x] ADR 0005: Kylas CRM Semantic Catalog Layer
- [x] Automated unit and integration test suite

### Phase 1D — Generic Report Definition & Query Planner
- [x] Declarative Report Definition contract (`ReportDefinition`, `ReportFilter`, `ReportSort`, `ReportSelectedField`)
- [x] Strict server-side field & relationship validation (`ReportValidator`)
- [x] One-to-many relationship safety policy (rejection with `ONE_TO_MANY_RELATIONSHIP`)
- [x] Relationship-aware query planner (`QueryPlanner`) with join de-duplication & multi-hop conversion traversal
- [x] Structured intermediate representation (`QueryPlan`)
- [x] Parameterized SQL renderer (`SqlRenderer`) with double-quoted identifiers
- [x] Full integration with read-only SQL safety policy (`validateReadOnlySql`)
- [x] Read-only PostgreSQL execution with statement timeout and NULL preservation
- [x] Authenticated preview endpoint (`POST /api/v1/reports/preview`)
- [x] Verification of Amura 17-column report as acceptance template (`template_amura_17_leads`) against live PostgreSQL database
- [x] ADR 0006: Generic Report Definition & Relationship-Aware Query Planner
- [x] Automated unit and integration test suite (73 passing tests)


## Phase 2 — Product workflow
- [x] connection persistence
- [ ] report persistence
- [ ] manual refresh UX
- [ ] execution history
- [ ] scheduled refresh
- [ ] connection management UI

## Phase 3 — Production
- [x] Cloud Run deployment script
- [x] Cloud Scheduler IAM setup script
- [ ] Cloud Run production deployment executed
- [ ] Cloud Scheduler jobs provisioned
- [ ] observability
- [ ] security hardening
- [ ] end-to-end production test suite

## Phase 4 — Marketplace
- [x] Marketplace configuration documentation
- [x] Apps Script manifest scope configuration
- [ ] standard Google Cloud project linked to Apps Script
- [ ] Marketplace SDK configuration in Google Cloud
- [ ] unpublished add-on testing
- [ ] listing assets/privacy/support pages
- [ ] OAuth verification if required
- [ ] Marketplace submission

## Post-v1
- MySQL
- BigQuery
- advanced report features
- billing
- enterprise controls
