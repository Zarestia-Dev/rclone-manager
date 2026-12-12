Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$module = Import-Module (Join-Path $PSScriptRoot 'VssPolicy.psm1') -Force -PassThru
$script:passed = 0
function Check([bool]$Ok, [string]$CaseLabel) { if (-not $Ok) { throw ('FAIL: ' + $CaseLabel) }; $script:passed++ }
function Reject([scriptblock]$Code, [string]$CaseLabel) { $caught=$false; try { $null=& $Code } catch {$caught=$true}; Check $caught $CaseLabel }
# Scriptblocks retain the caller's variable names; a test label must not shadow $name.
$name = 'caller-variable'
Reject { if ($name -ceq 'caller-variable') { throw 'EXPECTED_REJECTION' } } 'rejection helper preserves caller variables'
Check ($module.ExportedFunctions.ContainsKey('Assert-VssProtectedFile')) 'installer can call the protected file check'
$sid = 'S-1-5-21-123-456-789-1001'
Assert-VssSid $sid
foreach ($bad in @('', 'S-1-5-18', 'S-1-5-32-544', 'user', 'S-1-5-21-1-2-3-4;command')) { Reject { Assert-VssSid $bad } 'invalid user identity' }
$request = [pscustomobject]@{ Version=2; Id=('a'*32); Sid=$sid; Sources=@('D:\Source', 'D:\Other folder') }
Check ((@(Assert-VssRequest $request $sid)).Count -eq 2) 'valid local request'
foreach ($bad in @('D:relative','D:\\source', '\\server\share', 'D:\a\..\b', 'D:\a\..', 'D:\a:stream', "D:\a`nb", 'remote:path')) {
    $request.Sources=@($bad); Reject { Assert-VssRequest $request $sid } 'invalid source'
}
$request.Sources=@(); Reject { Assert-VssRequest $request $sid } 'empty sources'
$request.Sources=@('D:\Source'); $request.Id='../escape'; Reject { Assert-VssRequest $request $sid } 'invalid run ID'
& $module {
    function script:Assert-VssProtectedRoot { param($Root, $Sid) }
    function script:Assert-VssProtectedFile { param($Path) }
    function script:Get-VssVolumeInventory { param($Volume) return '{44444444-4444-4444-8444-444444444444}' }
    function script:Get-VssComputerBinding { return 'test-machine' }
    $script:shadow=$null; $script:deletions=0
    function script:Get-VssShadow { param($Id) return $script:shadow }
    function script:Remove-CimInstance { param($InputObject, $ErrorAction) $script:deletions++; $script:shadow=$null }
}
$root = Join-Path ([IO.Path]::GetTempPath()) ('rcm-vss-helper-test-' + [guid]::NewGuid().ToString('N'))
$null=[IO.Directory]::CreateDirectory($root)
try {
    $path=Join-Path $root 'state.json'
    foreach ($revision in 1..4) {
        Write-VssJson $path ([pscustomobject]@{Revision=$revision; Text='Systémové pomôcky'})
        Check ((Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json).Revision -eq $revision) 'repeated JSON write'
        Check (-not [IO.File]::Exists($path+'.new')) 'no staging leftovers'
    }
    $id='{11111111-1111-4111-8111-111111111111}'
    $volume='\\?\Volume{22222222-2222-4222-8222-222222222222}\'
    $device='\\?\GLOBALROOT\Device\HarddiskVolumeShadowCopy123'
    function New-Receipt { return [pscustomobject]@{Version=1; Id=('a'*32); Sid=$sid; ShadowId=$id; Volume=$volume; Computer='test-machine'; Device=$device; Ready=$true; Removed=$false} }
    foreach ($scenario in @('Owned','Absent','OtherSid','OtherMachine','OtherId','OtherVolume','OtherDevice','UnknownId')) {
        $receipt=New-Receipt
        $shadow=[pscustomobject]@{ID=$id; VolumeName=$volume; DeviceObject=$device}
        switch ($scenario) {
            Absent {$shadow=$null}
            OtherSid {$receipt.Sid='S-1-5-21-123-456-789-2002'}
            OtherMachine {$receipt.Computer='other-machine'}
            OtherId {$shadow.ID='{33333333-3333-4333-8333-333333333333}'}
            OtherVolume {$shadow.VolumeName='\\?\Volume{33333333-3333-4333-8333-333333333333}\'}
            OtherDevice {$shadow.DeviceObject='\\?\GLOBALROOT\Device\HarddiskVolumeShadowCopy999'}
            UnknownId {$receipt.ShadowId=$null}
        }
        & $module {param($value) $script:shadow=$value; $script:deletions=0} $shadow
        $run=Join-Path (Join-Path $root 'sessions') $receipt.Id
        $null=[IO.Directory]::CreateDirectory($run)
        $receiptPath=Join-Path $run 'receipt.json'
        Write-VssJson $receiptPath $receipt
        if ($scenario -in @('Owned','Absent')) {
            Remove-VssOwnedSnapshot $root $receipt $sid
            Check ((Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json).Removed) 'exact cleanup acknowledgement'
            $expected=0; if ($scenario -eq 'Owned') {$expected=1}
            Check ((& $module {$script:deletions}) -eq $expected) 'exact cleanup count'
        } else {
            $before=(Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash
            Reject { Remove-VssOwnedSnapshot $root $receipt $sid } 'foreign or ambiguous snapshot rejected'
            Check ((& $module {$script:deletions}) -eq 0) 'no foreign delete'
            Check ((Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash -ceq $before) 'receipt unchanged on rejection'
        }
    }
    # Simulate the prior run's protected files and a crash before it released its lease.
    $receipt = New-Receipt
    $shadow = [pscustomobject]@{ID=$id; VolumeName=$volume; DeviceObject=($device -replace '123$', '321')}
    & $module {param($value) $script:shadow=$value; $script:deletions=0} $shadow
    Write-VssJson $receiptPath $receipt
    Repair-VssOwnedSessions $root $sid
    Repair-VssOwnedSessions $root $sid
    Check ((& $module { $script:deletions }) -eq 1) 'recovery removes the exact owned snapshot once after its device path changes'

    $shadow.VolumeName = $volume.Replace('22222222', '33333333')
    & $module {param($value) $script:shadow=$value} $shadow
    Write-VssJson $receiptPath $receipt
    Reject { Repair-VssOwnedSessions $root $sid } 'recovery still requires the recorded volume'
    Check ((& $module { $script:deletions }) -eq 1) 'recovery does not delete a snapshot on a different volume'

    $receipt.ShadowId = $null
    $receipt.Device = ''
    $receipt.Ready = $false
    $receipt | Add-Member -NotePropertyName BeforeShadowIds -NotePropertyValue @()
    Write-VssJson $receiptPath $receipt
    Check ((Repair-VssOwnedSessions $root $sid) -eq 1) 'move valid ambiguous receipt out of the active queue'
    $reviewRun=Join-Path (Join-Path $root 'review') $receipt.Id
    Check (-not (Test-Path -LiteralPath $run)) 'ambiguous receipt no longer blocks new runs'
    $review=Get-Content -LiteralPath (Join-Path $reviewRun 'review.json') -Raw | ConvertFrom-Json
    Check ($review.InventoryCompared -and $review.Candidates.Count -eq 1) 'inventory is advisory'
    Check ((& $module { $script:deletions }) -eq 1) 'no extra deletion on ambiguous ownership'

    $staged = New-Receipt
    $staged.Id = 'b' * 32
    $staged.ShadowId = $null
    $staged.Device = ''
    $staged.Ready = $false
    $stagedRun = Join-Path (Join-Path $root 'sessions') $staged.Id
    $null=[IO.Directory]::CreateDirectory($stagedRun)
    Write-VssJson (Join-Path $stagedRun 'receipt.json.new') $staged
    Check ((Repair-VssOwnedSessions $root $sid) -eq 2) 'complete staged first write enters review'
    $stagedReview = Join-Path (Join-Path $root 'review') $staged.Id
    Check (Test-Path -LiteralPath (Join-Path $stagedReview 'receipt.json.new')) 'original staged record preserved'
    Check ((& $module { $script:deletions }) -eq 1) 'staged first write never authorizes deletion'

    $null=[IO.Directory]::CreateDirectory($run)
    $receipt.Removed = 'false'
    Write-VssJson $receiptPath $receipt
    Reject { Repair-VssOwnedSessions $root $sid } 'recovery rejects a non-Boolean removed marker'
    Remove-Item -LiteralPath $run -Recurse -Force

    $receipt = New-Receipt
    $null=[IO.Directory]::CreateDirectory($run)
    & $module { $script:shadow=$null }
    Remove-VssOwnedSnapshot $root $receipt $sid -EndReason 'expired'
    $ended=Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
    Check ($ended.Removed -and $ended.EndReason -ceq 'expired') 'receipt proves lease ended and cleanup succeeded'
    (Get-Item -LiteralPath $receiptPath).LastWriteTimeUtc = [DateTime]::UtcNow.AddHours(-23)
    Check ((Repair-VssOwnedSessions $root $sid) -eq 2) 'maintenance preserves recent confirmed journals'
    Check (Test-Path -LiteralPath $receiptPath) 'a recent cleanup acknowledgement stays readable'
    (Get-Item -LiteralPath $receiptPath).LastWriteTimeUtc = [DateTime]::UtcNow.AddHours(-25)
    Check ((Repair-VssOwnedSessions $root $sid) -eq 2) 'maintenance prunes confirmed journals older than 24 hours'
    Check (-not (Test-Path -LiteralPath $run)) 'old confirmed journal was pruned'
    Check ((Repair-VssOwnedSessions $root $sid -Removing) -eq 2) 'uninstall retains ambiguous records'
    Check (Test-Path -LiteralPath $reviewRun) 'administrator still has the review record'

    $compilerTemp = Join-Path $root 'compiler-temp'
    $null = [IO.Directory]::CreateDirectory($compilerTemp)
    $temporaryFile = Join-Path $compilerTemp 'compile.tmp'
    [IO.File]::WriteAllText($temporaryFile, 'temporary compiler output')
    $unexpectedDirectory = Join-Path $compilerTemp 'unexpected'
    $null = [IO.Directory]::CreateDirectory($unexpectedDirectory)
    Check ((Remove-VssPrivateTemp $root $sid) -eq $compilerTemp) 'unexpected compiler directory is reported for review'
    Check ([IO.Directory]::Exists($unexpectedDirectory)) 'unexpected compiler directory is preserved'
    Check ([IO.File]::Exists($temporaryFile)) 'compiler cleanup validates all entries before deletion'
    [IO.Directory]::Delete($unexpectedDirectory)
    Check ($null -eq (Remove-VssPrivateTemp $root $sid)) 'successful compiler cleanup needs no review'
    Check (-not (Test-Path -LiteralPath $compilerTemp)) 'compiler directory and leftover files are removed'
    Check (Test-Path -LiteralPath $reviewRun) 'compiler cleanup preserves the review record'

    Add-Type -Path (Join-Path $PSScriptRoot 'Native.cs')
    Check $true 'native helper compilation'
    if ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) {
        $name = 'rcm-vss-unit-' + [guid]::NewGuid().ToString('N')
        $userSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        # A guest-agent run uses SYSTEM. It can connect to this test pipe, but the
        # helper factory still requires an individual account for its ordinary client.
        $allowedSid = if ($userSid -eq 'S-1-5-18') { $sid } else { $userSid }
        $server = $null; $client = $null; $clientWriter = $null; $clientReader = $null; $serverReader = $null; $serverWriter = $null
        try {
            $server = [RCloneManagerVss.PipeFactory]::Create($name, $allowedSid)
            Reject { [RCloneManagerVss.PipeFactory]::Create($name, $allowedSid) } 'native pipe cannot replace an existing instance'
            $waiting = $server.BeginWaitForConnection($null, $null)
            $client = New-Object IO.Pipes.NamedPipeClientStream('.', $name, [IO.Pipes.PipeDirection]::InOut, [IO.Pipes.PipeOptions]::Asynchronous, [Security.Principal.TokenImpersonationLevel]::Identification)
            $client.Connect(3000)
            $server.EndWaitForConnection($waiting)
            $clientWriter = New-Object IO.StreamWriter($client, (New-Object Text.UTF8Encoding($false)))
            $clientWriter.AutoFlush = $true
            $serverReader = New-Object IO.StreamReader($server, (New-Object Text.UTF8Encoding($false)))
            $clientWriter.WriteLine('bounded message')
            Check ([RCloneManagerVss.PipeFactory]::ReadLine($serverReader, 100, 3000) -ceq 'bounded message') 'native pipe reads its authenticated message'
            Check ([RCloneManagerVss.PipeFactory]::ClientSid($server) -ceq $userSid) 'native pipe identifies caller after the read'
            $serverWriter = New-Object IO.StreamWriter($server, (New-Object Text.UTF8Encoding($false)))
            $serverWriter.AutoFlush = $true
            $clientReader = New-Object IO.StreamReader($client, (New-Object Text.UTF8Encoding($false)))
            $serverWriter.WriteLine('acknowledged')
            Check ($clientReader.ReadLine() -ceq 'acknowledged') 'native pipe replies over the same lease'
            $clientWriter.WriteLine('keepalive')
            Check ([RCloneManagerVss.PipeFactory]::ReadLine($serverReader, 100, 3000) -ceq 'keepalive') 'heartbeat frame is read'
            try {
                [RCloneManagerVss.PipeFactory]::ReadLine($serverReader, 100, 100)
                throw 'Expected a deadline for an idle pipe'
            }
            catch {
                Check ($_.Exception.GetBaseException() -is [TimeoutException]) 'idle read observes its deadline'
            }
            # Closing the asynchronous pipe releases the pending read.
            $server.Dispose()
            $serverReader = $null
            $serverWriter = $null
        }
        finally {
            foreach ($resource in @($serverWriter,$serverReader,$clientWriter,$clientReader,$client,$server)) {
                if ($resource) { $resource.Dispose() }
            }
        }
    }
    $reader=New-Object IO.StringReader('short')
    # ReadLine requires StreamReader; use an in-memory byte stream for bounded protocol tests.
    $memory=New-Object IO.MemoryStream(,[Text.Encoding]::UTF8.GetBytes("hello`n"))
    $streamReader=New-Object IO.StreamReader($memory)
    Check ([RCloneManagerVss.PipeFactory]::ReadLine($streamReader,10,1000) -ceq 'hello') 'bounded protocol line'
    $streamReader.Dispose(); $reader.Dispose()
    $memory=New-Object IO.MemoryStream(,[Text.Encoding]::UTF8.GetBytes("oversized`n"))
    $streamReader=New-Object IO.StreamReader($memory)
    Reject {[RCloneManagerVss.PipeFactory]::ReadLine($streamReader,3,1000)} 'oversized protocol rejected'
    $streamReader.Dispose()
    foreach ($file in Get-ChildItem -LiteralPath $PSScriptRoot -File | Where-Object {$_.Extension -in @('.ps1','.psm1')}) {
        $tokens=$null; $errors=$null
        $null=[Management.Automation.Language.Parser]::ParseFile($file.FullName,[ref]$tokens,[ref]$errors)
        Check ($errors.Count -eq 0) ('parser ' + $file.Name)
    }
}
finally {Remove-Item -LiteralPath $root -Recurse -Force}
Write-Host ('PASS: '+$script:passed+' VSS helper policy checks.')
