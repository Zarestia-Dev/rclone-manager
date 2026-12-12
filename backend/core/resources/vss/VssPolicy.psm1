#Requires -Version 5.1
Set-StrictMode -Version 2.0

function Write-VssJson {
    param([string]$Path, $Data)
    $stage = $Path + '.new'
    $bytes = [Text.Encoding]::UTF8.GetBytes(($Data | ConvertTo-Json -Depth 5 -Compress))
    $file = [IO.File]::Open($stage, [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
        $file.Write($bytes, 0, $bytes.Length)
        $file.Flush($true)
    }
    finally { $file.Dispose() }
    if ([IO.File]::Exists($Path)) { [IO.File]::Replace($stage, $Path, [NullString]::Value) }
    else { [IO.File]::Move($stage, $Path) }
}

function Get-VssComputerBinding {
    $guid = [string](Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Cryptography' -Name MachineGuid).MachineGuid
    $hash = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($guid)))).Replace('-', '').ToLowerInvariant() }
    finally { $hash.Dispose() }
}

function Get-VssProgramData {
    # Use the machine's configured path without importing the caller's environment.
    $path = Get-ItemPropertyValue -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\Shell Folders' -Name 'Common AppData'
    Assert-VssPlainPath $path
    return $path
}

function Assert-VssSid {
    param([string]$Sid)
    if ($Sid -notmatch '^S-1-5-21-(\d+-){2}\d+-\d+$') { throw 'INVALID_SID' }
}

function Assert-VssPlainPath {
    param([string]$Path)
    if ($Path -notmatch '^[A-Za-z]:\\' -or $Path -match '[\x00-\x1f]') { throw 'INVALID_SOURCE' }
    $current = [IO.Path]::GetFullPath($Path)
    while ($current) {
        $item = Get-Item -LiteralPath $current -Force -ErrorAction Stop
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'REPARSE_PATH_REJECTED' }
        $parent = [IO.Directory]::GetParent($current)
        if ($null -eq $parent) { break }
        $current = $parent.FullName
    }
}

function Assert-VssProtectedRoot {
    param([string]$Root, [string]$Sid)
    Assert-VssSid $Sid
    Assert-VssPlainPath $Root
    $acl = Get-Acl -LiteralPath $Root
    if (-not $acl.AreAccessRulesProtected) { throw 'UNPROTECTED_ROOT' }
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin @('S-1-5-18', 'S-1-5-32-544')) { throw 'INVALID_ROOT_OWNER' }
    foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($rule.AccessControlType -eq 'Allow' -and ($rule.FileSystemRights -band 0x000D0156) -ne 0 -and
            $rule.IdentityReference.Value -notin @('S-1-5-18', 'S-1-5-32-544')) { throw 'UNSAFE_ROOT_ACCESS' }
    }
}

function Assert-VssProtectedFile {
    param([string]$Path)
    Assert-VssPlainPath $Path
    $acl = Get-Acl -LiteralPath $Path
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin @('S-1-5-18', 'S-1-5-32-544')) { throw 'INVALID_FILE_OWNER' }
    foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($rule.AccessControlType -eq 'Allow' -and ($rule.FileSystemRights -band 0x000D0156) -ne 0 -and
            $rule.IdentityReference.Value -notin @('S-1-5-18', 'S-1-5-32-544')) { throw 'UNSAFE_FILE_ACCESS' }
    }
}

function Assert-VssRequest {
    param($Request, [string]$Sid)
    Assert-VssSid $Sid
    if ($Request.Version -ne 2 -or $Request.Id -notmatch '^[0-9a-f]{32}$' -or $Request.Sid -cne $Sid) { throw 'INVALID_REQUEST' }
    $sources = @($Request.Sources)
    if ($sources.Count -lt 1 -or $sources.Count -gt 128) { throw 'INVALID_SOURCE' }
    foreach ($value in $sources) {
        $source = [string]$value
        if ($source -notmatch '^[A-Za-z]:\\' -or $source -match '^[A-Za-z]:\\\\' -or $source -match '[\x00-\x1f]' -or
            $source -match '(^|[\\/])\.\.?([\\/]|$)' -or $source.Substring(2).Contains(':')) { throw 'INVALID_SOURCE' }
        Write-Output $source
    }
}

