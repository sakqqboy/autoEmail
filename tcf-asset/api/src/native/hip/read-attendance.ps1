$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$handle=0
$stage='settings'
try {
    if ([IntPtr]::Size -ne 4) { throw 'SDK host architecture' }
    $request=[Console]::ReadLine() | ConvertFrom-Json
    if ($request.ip -notin @('192.168.10.10','127.0.0.1') -or $request.port -lt 1 -or $request.port -gt 65535 -or ($request.ip -eq '192.168.10.10' -and $request.port -ne 5005)) { throw 'Endpoint' }
    $password=[int]$request.commKey
    if ($request.credentialFile) {
        Add-Type -AssemblyName System.Security
        $encrypted=[Convert]::FromBase64String([IO.File]::ReadAllText($request.credentialFile).Trim())
        $plain=[Security.Cryptography.ProtectedData]::Unprotect($encrypted,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
        try {$password=[int][Text.Encoding]::UTF8.GetString($plain)}
        finally {[Array]::Clear($plain,0,$plain.Length)}
    }
    if ($request.machineNumber -lt 1 -or $request.machineNumber -gt 255 -or $password -lt 0) { throw 'Device settings' }
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
public class HipRow { public string deviceUserId; public string recordTime; public int status; public int punch; }
public class HipRead { public bool ok; public bool complete; public int loadResult; public int endResult; public int recordsRead; public List<HipRow> records=new List<HipRow>(); }
public static class HipAttendance {
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] public static extern bool SetDllDirectory(string path);
    [DllImport("FK623Attend.dll",EntryPoint="FK_ConnectNet",CharSet=CharSet.Ansi,ExactSpelling=true)]
    public static extern int Connect(int machine,[MarshalAs(UnmanagedType.VBByRefStr)] ref string ip,int port,int timeout,int protocol,int password,int license);
    [DllImport("FK623Attend.dll",EntryPoint="FK_DisConnect",ExactSpelling=true)] public static extern void Disconnect(int handle);
    [DllImport("FK623Attend.dll",EntryPoint="FK_LoadGeneralLogData",ExactSpelling=true)] public static extern int Load(int handle,int mark);
    [DllImport("FK623Attend.dll",EntryPoint="FK_GetGeneralLogData_StringID",CharSet=CharSet.Ansi,ExactSpelling=true)]
    public static extern int Next(int handle,[MarshalAs(UnmanagedType.AnsiBStr)] ref string id,ref int verify,ref int direction,ref DateTime time);
    public static HipRead Read(int handle) {
        HipRead result=new HipRead(); Stopwatch watch=Stopwatch.StartNew();
        result.loadResult=Load(handle,0);
        if(result.loadResult!=1)return result;
        while(result.records.Count<=250000 && watch.ElapsedMilliseconds<55000) {
            string id="0"; int verify=0,direction=0; DateTime time=DateTime.MinValue;
            result.endResult=Next(handle,ref id,ref verify,ref direction,ref time);
            if(result.endResult==-7){result.complete=true;break;}
            if(result.endResult!=1)break;
            if(id==null||id.Length>128||time.Year<2000||time.Year>2035)break;
            result.records.Add(new HipRow {deviceUserId=id,recordTime=time.ToString("yyyy-MM-ddTHH:mm:ss")+"+07:00",status=verify,punch=direction});
        }
        result.recordsRead=result.records.Count;
        result.ok=result.complete && result.recordsRead<=250000;
        return result;
    }
}
'@
    $sdk=Join-Path $PSScriptRoot 'sdk'
    if (-not [HipAttendance]::SetDllDirectory($sdk)) {throw 'SDK directory'}
    [Environment]::CurrentDirectory=$sdk
    $address=[string]$request.ip
    $stage='connection'
    $handle=[HipAttendance]::Connect([int]$request.machineNumber,[ref]$address,[int]$request.port,5000,0,$password,1261)
    $password=0;$request=$null
    if ($handle -le 0) { throw 'Connection' }
    $stage='attendance-read'
    $result=[HipAttendance]::Read($handle)
    $result | ConvertTo-Json -Depth 5 -Compress
} catch {
    [pscustomobject]@{ok=$false;complete=$false;stage=$stage;sdkResult=$handle} | ConvertTo-Json -Compress
} finally {
    if ($handle -gt 0) {[HipAttendance]::Disconnect($handle)}
    $password=0
}
