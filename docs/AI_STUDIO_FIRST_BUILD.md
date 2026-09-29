# AI Studio — First Build Instruction

Use this repository as the canonical source of truth.

## Mission

Continue building Postdata v1, a Google Sheets Workspace add-on that connects to PostgreSQL and imports reporting data into Sheets.

Read these before changing code:

1. `AGENTS.md`
2. `docs/POSTDATA_CONTEXT.md`
3. `docs/DEVELOPMENT_PROTOCOL.md`
4. `docs/ROADMAP.md`
5. relevant files under `.agents/skills/`

## Current vertical slice

Already implemented:

- Cloud Run-ready Node/TypeScript HTTP server
- `GET /health`
- Sheets Apps Script menu
- Sheets sidebar shell
- Apps Script API health check
- Dockerfile
- TypeScript build/start scripts

## Your task

Continue from the existing implementation. Do not rebuild the project from scratch.

Build the next production-oriented vertical slice:

**Sheets sidebar → authenticated API boundary → connection metadata model → PostgreSQL test-connection endpoint**

Requirements:

- Keep Apps Script thin.
- Do not store PostgreSQL passwords in Apps Script Properties.
- Do not put credentials, tokens, or secrets in source control.
- Use explicit typed request/response contracts.
- Add input validation at the API boundary.
- Add PostgreSQL connection timeouts.
- Do not execute arbitrary SQL yet.
- Test connection only; do not mutate database data.
- Design the connection model so secrets can later be stored in Google Secret Manager.
- Keep tenant/user authorization as an explicit boundary; do not silently trust client-supplied user IDs.
- Add unit tests for validation and error handling.
- Update documentation for every architectural decision.
- Run typecheck and tests before declaring the task complete.

Do not claim Google Cloud, PostgreSQL, Secret Manager, OAuth, or Marketplace integration is live unless the repository contains a real tested implementation.

When blocked by a missing cloud credential or external resource, implement the clean interface and local test seam rather than inventing a fake production integration.
