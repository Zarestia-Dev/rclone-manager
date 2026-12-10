#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Sid)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$sessions = Join-Path $root 'sessions'
$env:PSModulePath = Join-Path $PSHOME 'Modules'
Import-Module (Join-Path $root 'VssPolicy.psm1')
Assert-VssProtectedRoot $root $Sid
Assert-VssProtectedFile (Join-Path $root 'Native.cs')
Initialize-VssPrivateTemp $root $Sid
Add-Type -Path (Join-Path $root 'Native.cs')
$receipt = $null
$lock = $null
$pipe = $null
$reader = $null
$writer = $null
$failure = $null
$reason = 'interrupted'
$reviewCount = 0
$removed = $false
try {
    $lock = [IO.File]::Open((Join-Path $root 'helper.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    $pipe = [RCloneManagerVss.PipeFactory]::Create(('rclone-manager-vss-' + $Sid), $Sid)
    $connection = $pipe.BeginWaitForConnection($null, $null)
    if (-not $connection.AsyncWaitHandle.WaitOne(60000)) { return }
    $pipe.EndWaitForConnection($connection)
    $reader = New-Object IO.StreamReader($pipe, (New-Object Text.UTF8Encoding($false)), $false, 1024, $true)
    $writer = New-Object IO.StreamWriter($pipe, (New-Object Text.UTF8Encoding($false)), 1024, $true)
    $writer.AutoFlush = $true
    $line = [RCloneManagerVss.PipeFactory]::ReadLine($reader, 16384, 15000)
    # The identity belongs to the last message read from the pipe, not merely to a connection.
    if ([RCloneManagerVss.PipeFactory]::ClientSid($pipe) -cne $Sid) { throw 'CLIENT_IDENTITY_MISMATCH' }
    $request = $line | ConvertFrom-Json
    if ($request.Version -ne 2 -or $request.Sid -cne $Sid) { throw 'UNSUPPORTED_PROTOCOL' }
    $operation = [string]$request.Operation
    if ($operation -notin @('backup', 'maintenance')) { throw 'INVALID_OPERATION' }
    if ($operation -eq 'backup') { $sources = @(Assert-VssRequest $request $Sid) }
    try { $reviewCount = Repair-VssOwnedSessions $root $Sid }
    catch {
        $failure = 'RECOVERY_REQUIRED'
        throw
    }
    if ($operation -eq 'maintenance') {
        $writer.WriteLine((@{ ready = $true; reviewCount = $reviewCount } | ConvertTo-Json -Compress))
        return
    }
    $drive = $sources[0].Substring(0, 2)
    foreach ($source in $sources) {
        if ($source.Substring(0, 2) -ine $drive) { throw 'SINGLE_VOLUME_REQUIRED' }
    }
    $volumes = @(Get-CimInstance -ClassName Win32_Volume -Filter ("DriveLetter = '" + $drive + "'") -ErrorAction Stop)
    if ($volumes.Count -ne 1 -or $volumes[0].FileSystem -cne 'NTFS' -or $volumes[0].DriveType -ne 3) { throw 'FIXED_NTFS_REQUIRED' }
    if ([long]$volumes[0].FreeSpace -lt 2GB) { throw 'SOURCE_SPACE_LOW' }
    $volumeId = [regex]::Escape(([regex]::Match($volumes[0].DeviceID, '\{[^}]+\}')).Value)
    if ($volumeId -and @(Get-CimInstance -ClassName Win32_ShadowStorage -ErrorAction Stop |
        Where-Object { [string]$_.Volume -match $volumeId -and [uint64]$_.MaxSpace -gt 0 -and
            $_.UsedSpace -ge $_.MaxSpace }).Count) { $failure = 'SHADOW_STORAGE_FULL'; throw $failure }
    $before = @(Get-VssVolumeInventory ([string]$volumes[0].DeviceID))
    $run = Join-Path $sessions $request.Id
    if (Test-Path -LiteralPath $run) { throw 'SESSION_ALREADY_EXISTS' }
    $null = [IO.Directory]::CreateDirectory($run)
    $receipt = [pscustomobject]@{
        Version = 1; Id = $request.Id; Sid = $Sid; ShadowId = $null;
        Volume = [string]$volumes[0].DeviceID; Computer = (Get-VssComputerBinding);
        Device = ''; Ready = $false; Removed = $false; BeforeShadowIds = $before
    }
    $receiptPath = Join-Path $run 'receipt.json'
    Write-VssJson $receiptPath $receipt
    $failure = 'CREATE_FAILED'
    $created = Invoke-CimMethod -ClassName Win32_ShadowCopy -MethodName Create -Arguments @{
        Volume = ($drive + '\'); Context = 'ClientAccessible'
    } -ErrorAction Stop
    if ($created.ReturnValue -ne 0) {
        $receipt.Removed = $true
        Write-VssJson $receiptPath $receipt
        $receipt = $null
        throw 'CREATE_FAILED'
    }
    $failure = $null
    $receipt.ShadowId = [string]$created.ShadowID
    Write-VssJson $receiptPath $receipt
    $shadow = Get-VssShadow $receipt.ShadowId
    if ($null -eq $shadow) { throw 'SNAPSHOT_MISSING' }
    Assert-VssOwnership $shadow $receipt $Sid
    $receipt.Device = [string]$shadow.DeviceObject
    Write-VssJson $receiptPath $receipt
    $link = Join-Path $run 'snapshot'
    if ([RCloneManagerVss.NativeMethods]::CreateDirectoryLink($link, ($receipt.Device + '\')) -ne 0) { throw 'EXPOSE_FAILED' }
    if ([RCloneManagerVss.NativeMethods]::GetLinkTarget($link).TrimEnd('\') -ine $receipt.Device) { throw 'SNAPSHOT_LINK_MISMATCH' }
    $receipt.Ready = $true
    Write-VssJson $receiptPath $receipt
    $writer.WriteLine((@{ ready = $true; reviewCount = $reviewCount } | ConvertTo-Json -Compress))
    do {
        try { $finish = [RCloneManagerVss.PipeFactory]::ReadLine($reader, 256, 60000, $true) }
        catch {
            if ($_.Exception.GetBaseException() -is [TimeoutException]) {
                $reason = 'expired'
                $failure = 'LEASE_EXPIRED'
            }
            throw
        }
        if ($finish -ceq 'keepalive') { $writer.WriteLine('{"alive":true}') }
    } while ($finish -ceq 'keepalive')
    if ($finish -ceq 'finish') { $reason = 'finished' }
    elseif ($null -ne $finish) { throw 'INVALID_FINISH' }
}
catch {
    # No arbitrary paths/exception text cross the privilege boundary.
    if (-not $failure) { $failure = 'VSS_FAILED' }
}
finally {
    if ($receipt -and -not $receipt.Removed) {
        try {
            if ($receipt.ShadowId) {
                Remove-VssOwnedSnapshot $root $receipt $Sid -EndReason $reason
                $removed = $true
            } else {
                Move-VssPendingToReview $root $receipt $Sid $run
            }
        }
        catch { if (-not $failure) { $failure = 'CLEANUP_FAILED' } }
    }
    if ($writer -and $pipe.IsConnected) {
        try { $writer.WriteLine((@{ removed = $removed; error = $failure } | ConvertTo-Json -Compress)) }
        catch { }
    }
    try { if ($pipe) { $pipe.Dispose() } }
    finally { if ($lock) { $lock.Dispose() } }
}
if ($failure) { exit 1 }
