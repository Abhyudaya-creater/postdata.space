# Google Workspace Marketplace

Marketplace publication is intentionally kept separate from runtime deployment.

Google's current publication flow requires a standard Google Cloud project linked to the Apps Script project; the default Apps Script Cloud project cannot be used for publication. A public listing also requires Marketplace review. citeturn1search0turn1search1

## Required configuration

1. Create a standard Google Cloud project.
2. Link the Apps Script project to that Cloud project.
3. Enable the Google Workspace Marketplace SDK.
4. Create an Apps Script deployment/version for testing.
5. Configure the Marketplace SDK integration for Google Sheets.
6. Keep Marketplace OAuth scopes synchronized with the Apps Script manifest.
7. Prepare privacy policy, support URL, website, icon assets and store listing copy.
8. Test the unpublished add-on before submission.

For an Apps Script Editor add-on, Marketplace configuration uses the Apps Script project script ID and version. Google documents unpublished add-on testing through the Apps Script deployment flow. citeturn1search2turn1search11

## Current Postdata scopes

- `openid`
- `https://www.googleapis.com/auth/userinfo.email`
- `https://www.googleapis.com/auth/spreadsheets.currentonly`
- `https://www.googleapis.com/auth/script.external_request`

Use the least-permissive scope set and keep Marketplace configuration synchronized with the manifest. citeturn0search14turn1search5

## Not automated

Marketplace listing submission, OAuth verification and Google review require actions in Google's console/review workflow and should not be faked by repository automation.