function Assert-VssOwnership {
    param($Shadow, $Receipt, [string]$Sid, [switch]$Recovering)
    Assert-VssSid $Sid
    $id = [guid]::Empty
    if ($Receipt.Version -ne 1 -or $Receipt.Computer -cne (Get-VssComputerBinding) -or $Receipt.Sid -cne $Sid -or $Receipt.Id -notmatch '^[0-9a-f]{32}$' -or
        -not [guid]::TryParse([string]$Receipt.ShadowId, [ref]$id) -or $id -eq [guid]::Empty -or
        $Receipt.Volume -notmatch '^\\\\\?\\Volume\{[0-9A-Fa-f-]{36}\}\\$') { throw 'RECEIPT_REQUIRES_REVIEW' }
    if ($null -ne $Shadow -and ($Shadow.ID -ine $Receipt.ShadowId -or $Shadow.VolumeName -ine $Receipt.Volume -or
        $Shadow.DeviceObject -notmatch '^\\\\\?\\GLOBALROOT\\Device\\HarddiskVolumeShadowCopy[0-9]+$')) { throw 'SNAPSHOT_OWNERSHIP_MISMATCH' }
    # Windows can reassign the device path after a restart. Recovery identifies the
    # snapshot by its recorded ID and volume, and checks the old link separately.
    if (-not $Recovering -and $null -ne $Shadow -and $Receipt.Device -and $Receipt.Device -ine $Shadow.DeviceObject) { throw 'SNAPSHOT_OWNERSHIP_MISMATCH' }
    if ($Receipt.Device -and $Receipt.Device -notmatch '^\\\\\?\\GLOBALROOT\\Device\\HarddiskVolumeShadowCopy[0-9]+$') { throw 'INVALID_SNAPSHOT_DEVICE' }
}

function Get-VssShadow {
    param([string]$Id)
    $parsed = [guid]::Empty
    if (-not [guid]::TryParse($Id, [ref]$parsed) -or $parsed -eq [guid]::Empty) { throw 'INVALID_SNAPSHOT_ID' }
    $items = @(Get-CimInstance -ClassName Win32_ShadowCopy -Filter "ID = '$Id'" -ErrorAction Stop)
    if ($items.Count -gt 1) { throw 'AMBIGUOUS_SNAPSHOT' }
    if ($items.Count -eq 1) { return $items[0] }
    return $null
}

