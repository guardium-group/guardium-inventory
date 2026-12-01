$ErrorActionPreference = 'Stop'
function Read-PrivateValue([string]$Prompt) {
    $secureValue = Read-Host $Prompt -AsSecureString
    $valuePtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureValue)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($valuePtr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($valuePtr); $secureValue.Dispose() }
}
$savedOutputEncoding = $OutputEncoding
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $owner = Read-Host 'Supabase Session pooler URI with the password placeholder unchanged'
    $databasePassword = Read-PrivateValue 'Supabase database password'
    @{owner = $owner; password = $databasePassword} |
        ConvertTo-Json -Compress |
        node scripts/connect-hyperdrive.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Setup did not finish. See the message above.' }
} finally {
    $OutputEncoding = $savedOutputEncoding
    Remove-Variable owner, databasePassword -ErrorAction SilentlyContinue
    Pop-Location
}
