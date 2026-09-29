---
name: testing-qa
description: Tests Postdata across add-on, API, PostgreSQL, SQL safety, Sheets, scheduler, security and deployment.
---
# Testing and QA
Test valid/invalid connections, SSL/timeouts, SELECT, parameters, empty/large results, destructive SQL rejection, malformed SQL, sheet creation/write policy, duplicate scheduler delivery, backend failures and secret leakage.
Use mocks for unit tests and disposable/test databases for integration.
Never use production credentials in automated tests.