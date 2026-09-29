# Postdata Secrets

Production secrets belong in Google Secret Manager.

Recommended pattern:
1. Create a secret in the target project.
2. Grant only the Postdata Cloud Run runtime service account access to the specific secret version.
3. Inject secrets into Cloud Run as secret references.
4. Never commit secret values.

Do not store complete credential-bearing database URLs in Git.
Prefer structured connection metadata plus a secret reference where practical.
