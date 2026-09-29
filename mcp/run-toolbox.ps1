$ErrorActionPreference = "Stop"

$envFile = Join-Path $PSScriptRoot ".env"

if (-not (Test-Path $envFile)) {
    throw "Missing .env file: $envFile"
}

Get-Content $envFile |
    Where-Object {
        $_.Trim() -and
        -not $_.Trim().StartsWith("#")
    } |
    ForEach-Object {
        $parts = $_ -split "=", 2

        if ($parts.Count -ne 2) {
            throw "Invalid .env line."
        }

        $name = $parts[0].Trim()
        $value = $parts[1].Trim()

        [Environment]::SetEnvironmentVariable(
            $name,
            $value,
            "Process"
        )
    }

& npx -y @toolbox-sdk/server@latest --config (Join-Path $PSScriptRoot "tools.yaml") @args
exit $LASTEXITCODE
