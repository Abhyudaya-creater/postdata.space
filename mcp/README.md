# Postdata Kylas PostgreSQL MCP

This folder configures Google MCP Toolbox for Databases for the Kylas PostgreSQL
database used by Postdata development.

## Files

- `tools.yaml` — read-only MCP Toolbox configuration.
- `.env.example` — required connection variables.

## Security

Use a dedicated PostgreSQL account with SELECT-only permissions.

The YAML also sets `readOnly: true`, providing a second protection layer at the
Toolbox source level.

Never commit a real password or `.env` file.

## Antigravity

The Antigravity MCP Toolbox installer asks for:

`Tools Config Path`

Point it to the absolute path of:

`D:\Postdata\mcp\tools.yaml`

The MCP process must also receive the five `POSTGRES_*` environment variables.
