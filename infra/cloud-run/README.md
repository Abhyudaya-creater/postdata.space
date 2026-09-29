# Cloud Run

Target service: `postdata-api`

The runtime is stateless. Durable control-plane state is stored in Firestore, while PostgreSQL passwords are stored in Secret Manager.

## Deployment

Use `infra/gcloud/enable-apis.sh`, `infra/iam/service-accounts.sh`, `infra/iam/grant-runtime-roles.sh`, then:

```bash
export GOOGLE_CLOUD_PROJECT="your-project-id"
export POSTDATA_REGION="asia-south1"
export POSTDATA_GOOGLE_OIDC_AUDIENCE="your-apps-script-oauth-client-id"
./infra/cloud-run/deploy.sh
```

The API is application-authenticated with a Google Apps Script user ID token. Google documents `ScriptApp.getIdentityToken()` for authenticating the effective user to Cloud Run and notes that the script client ID can be configured as an allowed Cloud Run audience. citeturn2view0

Because the service uses application-level OIDC verification, the deployment currently disables the Cloud Run Invoker IAM check. The endpoint must remain protected by the backend token verifier; never remove that verifier.

## Runtime responsibilities

- Google OIDC authentication
- PostgreSQL connection testing
- connection metadata persistence
- PostgreSQL password storage through Secret Manager
- read-only SQL execution
- report execution
- result normalization

## Production hardening still required

- PostgreSQL target/network allowlisting
- rate limiting and abuse protection
- structured audit logging
- database read-only roles
- stronger SQL parsing/AST validation
- explicit TLS configuration
- request/response size controls
