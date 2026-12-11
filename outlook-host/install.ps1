# Lets the tug browser extension read verification codes from the Outlook on this PC.
# Run once, from this folder, as the person who uses the browser (no administrator needed):
#   powershell -ExecutionPolicy Bypass -File install.ps1
# It writes outlook-host.json beside this script and points Chrome and Edge at it (current user
# only). Keep this folder where it is afterwards. uninstall.ps1 takes it out again.

$ErrorActionPreference = 'Stop'
$name = 'dev.tug.outlook_codes'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$manifest = Join-Path $here 'outlook-host.json'

@{
    name            = $name
    description     = 'Verification codes from Outlook on this PC, for the tug browser extension'
    path            = (Join-Path $here 'host.cmd')
    type            = 'stdio'
    # The tug extension's ID (pinned by "key" in extension/manifest.json). No other extension may connect.
    allowed_origins = @('chrome-extension://fdlhifdliipbdojnokcjdomknldbejbg/')
} | ConvertTo-Json | Set-Content -Path $manifest -Encoding UTF8

foreach ($browser in 'Google\Chrome', 'Microsoft\Edge') {
    $key = "HKCU:\Software\$browser\NativeMessagingHosts\$name"
    New-Item -Path $key -Force | Out-Null
    Set-ItemProperty -Path $key -Name '(default)' -Value $manifest
}
Write-Host "Done. Restart Chrome or Edge, keep Outlook open, and the tug extension will also look for codes in your email."
