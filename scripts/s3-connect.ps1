# Gives the submission-file function access to the S3 bucket. Run after aws/setup-s3.sh:
#   powershell -ExecutionPolicy Bypass -File scripts\s3-connect.ps1
# Asks for the access key made by that script, tries a real upload, then saves the key as Supabase
# secrets. The key is not written to any file.
$ErrorActionPreference = 'Stop'
$ref = 'ibyfxlsrqbmrkyrywxab'
$env:S3_BUCKET = 'usefscience-loyihalar'   # same name and region in aws/setup-s3.sh
$env:S3_REGION = 'ap-southeast-2'

$env:S3_ACCESS_KEY_ID = (Read-Host 'Access key ID (starts with AKIA)').Trim()
$secure = Read-Host 'Secret access key (hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $env:S3_SECRET_ACCESS_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim() }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }

try {
  Write-Host 'Trying an upload...'
  node (Join-Path $PSScriptRoot 's3-check.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Nothing was saved. See the message above.' }

  Write-Host 'Saving the key in Supabase...'
  npx supabase secrets set "S3_BUCKET=$env:S3_BUCKET" "S3_REGION=$env:S3_REGION" `
    "S3_ACCESS_KEY_ID=$env:S3_ACCESS_KEY_ID" "S3_SECRET_ACCESS_KEY=$env:S3_SECRET_ACCESS_KEY" --remote=$ref --yes | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'supabase secrets set failed' }
  Write-Host 'Done: PDF upload is connected.'
}
finally { Remove-Item Env:S3_ACCESS_KEY_ID, Env:S3_SECRET_ACCESS_KEY, Env:S3_BUCKET, Env:S3_REGION -ErrorAction SilentlyContinue }
