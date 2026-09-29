# Environment Bootstrap

Prepare: Google account, Google Cloud project, GitHub repo, Google AI Studio project, Workspace test account(s), read-only PostgreSQL test user.

Evaluate/enable as required: Cloud Run, Cloud Scheduler, Secret Manager, Artifact Registry, Sheets/Workspace APIs, Marketplace SDK, OAuth-related APIs.

Local tools: Git, Node.js LTS, npm, Google Cloud CLI, Apps Script development path.

Use .env.example only. Real secrets belong in secure local storage or Google Secret Manager.

Do not start Marketplace publication until the unpublished add-on works end-to-end against a test PostgreSQL database.
