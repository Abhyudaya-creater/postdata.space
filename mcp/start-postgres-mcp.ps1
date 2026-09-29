$ErrorActionPreference = "Stop"

$McpDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$EnvFile = Join-Path $McpDir ".env"
$ToolsFile = Join-Path $McpDir "tools.yaml"

if (-not (Test-Path $EnvFile)) {
    throw "Missing .env file: $EnvFile"
}

if (-not (Test-Path $ToolsFile)) {
    throw "Missing tools.yaml file: $ToolsFile"
}

# Load .env
Get-Content $EnvFile | ForEach-Object {
    $line = $_.Trim()

    if ($line -and -not $line.StartsWith("#")) {
        $parts = $line -split "=", 2

        if ($parts.Count -eq 2) {
            $key = $parts[0].Trim()
            $value = $parts[1].Trim()

            if (
                ($value.StartsWith('"') -and $value.EndsWith('"')) -or
                ($value.StartsWith("'") -and $value.EndsWith("'"))
            ) {
                $value = $value.Substring(1, $value.Length - 2)
            }

            [Environment]::SetEnvironmentVariable(
                $key,
                $value,
                "Process"
            )
        }
    }
}

# Validate required variables
$required = @(
    "POSTGRES_HOST",
    "POSTGRES_DATABASE",
    "POSTGRES_USER",
    "POSTGRES_PASSWORD"
)

foreach ($name in $required) {
    if ([string]::IsNullOrWhiteSpace(
        [Environment]::GetEnvironmentVariable($name, "Process")
    )) {
        throw "Missing required environment variable: $name"
    }
}

Write-Host "Starting Postdata Kylas PostgreSQL MCP..."

# Launch Toolbox
& npx -y @toolbox-sdk/server@latest `
    --config $ToolsFile `
    --stdio `
    --user-agent-metadata antigravity