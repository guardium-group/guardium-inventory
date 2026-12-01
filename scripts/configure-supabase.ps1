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
    $publishable = Read-Host 'Supabase publishable API key'
    $secret = Read-PrivateValue 'Supabase secret API key'
    $admin = Read-Host 'Work email of your confirmed first administrator'
    @{owner = $owner; password = $databasePassword; publishable = $publishable; secret = $secret; admin = $admin} |
        ConvertTo-Json -Compress |
        node scripts/configure-supabase.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Setup did not finish. See the message above.' }
} finally {
    $OutputEncoding = $savedOutputEncoding
    Remove-Variable owner, databasePassword, publishable, secret, admin -ErrorAction SilentlyContinue
    Pop-Location
}
