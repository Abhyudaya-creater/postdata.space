# Postdata v1 — Agent Engineering Contract

## Mission
Build Postdata v1: a production-oriented Google Sheets add-on and backend that connects Google Sheets to PostgreSQL first, with architecture ready for MySQL and BigQuery.

## Fixed architecture
- AI Studio: rapid full-stack generation and iteration.
- GitHub: canonical source of truth.
- Codex/Antigravity: engineering, testing, hardening, refactoring, deployment.
- Apps Script: Google Sheets add-on/UI layer.
- Cloud Run: production backend.
- Firestore: durable connection/report control-plane metadata.
- Secret Manager: PostgreSQL credentials and other runtime secrets.
- Cloud Scheduler: scheduled execution.
- Google Workspace Marketplace: distribution.

## Current authentication architecture
- Apps Script calls the backend with `ScriptApp.getIdentityToken()`.
- The script manifest explicitly requests `openid` and `userinfo.email`.
- Cloud Run/backend verifies the Google ID token and extracts the stable Google subject.
- Connection metadata is scoped to that subject.
- PostgreSQL passwords never live in Apps Script properties or source control.
- The backend stores PostgreSQL passwords in Google Secret Manager.
- The old shared bearer-secret boundary is retired from the production path.

Google identity behavior must be checked against current official Google documentation before changing this design.

## v1 scope
1. PostgreSQL connection
2. Test connection
3. Securely save connection metadata/secrets
4. SQL editor
5. Query validation
6. Query preview
7. Select/create destination Sheet
8. Import results
9. Manual refresh
10. Scheduled refresh
11. Execution history and errors
12. Read-only database access by default

## Non-negotiable rules
- Never hardcode credentials, API keys, OAuth secrets, database passwords, or private tokens.
- Never log secrets or raw database credentials.
- Never execute arbitrary destructive SQL.
- Prefer parameterized queries.
- Enforce read-only SQL in v1.
- Every scheduled operation must be idempotent.
- Every external call must have timeout, retry policy where appropriate, and structured errors.
- Validate all untrusted input at server boundaries.
- Keep UI, domain logic, connector logic, and infrastructure separate.
- Verify current Google behavior against official documentation before implementation decisions.
- Do not silently change architecture. Record architectural changes in docs/decisions.
- Tests are required for security-sensitive and connector code.
- Run lint, typecheck, unit tests, integration tests, and build before declaring a milestone complete.
- Never claim a cloud integration is live unless the actual resource has been provisioned and verified.

## Agent roles

### Architecture agent
Owns boundaries, ADRs, contracts and dependency direction. Does not rewrite working components without a documented reason.

### Backend agent
Owns Cloud Run API, authentication, PostgreSQL connector, query execution, persistence and API contracts.

### Apps Script agent
Owns Sheets UI, Apps Script manifest, identity token forwarding and spreadsheet import behavior.

### Infrastructure agent
Owns Google Cloud provisioning scripts, IAM, Cloud Run, Secret Manager, Firestore and Scheduler configuration.

### QA/security agent
Owns tests, threat modeling, SQL safety, secret leakage checks, regression checks and release gates.

### Marketplace/release agent
Owns Marketplace configuration, deployment/version documentation, listing readiness and publication checklist.

Agents must read this file plus the relevant skill under `.agents/skills/` before modifying code.

## Source of truth
GitHub is canonical. AI Studio, Codex and Antigravity are engineering clients, not competing sources of truth.

## Definition of done
A feature is complete only when implementation, tests, safe logging, secret handling, documentation, build validation and deployment assumptions are addressed.
