# PostAI Security Architecture & Zero-Trust Governance

## 1. Zero-Secret Boundary
PostAI operates under a strict zero-secret policy:
- **No Password Exposure**: Database passwords, connection strings, and OAuth tokens are strictly stored in Google Secret Manager and resolved only inside ephemeral, read-only database client connections.
- **Context Boundaries**: PostAI conversations, orchestrators, tools, plans, messages, logs, and artifacts only receive `connectionId` and `ownerSubject`.
- **Sanitized Logging**: All execution logs and tool outputs sanitize credentials, passwords, and sensitive tokens.

## 2. Multi-Tenant Owner Isolation
- Every `PostAIConversation`, `PostAIPlan`, `PostAIMessage`, `PostAIArtifact`, and `PostAIExecution` is bound to the user's verified Google OIDC `ownerSubject`.
- Access attempts by unauthorized subjects fail immediately with `404 / Access Denied`, preventing ID enumeration or guessing.

## 3. SQL Safety & Injection Prevention
- PostAI tools **never** accept or execute raw SQL strings.
- All database queries are generated deterministically by `QueryPlanner` and `SqlRenderer` from declarative `ReportSpec` / `ReportDefinition` ASTs.
- Filter values are parameterized exclusively (`$1`, `$2`, ...).
- Queries run in `BEGIN READ ONLY` transactions with strict `statement_timeout` (15s default, 60s max).
- `SQLGuard` inspects SQL ASTs before execution to reject any write, control, or multi-statement commands.

## 4. Human-in-the-Loop Approval Gates
- Sheet writes and large data exports trigger `AWAITING_APPROVAL` states.
- Plans cannot execute privileged steps without explicit user consent.
