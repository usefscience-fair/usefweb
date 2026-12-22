# Connects the Telegram bot to the webinar-bot function in Supabase. Run once, after the deploy:
#   powershell -ExecutionPolicy Bypass -File scripts\webinar-bot-connect.ps1
# Asks for the bot token (hidden), saves it as a Supabase secret and points the bot's webhook at
# the function. The token is not written to any file.
$ErrorActionPreference = 'Stop'
$ref = 'ibyfxlsrqbmrkyrywxab'
$expectedBot = 'usef_app'
$secretFile = Join-Path $PSScriptRoot '..\supabase\.temp\webinar-webhook-secret'
$hookUrl = "https://$ref.supabase.co/functions/v1/webinar-bot"

if (-not (Test-Path $secretFile)) { throw "No $secretFile. The webinar-bot deploy step makes it." }
$hookSecret = (Get-Content $secretFile -Raw).Trim()

$secure = Read-Host "Token of @$expectedBot from @BotFather" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim() }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
$api = "https://api.telegram.org/bot$token"

$me = (Invoke-RestMethod "$api/getMe").result
if ($me.username -ne $expectedBot) {
  $answer = Read-Host "This token belongs to @$($me.username), not @$expectedBot. Continue? (y/n)"
  if ($answer -ne 'y') { exit 1 }
}

$current = (Invoke-RestMethod "$api/getWebhookInfo").result.url
if ($current -and $current -ne $hookUrl) {
  Write-Host "The bot already sends its updates to: $current"
  $answer = Read-Host 'Something else may be running on this bot. Replace it with the webinar bot? (y/n)'
  if ($answer -ne 'y') { exit 1 }
}

Write-Host 'Saving the token in Supabase...'
npx supabase secrets set "TELEGRAM_BOT_TOKEN=$token" --remote=$ref --yes | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'supabase secrets set failed' }

$body = @{
  url = $hookUrl
  secret_token = $hookSecret
  allowed_updates = @('message', 'callback_query', 'chat_join_request')
  drop_pending_updates = $true
} | ConvertTo-Json
$r = Invoke-RestMethod -Method Post -Uri "$api/setWebhook" -ContentType 'application/json' -Body $body
Write-Host "@$($me.username): $($r.description)"
Write-Host 'Now send /start to the bot, and /id in the webinar group.'
