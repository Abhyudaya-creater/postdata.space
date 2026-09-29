#!/usr/bin/env bash
set -euo pipefail

: "${GOOGLE_CLOUD_PROJECT:?Set GOOGLE_CLOUD_PROJECT before running}"

PROJECT_NUMBER="$(gcloud projects describe "$GOOGLE_CLOUD_PROJECT" --format='value(projectNumber)')"

RUNTIME_SA="postdata-runtime"
SCHEDULER_SA="postdata-scheduler"

for SA in "$RUNTIME_SA" "$SCHEDULER_SA"; do
  EMAIL="$SA@$GOOGLE_CLOUD_PROJECT.iam.gserviceaccount.com"
  if ! gcloud iam service-accounts describe "$EMAIL" --project="$GOOGLE_CLOUD_PROJECT" >/dev/null 2>&1; then
    gcloud iam service-accounts create "$SA" \
      --project="$GOOGLE_CLOUD_PROJECT" \
      --display-name="Postdata $SA"
  fi
done

echo "Created/verified:"
echo "  $RUNTIME_SA@$GOOGLE_CLOUD_PROJECT.iam.gserviceaccount.com"
echo "  $SCHEDULER_SA@$GOOGLE_CLOUD_PROJECT.iam.gserviceaccount.com"
echo "Project number: $PROJECT_NUMBER"

cat <<'EOF'
NOTE:
Grant additional IAM roles only after the exact runtime operations are implemented and verified.
Use least privilege. Do not grant Owner/Editor to application service accounts.
EOF
