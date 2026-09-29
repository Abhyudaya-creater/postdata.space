---
name: postgres-connector
description: Implements and tests secure PostgreSQL connectivity, schema inspection, safe query execution, timeouts and result normalization.
---
# PostgreSQL Connector
Use least-privilege/read-only database users.
Never log passwords or credentialed connection strings.
Implement connection/query timeouts, bounded result size, safe transient retries and resource cleanup.
Normalize column metadata and JSON-safe rows.
Do not mutate source data.