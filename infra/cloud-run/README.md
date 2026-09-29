# Cloud Run

Target service:

`postdata-api`

Expected responsibilities:
- authenticated API
- PostgreSQL connection testing
- schema inspection
- read-only SQL execution
- report execution
- result normalization
- execution history

Keep the service stateless. Durable state belongs in a database/storage layer chosen by the implementation.
