# ADR 0003 — Connection secrets are separate from metadata

## Decision

Postdata will never persist PostgreSQL passwords alongside connection metadata.

Connection records contain non-secret connection properties plus a reference to a secret. The password itself belongs in a secret store.

## v1 production target

Google Cloud Secret Manager stores PostgreSQL passwords. Cloud Run receives access through a dedicated runtime service account with least-privilege access.

## Current development seam

The code defines a SecretStore interface and an in-memory metadata store so the application can be tested without provisioning cloud infrastructure.

This is intentionally not production secret storage.

## Security requirements

- Never log passwords.
- Never return passwords from API responses.
- Never put database passwords in Git.
- Do not put passwords in Apps Script source or Script Properties.
- Prefer per-connection secret references.
- Rotate/revoke secrets without changing connection metadata.
- Production implementation must use Secret Manager IAM, not environment variables containing long-lived database passwords.
