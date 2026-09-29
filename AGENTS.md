# Postdata v1 — Agent Engineering Contract

## Mission
Build Postdata v1: a production-oriented Google Sheets add-on and backend that connects Google Sheets to PostgreSQL first, with architecture ready for MySQL and BigQuery.

## Fixed architecture
- AI Studio: rapid full-stack generation and iteration.
- GitHub: canonical source of truth.
- Codex/Antigravity: engineering, testing, hardening, refactoring, deployment.
- Apps Script: Google Sheets add-on/UI layer.
- Cloud Run: production backend.
- Cloud Scheduler: scheduled execution.
- Google Workspace Marketplace: distribution.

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

## Source of truth
GitHub is canonical. AI Studio, Codex and Antigravity are engineering clients, not competing sources of truth.

## Definition of done
A feature is complete only when implementation, tests, safe logging, secret handling, documentation, build validation and deployment assumptions are addressed.
