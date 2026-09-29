# ADR 0002 — Infrastructure as Code

## Decision
Cloud provisioning commands and operational expectations are versioned under infra/ and executed only against an explicitly selected Google Cloud project.

## Safety
Scripts require GOOGLE_CLOUD_PROJECT and never contain credentials.
IAM grants are intentionally incomplete until runtime behavior determines exact least-privilege roles.

## Consequence
The same project can be rebuilt or audited without relying on undocumented console clicks.
