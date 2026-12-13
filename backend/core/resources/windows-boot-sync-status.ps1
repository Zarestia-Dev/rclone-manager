$ErrorActionPreference = 'Stop'
try {
    $scheduler = New-Object -ComObject 'Schedule.Service'
    $scheduler.Connect()
    $task = $scheduler.GetFolder('\').GetTask($env:RCM_BOOT_SYNC_TASK)
} catch {
    $failure = $_.Exception
    while ($failure) {
        if ($failure.HResult -eq -2147024894) { exit 3 }
        $failure = $failure.InnerException
    }
    exit 1
}

if ($task.State -eq 4) {
    [Console]::Write(0x41301)
    exit 0
}

# Failed batch logons can precede an action entirely. In that case Windows may
# leave LastTaskResult and LastRunTime at their previous values.
$taskName = '\' + $env:RCM_BOOT_SYNC_TASK
$query = "*[System[(EventID=101 or EventID=104 or EventID=106 or EventID=140)] and EventData[Data[@Name='TaskName']='$taskName']]"
$event = Get-WinEvent -LogName 'Microsoft-Windows-TaskScheduler/Operational' -FilterXPath $query -MaxEvents 1 -ErrorAction SilentlyContinue
if ($event -and $event.Id -in 101,104 -and $event.TimeCreated -gt $task.LastRunTime) {
    $created = (Get-Item -LiteralPath $env:RCM_BOOT_SYNC_APPROVAL -ErrorAction SilentlyContinue).LastWriteTimeUtc
    if ($created -and $event.TimeCreated.ToUniversalTime() -ge $created) {
        $errorCode = ([xml]$event.ToXml()).Event.EventData.Data |
            Where-Object Name -eq 'ResultCode' |
            Select-Object -ExpandProperty '#text' -ErrorAction SilentlyContinue
        if ($errorCode -match '^[0-9]+$') {
            [Console]::Write($errorCode)
            exit 0
        }
    }
}
[Console]::Write($task.LastTaskResult)
