# Development Protocol

AI Studio -> GitHub -> Antigravity/Codex -> CI -> Cloud Run -> Scheduler -> Marketplace.

For every feature:
1. Read AGENTS.md and applicable skills.
2. Inspect existing code.
3. Plan the smallest coherent change.
4. Implement.
5. Add tests.
6. Run lint/typecheck/tests/build.
7. Review security.
8. Commit.
9. Update docs when behavior/architecture changes.

Build vertical slices in order:
repo/CI -> add-on shell -> backend health/auth -> PostgreSQL connection -> SQL safety -> preview -> Sheets import -> persistence -> scheduler -> execution history -> production -> Marketplace test release.
