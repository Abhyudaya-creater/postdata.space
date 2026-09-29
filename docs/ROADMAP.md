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

## Phase 1 — First vertical slice
- [x] Apps Script add-on shell
- [x] Cloud Run API skeleton
- [x] authenticated identity
- [x] PostgreSQL connection test
- [x] safe SQL report execution
- [x] Sheets import
- [x] connection creation API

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
