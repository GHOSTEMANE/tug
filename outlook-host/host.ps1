# The Outlook side of "Watch for a code": a native messaging host for the tug browser extension.
# Chrome or Edge starts it (through host.cmd) while a page is waiting for a verification code, and
# the extension asks it for the emails that arrived since. It reads them from the classic Outlook
# that is already running on this PC, over COM: no password, no network, and it never starts
# Outlook itself. It answers with each email's sender, subject, time and the first lines of text;
# the extension finds the code. Nothing is written anywhere.
#
# Protocol (Chrome native messaging): each message is a 4-byte little-endian length, then UTF-8 JSON.
#   request  { "id": 1, "call": "recent", "since_ms": 1765471200000 }
#   answer   { "id": 1, "ok": [ { "from", "subject", "text", "received_at" } ] }
#            { "id": 1, "error": { "code": "outlook_not_running" | "outlook_failed" | "bad_request", "message" } }
# Works in Windows PowerShell 5.1 (what every Windows has).

$ErrorActionPreference = 'Stop'
$MaxMails = 12          # newest emails looked at per folder
$MaxText = 600          # characters of an email's text handed over
$MaxAgeMs = 10 * 60 * 1000   # never anything older than this, whatever is asked

$stdin = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Read-Exactly([int]$count) {
    $buffer = New-Object byte[] $count
    $got = 0
    while ($got -lt $count) {
        $n = $stdin.Read($buffer, $got, $count - $got)
        if ($n -le 0) { return $null }   # the browser closed the pipe
        $got += $n
    }
    return ,$buffer
}

function Read-Message {
    $head = Read-Exactly 4
    if ($null -eq $head) { return $null }
    $length = [BitConverter]::ToInt32($head, 0)
    if ($length -le 0 -or $length -gt 65536) { return $null }
    $body = Read-Exactly $length
    if ($null -eq $body) { return $null }
    return $utf8.GetString($body) | ConvertFrom-Json
}

function Write-Message($message) {
    $bytes = $utf8.GetBytes(($message | ConvertTo-Json -Depth 6 -Compress))
    $stdout.Write([BitConverter]::GetBytes([int]$bytes.Length), 0, 4)
    $stdout.Write($bytes, 0, $bytes.Length)
    $stdout.Flush()
}

function Get-Outlook {
    # Only an Outlook that is already open: a sign-in page shouldn't make Outlook start.
    try { return [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') }
    catch { return $null }
}

function Get-RecentMail($outlook, [datetime]$sinceUtc) {
    $found = New-Object System.Collections.ArrayList
    $session = $outlook.GetNamespace('MAPI')
    foreach ($store in $session.Stores) {
        foreach ($folderId in 6, 23) {   # olFolderInbox, olFolderJunk: codes often land in Junk
            try { $folder = $store.GetDefaultFolder($folderId) } catch { continue }
            try {
                $items = $folder.Items
                $items.Sort('[ReceivedTime]', $true)
                $item = $items.GetFirst()
                $seen = 0
                while ($null -ne $item -and $seen -lt $MaxMails) {
                    $seen++
                    if ($item.Class -eq 43) {   # olMail
                        $received = ([datetime]$item.ReceivedTime).ToUniversalTime()
                        if ($received -lt $sinceUtc) { break }   # sorted newest first
                        $text = [string]$item.Body
                        if ($null -eq $text) { $text = '' }
                        $text = ($text -replace '\s+', ' ').Trim()
                        if ($text.Length -gt $MaxText) { $text = $text.Substring(0, $MaxText) }
                        [void]$found.Add(@{
                            from        = [string]$item.SenderName
                            subject     = [string]$item.Subject
                            text        = $text
                            received_at = $received.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
                        })
                    }
                    $item = $items.GetNext()
                }
            } catch { continue }
        }
    }
    return ,@($found.ToArray())
}

$epoch = New-Object datetime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc)
$outlook = $null

while ($true) {
    $request = Read-Message
    if ($null -eq $request) { break }
    $id = $request.id
    try {
        if ($request.call -ne 'recent') {
            Write-Message @{ id = $id; error = @{ code = 'bad_request'; message = 'Unknown call.' } }
            continue
        }
        $oldest = [datetime]::UtcNow.AddMilliseconds(-$MaxAgeMs)
        $since = $oldest
        if ($request.since_ms -is [ValueType]) {
            $asked = $epoch.AddMilliseconds([double]$request.since_ms)
            if ($asked -gt $oldest) { $since = $asked }
        }
        if ($null -eq $outlook) { $outlook = Get-Outlook }
        if ($null -eq $outlook) {
            Write-Message @{ id = $id; error = @{ code = 'outlook_not_running'; message = 'Outlook is not open on this PC.' } }
            continue
        }
        try { $mails = Get-RecentMail $outlook $since }
        catch {
            # Outlook was closed since, or is busy: forget it and look again next time.
            $outlook = $null
            Write-Message @{ id = $id; error = @{ code = 'outlook_failed'; message = [string]$_.Exception.Message } }
            continue
        }
        Write-Message @{ id = $id; ok = $mails }
    } catch {
        Write-Message @{ id = $id; error = @{ code = 'outlook_failed'; message = [string]$_.Exception.Message } }
    }
}
