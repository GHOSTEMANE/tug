# Takes out what install.ps1 put in: the two registry entries and outlook-host.json.
$name = 'dev.tug.outlook_codes'
foreach ($browser in 'Google\Chrome', 'Microsoft\Edge') {
    Remove-Item -Path "HKCU:\Software\$browser\NativeMessagingHosts\$name" -Force -ErrorAction SilentlyContinue
}
Remove-Item -Path (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'outlook-host.json') -Force -ErrorAction SilentlyContinue
Write-Host "Removed."
