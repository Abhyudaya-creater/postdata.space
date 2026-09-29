#!/usr/bin/env bash
set -euo pipefail

: "${GOOGLE_CLOUD_PROJECT:?Set GOOGLE_CLOUD_PROJECT}"
: "${POSTDATA_REGION:?Set POSTDATA_REGION}"

SERVICE="${POSTDATA_SERVICE:-postdata-api}"
SCHEDULER_SA="postdata-scheduler@${GOOGLE_CLOUD_PROJECT}.iam.gserviceaccount.com"
RUNTIME_SA="postdata-runtime@${GOOGLE_CLOUD_PROJECT}.iam.gserviceaccount.com"

gcloud run services add-iam-policy-binding "$SERVICE" \
  --region "$POSTDATA_REGION" \
  --member="serviceAccount:$SCHEDULER_SA" \
  --role="roles/run.invoker"

echo "Granted Cloud Run Invoker to $SCHEDULER_SA for $SERVICE."
echo "Runtime service account remains $RUNTIME_SA."
