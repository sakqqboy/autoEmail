param([switch]$Local)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$name = if ($Local) { 'TCF Remote Support Local' } else { 'TCF Remote Support' }
$target = Join-Path (Join-Path $env:LOCALAPPDATA 'Programs') $name
$file = 'TCF Remote Support.exe'
$installed = Join-Path $target $file
$text = "ยินยอมให้ติดตั้ง Remote Desktop สำหรับบัญชี Windows นี้หรือไม่? เมื่อคุณสร้างรหัสและอนุญาต ฝ่ายไอทีจะเห็นหน้าจอและควบคุมเมาส์กับคีย์บอร์ดด้วยสิทธิ์ของคุณ จบการเชื่อมต่อได้ตลอดเวลา"
if (Test-Path -LiteralPath $installed) { $text += " เลือก No เพื่อถอนโปรแกรมรีโมทที่ติดตั้งอยู่" }
$choice = [Windows.Forms.MessageBox]::Show($text, $name, 'YesNo', 'Question', 'Button2')
try {
    if ($choice -ne [Windows.Forms.DialogResult]::Yes) {
        if (Test-Path -LiteralPath $installed) { [IO.File]::Delete($installed) }
        exit 0
    }
    [IO.Directory]::CreateDirectory($target) | Out-Null
    $stage = Join-Path $target ([guid]::NewGuid().ToString('N') + '.tmp')
    try {
        [IO.File]::Copy((Join-Path $PSScriptRoot $file), $stage)
        if ([IO.File]::Exists($installed)) { [IO.File]::Replace($stage, $installed, [NullString]::Value) }
        else { [IO.File]::Move($stage, $installed) }
    } finally { if (Test-Path -LiteralPath $stage) { [IO.File]::Delete($stage) } }
    [Windows.Forms.MessageBox]::Show('ติดตั้งแล้ว เปิดเมนูบัญชีใน TCF Connect แล้วเลือก Remote Desktop', $name, 'OK', 'Information') | Out-Null
} catch {
    [Windows.Forms.MessageBox]::Show(('ติดตั้งหรือถอน Remote Desktop ไม่สำเร็จ กรุณาปิดโปรแกรมรีโมทแล้วลองอีกครั้ง' + [Environment]::NewLine + $_.Exception.Message), $name, 'OK', 'Error') | Out-Null
    exit 1
}

