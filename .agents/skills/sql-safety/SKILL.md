---
name: sql-safety
description: Validates and hardens SQL before Postdata executes it, including read-only policy, parameters, injection prevention and limits.
---
# SQL Safety
v1 permits read-only SELECT and safe read-only WITH queries.
Reject INSERT, UPDATE, DELETE, MERGE, write CTEs, DROP, ALTER, TRUNCATE, CREATE, GRANT, REVOKE, write COPY and transaction control.
Prefer a real SQL parser; regex alone is insufficient.
Add tests for stacked statements, comments hiding writes, CTE writes, nesting, functions, semicolons, huge limits and parameter injection.