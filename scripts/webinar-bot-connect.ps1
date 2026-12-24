# Connects the marathon bot to the webinar-bot function in Supabase. Run in your own terminal:
#   powershell -ExecutionPolicy Bypass -File scripts\webinar-bot-connect.ps1
# Asks for the bot token (hidden), saves it as a Supabase secret and points the bot's webhook at
# the function. The token and the webhook secret are not written to any file.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ref = 'ibyfxlsrqbmrkyrywxab'
# The project's own copy: npx, started from another folder, stops to ask about installing it.
$supabase = Join-Path $PSScriptRoot '..\node_modules\.bin\supabase.cmd'
if (-not (Test-Path $supabase)) { throw 'Run npm install in the project folder first.' }
$hookUrl = "https://$ref.supabase.co/functions/v1/webinar-bot"
# usef_app signs people in on the site, USEF_uz_bot serves the Google Form: never reconnect these.
$notThese = @('usef_app', 'USEF_uz_bot')

$secure = Read-Host 'Token of the new marathon bot from @BotFather' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim() }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
if ($token -notmatch '^\d+:[A-Za-z0-9_-]{30,}$') { throw 'This does not look like a bot token. Copy it from @BotFather again.' }
$api = "https://api.telegram.org/bot$token"

try { $me = (Invoke-RestMethod "$api/getMe").result } catch { throw 'Telegram does not accept this token.' }
if ($notThese -contains $me.username) { throw "This is the token of @$($me.username). The marathon needs its own, new bot." }

$current = (Invoke-RestMethod "$api/getWebhookInfo").result.url
if ($current -and $current -ne $hookUrl) {
  Write-Host "The bot already sends its updates to: $current"
  if ((Read-Host 'Something else may be running on this bot. Replace it? (y/n)') -ne 'y') { exit 1 }
}
if ((Read-Host "Connect @$($me.username) as the marathon bot? (y/n)") -ne 'y') { exit 1 }

$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes); $rng.Dispose()
$hookSecret = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''

Write-Host 'Saving in Supabase...'
& $supabase secrets set "WEBINAR_BOT=$($me.username)" "WEBINAR_BOT_TOKEN=$token" "WEBINAR_BOT_SECRET=$hookSecret" --remote=$ref --yes | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'supabase secrets set failed' }

$body = @{
  url = $hookUrl
  secret_token = $hookSecret
  allowed_updates = @('message', 'callback_query', 'chat_join_request', 'inline_query')
  drop_pending_updates = $true
} | ConvertTo-Json
$r = Invoke-RestMethod -Method Post -Uri "$api/setWebhook" -ContentType 'application/json' -Body $body
Write-Host "@$($me.username): $($r.description)"
Write-Host 'Done. Tell Claude: the bot is connected.'
