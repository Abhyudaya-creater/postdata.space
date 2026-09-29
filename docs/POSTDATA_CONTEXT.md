# Postdata v1 Context

Postdata connects Google Sheets to PostgreSQL first, with architecture ready for MySQL and BigQuery.

Primary workflow:
Google Sheets -> Postdata Add-on -> Postdata API -> PostgreSQL -> SQL -> preview -> Sheet -> refresh/schedule.

First real-world use case:
Kylas CRM PostgreSQL -> Google Sheets marketing reporting.

Database access is read-only by default. The backend owns database execution and scheduling; Apps Script remains a thin Sheets integration layer.
