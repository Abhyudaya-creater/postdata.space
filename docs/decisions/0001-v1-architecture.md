# ADR 0001 — Postdata v1 Architecture

## Decision
Postdata v1 uses Google Sheets/Apps Script as the user-facing integration layer and Cloud Run as the production execution backend.

## Flow
Google Sheets Add-on -> authenticated Cloud Run API -> PostgreSQL connector -> SQL safety -> query execution -> normalized result -> Google Sheets.

Cloud Scheduler invokes authenticated Cloud Run for scheduled refreshes.

## Rationale
Apps Script should remain lightweight while Cloud Run owns long-running/database work, retries, observability and scheduling orchestration.

## v1 boundary
PostgreSQL first. MySQL and BigQuery are future connector implementations, not v1 scope.
