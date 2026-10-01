#!/usr/bin/env bash
set -euo pipefail

: "${GOOGLE_CLOUD_PROJECT:?Set GOOGLE_CLOUD_PROJECT}"
: "${POSTDATA_GOOGLE_OIDC_AUDIENCE:?Set POSTDATA_GOOGLE_OIDC_AUDIENCE to the Apps Script OAuth client ID}"

REGION="${POSTDATA_REGION:-asia-south1}"
SERVICE="${POSTDATA_SERVICE:-postdata-api}"
RUNTIME_SA="postdata-runtime@${GOOGLE_CLOUD_PROJECT}.iam.gserviceaccount.com"

gcloud config set project "$GOOGLE_CLOUD_PROJECT"

gcloud run deploy "$SERVICE" \
  --source . \
  --region "$REGION" \
  --service-account "$RUNTIME_SA" \
  --no-invoker-iam-check \
  --set-env-vars "NODE_ENV=production,GOOGLE_CLOUD_PROJECT=$GOOGLE_CLOUD_PROJECT,POSTDATA_GOOGLE_OIDC_AUDIENCE=$POSTDATA_GOOGLE_OIDC_AUDIENCE" \
  --timeout 120 \
  --min 0 \
  --max 10

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"
echo
echo "Postdata API deployed:"
echo "  $URL"
echo
echo "Set this URL as POSTDATA_API_BASE_URL in the Apps Script project."
