---
name: cloud-run
description: Deploys and operates the Postdata backend on Cloud Run with secrets, health checks, logging and production hardening.
---
# Cloud Run
Keep services stateless.
Listen on PORT.
Use Secret Manager for secrets, structured logs, health endpoints, authenticated protected routes and least-privilege service accounts.
Never commit .env or credentials.
Validate request bodies and configure conservative time/resource limits.