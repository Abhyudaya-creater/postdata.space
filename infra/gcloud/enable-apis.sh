#!/usr/bin/env bash
set -euo pipefail

: "${GOOGLE_CLOUD_PROJECT:?Set GOOGLE_CLOUD_PROJECT before running}"

gcloud config set project "$GOOGLE_CLOUD_PROJECT"

gcloud services enable \
  run.googleapis.com \
  cloudscheduler.googleapis.com \
  secretmanager.googleapis.com \
  artifactregistry.googleapis.com \
  firestore.googleapis.com \
  sheets.googleapis.com \
  drive.googleapis.com \
  script.googleapis.com \
  appsmarket.googleapis.com

echo "Postdata APIs enabled for $GOOGLE_CLOUD_PROJECT"
