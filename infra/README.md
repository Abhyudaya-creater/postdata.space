# Postdata Infrastructure

Infrastructure is intentionally kept as code/documentation in GitHub so Cloud setup is reproducible.

## Target
- Cloud Run: `postdata-api`
- Cloud Scheduler: authenticated report-refresh trigger
- Secret Manager: production secrets
- Artifact Registry: container/image storage when container deployment is used
- Dedicated least-privilege service accounts

## Important
This repository does not contain real cloud credentials or secret values.

The provisioning scripts/templates are safe placeholders. Actual project IDs, resource names and production values are injected at deployment time.
