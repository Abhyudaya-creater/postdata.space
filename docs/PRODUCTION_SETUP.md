# Postdata Production Setup

## 1. Google Cloud

Create a standard Google Cloud project for Postdata. Google requires a standard project for Marketplace publication; the default Apps Script Cloud project cannot be used. citeturn1search0

Then:

```bash
export GOOGLE_CLOUD_PROJECT="your-project-id"
./infra/gcloud/enable-apis.sh
./infra/iam/service-accounts.sh
./infra/iam/grant-runtime-roles.sh
```

Create the Firestore database in Native mode in the same project. The Node.js server client library is the supported privileged server-side integration. citeturn1search3turn1search6

## 2. Apps Script identity

Postdata uses `ScriptApp.getIdentityToken()` rather than a shared API secret. Google documents this as an OpenID Connect token for the effective user and requires the `openid` scope; `userinfo.email` adds the user's email claim. citeturn2view0

After creating/linking the Apps Script project:

1. Deploy/test the script.
2. Run the temporary identity-token diagnostic if needed and decode the JWT payload to obtain its `aud` value.
3. Set that value as `POSTDATA_GOOGLE_OIDC_AUDIENCE`.
4. Deploy Cloud Run.
5. Set `POSTDATA_API_BASE_URL` in Apps Script Script Properties to the resulting Cloud Run URL.

## 3. Cloud Run

```bash
export POSTDATA_REGION="asia-south1"
export POSTDATA_GOOGLE_OIDC_AUDIENCE="your-apps-script-client-id"
./infra/cloud-run/deploy.sh
```

The deployment uses the dedicated `postdata-runtime` service account.

## 4. Apps Script

Set only:

- `POSTDATA_API_BASE_URL`

Do **not** store PostgreSQL passwords or API bearer secrets in Apps Script source or Script Properties. PostgreSQL passwords are sent only during connection creation and then stored by the backend in Secret Manager.

## 5. Marketplace

Before public publication, create an Apps Script version/deployment and configure the Google Workspace Marketplace SDK. Google requires the Marketplace configuration to match the add-on scopes and deployment/version identifiers. citeturn1search2turn1search4

Public Marketplace publication is a later release gate, not a prerequisite for developing the core product.
