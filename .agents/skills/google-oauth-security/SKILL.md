---
name: google-oauth-security
description: Designs Postdata authentication, OAuth scopes, identity, secrets and authorization for Workspace Marketplace.
---
# Google OAuth and Security
Use minimum scopes.
Separate user identity from service identity.
Validate identity and authorization server-side.
Use Secret Manager for production secrets.
Maintain one scope inventory synchronized across manifest, OAuth configuration and Marketplace configuration.
Never log OAuth tokens or database passwords.