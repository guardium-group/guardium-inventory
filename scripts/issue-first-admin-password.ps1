$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $userId = Read-Host 'Existing first superadmin Supabase Auth user UUID'
    $email = Read-Host 'Existing first superadmin work email'
    $secureKey = Read-Host 'Supabase project secret API key' -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
    try {
        $secret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
        @{userId = $userId; email = $email; secret = $secret} |
            ConvertTo-Json -Compress |
            node scripts/issue-first-admin-password.mjs
        if ($LASTEXITCODE -ne 0) { throw 'The password was not issued.' }
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
        $secureKey.Dispose()
        Remove-Variable secret -ErrorAction SilentlyContinue
    }
} finally {
    Pop-Location
}
