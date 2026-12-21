$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $secureKey = Read-Host 'Supabase project secret API key' -AsSecureString
    $answer = Read-Host 'Type REMOVE to delete every authenticator, or press Enter for a dry run (counts only)'
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
    try {
        $secret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
        @{secret = $secret; apply = ($answer -ceq 'REMOVE')} |
            ConvertTo-Json -Compress |
            node scripts/remove-authenticators.mjs
        if ($LASTEXITCODE -ne 0) { throw 'Authenticators were not all removed.' }
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
        $secureKey.Dispose()
        Remove-Variable secret -ErrorAction SilentlyContinue
    }
} finally {
    Pop-Location
}
