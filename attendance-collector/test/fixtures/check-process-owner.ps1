$ErrorActionPreference='Stop'
$helper=Join-Path $PSScriptRoot '..\..\scripts\console-patch-windows.ps1'
$source=Get-Content -LiteralPath $helper -Raw
$match=[regex]::Match($source,"(?s)Add-Type -TypeDefinition @'\r?\n(.*?)\r?\n'@")
if(!$match.Success){throw 'Native helper source was not found.'}
Add-Type -TypeDefinition $match.Groups[1].Value
try {
    $null=[TcfConsoleProcessQuery]::Running($PID,(Get-Process -Id $PID).Path,'S-1-0-0')
    throw 'Fixture unexpectedly accepted the wrong owner.'
} catch {
    $failure=$_.Exception
    while($failure.InnerException){$failure=$failure.InnerException}
    if($failure.Message -notmatch 'different Windows account'){throw}
    Write-Output $failure.Message
}