function Remove-VssOwnedSnapshot {
    param([string]$Root, $Receipt, [string]$Sid, [switch]$Recovering, [string]$EndReason = 'recovered')
    # Validate the receipt before interpolating its exact ID in a CIM filter.
    Assert-VssOwnership $null $Receipt $Sid
    $shadow = Get-VssShadow $Receipt.ShadowId
    Assert-VssOwnership $shadow $Receipt $Sid -Recovering:$Recovering
    $run = Join-Path (Join-Path $Root 'sessions') $Receipt.Id
    $link = Join-Path $run 'snapshot'
    $item = Get-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue
    if ($item) {
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0) { throw 'INVALID_SNAPSHOT_LINK' }
        $actual = [RCloneManagerVss.NativeMethods]::GetLinkTarget($link)
        if ($actual.TrimEnd('\') -ine ([string]$Receipt.Device).TrimEnd('\')) { throw 'SNAPSHOT_LINK_MISMATCH' }
        if (-not [RCloneManagerVss.NativeMethods]::RemoveDirectory($link)) { throw 'LINK_REMOVE_FAILED' }
    }
    if ($null -ne $shadow) {
        Remove-CimInstance -InputObject $shadow -ErrorAction Stop
        if ($null -ne (Get-VssShadow $Receipt.ShadowId)) { throw 'SNAPSHOT_STILL_PRESENT' }
    }
    # Keep a tiny, protected acknowledgement for the normal user process.
    Write-VssJson (Join-Path $run 'receipt.json') ([pscustomobject]@{
        Version = 1; Id = $Receipt.Id; Sid = $Sid; ShadowId = $Receipt.ShadowId;
        Volume = $Receipt.Volume; Computer = $Receipt.Computer; Device = $Receipt.Device; Ready = $false; Removed = $true; EndReason = $EndReason
    })
}

function Initialize-VssPrivateTemp {
    param([string]$Root, [string]$Sid)
    $temp = Join-Path $Root 'compiler-temp'
    if (-not (Test-Path -LiteralPath $temp)) {
        $acl = [Security.AccessControl.DirectorySecurity]::new()
        $acl.SetAccessRuleProtection($true, $false)
        $acl.SetOwner([Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))
        foreach ($identity in @('S-1-5-18', 'S-1-5-32-544')) {
            $principal = [Security.Principal.SecurityIdentifier]::new($identity)
            $rule = [Security.AccessControl.FileSystemAccessRule]::new($principal, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
            $acl.AddAccessRule($rule)
        }
        $null = [IO.Directory]::CreateDirectory($temp, $acl)
    }
    Assert-VssProtectedRoot $temp $Sid
    $env:TEMP = $temp
    $env:TMP = $temp
}

function Remove-VssPrivateTemp {
    param([string]$Root, [string]$Sid)
    $temp = Join-Path $Root 'compiler-temp'
    try {
        Assert-VssProtectedRoot $temp $Sid
        $files = @(Get-ChildItem -LiteralPath $temp -Force)
        foreach ($file in $files) {
            if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw 'UNEXPECTED_COMPILER_TEMP_ENTRY'
            }
            Assert-VssProtectedFile $file.FullName
        }
        foreach ($file in $files) { Remove-Item -LiteralPath $file.FullName -Force }
        [IO.Directory]::Delete($temp)
    }
    catch {
        # The task and scripts are already gone. Return the path for manual review.
        return $temp
    }
}

function Get-VssVolumeInventory {
    param([string]$Volume)
    @(Get-CimInstance -ClassName Win32_ShadowCopy -ErrorAction Stop |
        Where-Object VolumeName -IEQ $Volume | ForEach-Object { ([guid]$_.ID).ToString('B') })
}

function Move-VssPendingToReview {
    param([string]$Root, $Receipt, [string]$Sid, [string]$Run)
    if ($Receipt.Version -ne 1 -or $Receipt.Computer -cne (Get-VssComputerBinding) -or
        $Receipt.Sid -cne $Sid -or $Receipt.Id -notmatch '^[0-9a-f]{32}$' -or
        $null -ne $Receipt.ShadowId -or $Receipt.Ready -isnot [bool] -or $Receipt.Ready -or
        $Receipt.Device -cne '' -or $Receipt.Volume -notmatch '^\\\\\?\\Volume\{[0-9A-Fa-f-]{36}\}\\$') {
        throw 'INVALID_PENDING_RECEIPT'
    }
    $entries = @(Get-ChildItem -LiteralPath $Run -Force)
    foreach ($entry in $entries) {
        if ($entry.PSIsContainer -or $entry.Name -cnotin @('receipt.json', 'receipt.json.new', 'review.json', 'review.json.new')) {
            throw 'UNEXPECTED_PENDING_FILES'
        }
        Assert-VssProtectedFile $entry.FullName
    }
    $before = $Receipt.PSObject.Properties['BeforeShadowIds']
    $known = $false
    $candidates = @()
    if ($before) {
        $prior = @($before.Value | ForEach-Object { ([guid]$_).ToString('B') })
        try {
            $candidates = @(Get-VssVolumeInventory $Receipt.Volume | Where-Object { $_ -notin $prior })
            $known = $true
        }
        catch { }
    }
    $review = Join-Path $Root 'review'
    if (-not (Test-Path -LiteralPath $review)) { $null = [IO.Directory]::CreateDirectory($review) }
    Assert-VssProtectedFile $review
    Write-VssJson (Join-Path $Run 'review.json') @{
        Id = $Receipt.Id; Volume = $Receipt.Volume; InventoryCompared = $known; Candidates = $candidates
    }
    # Move the whole record, including any interrupted write. A candidate is never ownership proof.
    [IO.Directory]::Move($Run, (Join-Path $review $Receipt.Id))
}

function Repair-VssOwnedSessions {
    param([string]$Root, [string]$Sid, [switch]$Removing)
    $sessions = Join-Path $Root 'sessions'
    $pruneBefore = [DateTime]::UtcNow.AddDays(-1)
    if (Test-Path -LiteralPath $sessions) {
        Assert-VssProtectedFile $sessions
        foreach ($directory in Get-ChildItem -LiteralPath $sessions -Force) {
            if (-not $directory.PSIsContainer -or $directory.Name -notmatch '^[0-9a-f]{32}$') { throw 'INVALID_SESSION' }
            Assert-VssProtectedFile $directory.FullName
            $path = Join-Path $directory.FullName 'receipt.json'
            $initialWriteInterrupted = -not [IO.File]::Exists($path)
            if ($initialWriteInterrupted) {
                $entries = @(Get-ChildItem -LiteralPath $directory.FullName -Force)
                if (-not $entries.Count) {
                    [IO.Directory]::Delete($directory.FullName)
                    continue
                }
                if ($entries.Count -ne 1 -or $entries[0].Name -cne 'receipt.json.new' -or $entries[0].PSIsContainer) {
                    throw 'RECEIPT_REQUIRES_REVIEW'
                }
                $path = $entries[0].FullName
            }
            Assert-VssProtectedFile $path
            $receipt = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($receipt.Id -cne $directory.Name -or $receipt.Sid -cne $Sid -or $receipt.Removed -isnot [bool]) {
                throw 'RECEIPT_REQUIRES_REVIEW'
            }
            if ($initialWriteInterrupted) {
                if ($receipt.Removed) { throw 'RECEIPT_REQUIRES_REVIEW' }
                Move-VssPendingToReview $Root $receipt $Sid $directory.FullName
                continue
            }
            if (-not $receipt.Removed) {
                if ($null -eq $receipt.ShadowId) {
                    Move-VssPendingToReview $Root $receipt $Sid $directory.FullName
                    continue
                }
                Remove-VssOwnedSnapshot $Root $receipt $Sid -Recovering
            }
            if ($Removing -or (Get-Item -LiteralPath $path).LastWriteTimeUtc -lt $pruneBefore) {
                $files = @(Get-ChildItem -LiteralPath $directory.FullName -Force)
                foreach ($file in $files) {
                    if ($file.PSIsContainer -or $file.Name -cnotin @('receipt.json', 'receipt.json.new')) { throw 'UNEXPECTED_SESSION_FILES' }
                    Assert-VssProtectedFile $file.FullName
                }
                # Keep the protected acknowledgement if the process is interrupted during pruning.
                $files | Where-Object Name -EQ 'receipt.json.new' | Remove-Item -Force
                Remove-Item -LiteralPath $path -Force
                [IO.Directory]::Delete($directory.FullName)
            }
        }
        if ($Removing) { [IO.Directory]::Delete($sessions) }
    }
    $review = Join-Path $Root 'review'
    if (Test-Path -LiteralPath $review) {
        Assert-VssProtectedFile $review
        return @(Get-ChildItem -LiteralPath $review -Force).Count
    }
    return 0
}

Export-ModuleMember -Function Write-VssJson, Get-VssComputerBinding, Get-VssProgramData, Assert-VssSid, Assert-VssPlainPath,
    Assert-VssProtectedRoot, Assert-VssProtectedFile, Assert-VssRequest, Assert-VssOwnership, Get-VssShadow, Get-VssVolumeInventory, Initialize-VssPrivateTemp, Remove-VssPrivateTemp, Remove-VssOwnedSnapshot, Move-VssPendingToReview, Repair-VssOwnedSessions
