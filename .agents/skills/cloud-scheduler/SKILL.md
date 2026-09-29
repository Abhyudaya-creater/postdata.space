---
name: cloud-scheduler
description: Implements scheduled Postdata refreshes using Cloud Scheduler and authenticated Cloud Run endpoints.
---
# Cloud Scheduler
Scheduler triggers; application owns business logic.
Use OIDC service-account authentication.
Treat delivery as at-least-once and make execution idempotent.
Store schedule timezone explicitly.
Record execution state, duration, rows and categorized errors.
Retry transient failures only when safe.