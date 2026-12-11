#Requires -Version 5.1
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$exitCode = 20
try {
    $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'ADMIN_REQUIRED' }

    $request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__PAYLOAD__')) | ConvertFrom-Json
    $Sid = [string]$request.sid
    $policy = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([string]$request.policy))
    Import-Module (New-Module -ScriptBlock ([scriptblock]::Create($policy)))
    Assert-VssSid $Sid

    $exitCode = 21
    $top = Join-Path (Get-VssProgramData) 'RCloneManagerVss'
    $root = Join-Path $top $Sid
    $taskName = 'RClone Manager VSS ' + $Sid
    $task = Get-ScheduledTask -TaskPath '\' | Where-Object TaskName -EQ $taskName
    if (-not $task -and -not (Test-Path -LiteralPath $root)) { exit 0 }
    Assert-VssProtectedRoot $top $Sid
    Assert-VssProtectedRoot $root $Sid

    if ($task) {
        $expectedExe = Join-Path $PSHOME 'powershell.exe'
        $expectedArgs = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' + (Join-Path $root 'Broker.ps1') + '" -Sid ' + $Sid
        if (@($task.Actions).Count -ne 1 -or $task.Actions[0].Execute -ine $expectedExe -or
            $task.Actions[0].Arguments -cne $expectedArgs -or $task.Actions[0].WorkingDirectory -ine $root -or
            @($task.Triggers | Where-Object { $null -ne $_ }).Count -ne 0 -or
            $task.Principal.UserId -notin @('SYSTEM', 'NT AUTHORITY\SYSTEM', 'S-1-5-18')) {
            throw 'TASK_IDENTITY_MISMATCH'
        }
    }

    $lockPath = Join-Path $root 'helper.lock'
    if (Test-Path -LiteralPath $lockPath) { Assert-VssProtectedFile $lockPath }
    $exitCode = 22
    $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
    try {
        $disabled = $false
        if ($task) {
            $state = (Get-ScheduledTask -TaskPath '\' -TaskName $taskName).State
            if ($state -in @('Running', 'Queued')) { throw 'HELPER_BUSY' }
            if ($state -ne 'Disabled') {
                $null = Disable-ScheduledTask -TaskPath '\' -TaskName $taskName
                $disabled = $true
            }
        }
        try {
            $exitCode = 23
            $native = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([string]$request.native))
            $previousTemp = $env:TEMP
            $previousTmp = $env:TMP
            try {
                Initialize-VssPrivateTemp $root $Sid
                Add-Type -TypeDefinition $native
            }
            finally {
                $env:TEMP = $previousTemp
                $env:TMP = $previousTmp
            }
            $reviewCount = Repair-VssOwnedSessions $root $Sid -Removing
            $scripts = @('Broker.ps1', 'VssPolicy.psm1', 'Native.cs', 'manifest.json') | ForEach-Object { Join-Path $root $_ } |
                Where-Object { Test-Path -LiteralPath $_ }
            foreach ($path in $scripts) { Assert-VssProtectedFile $path }

            $exitCode = 24
            if ($task) {
                Unregister-ScheduledTask -TaskPath '\' -TaskName $taskName -Confirm:$false
                $disabled = $false
            }
            foreach ($path in $scripts) { Remove-Item -LiteralPath $path -Force }
            # Windows PowerShell can keep Add-Type's compiler directory until its finalizer runs.
            [GC]::Collect()
            [GC]::WaitForPendingFinalizers()
            $compilerTempReviewPath = Remove-VssPrivateTemp $root $Sid
            [Console]::WriteLine((@{
                reviewCount = $reviewCount
                reviewPath = Join-Path $root 'review'
                compilerTempReviewPath = if ($compilerTempReviewPath) { [string]$compilerTempReviewPath } else { $null }
            } | ConvertTo-Json -Compress))
        }
        finally {
            if ($disabled) { $null = Enable-ScheduledTask -TaskPath '\' -TaskName $taskName }
        }
    }
    finally { $lock.Dispose() }
    # Keep the protected lock inode to serialize reinstall and removal (including a waiting installer).
    # Closing the handle releases it. Removing its pathname would split the lock across processes.
    exit 0
}
catch { exit $exitCode }
