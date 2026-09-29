---
name: observability
description: Implements safe structured logging, metrics, execution history and health checks.
---
# Observability
Record execution ID, report ID, authorized user/tenant ID where appropriate, connector, timestamps, duration, rows, status, error category and retry count.
Never log passwords, OAuth tokens, credentialed URLs or unnecessary raw data.
Use stable error categories: AUTH, VALIDATION, CONNECTIVITY, SQL_POLICY, QUERY_TIMEOUT, RESULT_LIMIT, SHEETS, SCHEDULER, INTERNAL.