# Postdata

Postdata is a Google Sheets data connector. v1 connects PostgreSQL to Google Sheets.

## Architecture
AI Studio -> GitHub -> Codex/Antigravity -> Apps Script -> Cloud Run -> Cloud Scheduler -> Google Workspace Marketplace.

## v1 vertical slice
Google Sheets -> Postdata add-on -> authenticated API -> PostgreSQL -> safe read-only SQL -> preview -> destination Sheet -> manual/scheduled refresh.

See `AGENTS.md` and `docs/` for engineering rules.
