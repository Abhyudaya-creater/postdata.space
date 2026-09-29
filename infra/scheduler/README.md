# Cloud Scheduler

Scheduler should call an authenticated Cloud Run endpoint using OIDC.

Expected endpoint shape:

POST /internal/scheduler/report-refresh

The backend must validate the authenticated caller and make execution idempotent because scheduled delivery can be retried.
