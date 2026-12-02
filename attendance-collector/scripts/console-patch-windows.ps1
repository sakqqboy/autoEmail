param([ValidateSet('CloseViewers','StartWorker','StartViewer','ProcessState','BootTaskState','StartBootTask')][string]$Action,
      [string]$InstallRoot,[string]$ProfileRoot,[int]$ProcessId,[string]$ExpectedExecutable,
      [ValidateSet('Production','DEV')][string]$TaskEdition)
$ErrorActionPreference='Stop'
if($Action -eq 'ProcessState') {
    if($ProcessId -le 0 -or !$ExpectedExecutable){throw 'A process ID and expected executable are required.'}
    # Query only: no synchronize, terminate, write, debug privilege or elevation.
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
public static class TcfConsoleProcessQuery {
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr handle, out uint code);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool QueryFullProcessImageName(IntPtr handle, uint flags, StringBuilder path, ref uint size);
    [DllImport("advapi32.dll", SetLastError=true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError=true)] static extern bool GetTokenInformation(IntPtr token, int type, IntPtr buffer, uint size, out uint needed);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    static Win32Exception NativeError(int code, string operation) {
        var error=new Win32Exception(code, operation + " failed (Win32 " + code + ": " + new Win32Exception(code).Message + ")");
        error.Data["operation"]=operation;
        return error;
    }
    static bool Exited(IntPtr handle) {
        uint code;
        if(!GetExitCodeProcess(handle,out code)) throw NativeError(Marshal.GetLastWin32Error(),"GetExitCodeProcess");
        // 259 is conservatively treated as alive, even if a program uses it as
        // its exit code. The bounded handoff then refuses an unconfirmed exit.
        return code!=259;
    }
    public static bool Running(int pid, string expected, string expectedOwner) {
        IntPtr handle=OpenProcess(0x00001000, false, pid);
        if(handle==IntPtr.Zero) {
            int code=Marshal.GetLastWin32Error();
            if(code==87) return false; // PID does not exist.
            throw NativeError(code,"OpenProcess(query-only)");
        }
        try {
            if(Exited(handle)) return false;
            uint size=32768; var image=new StringBuilder((int)size);
            if(!QueryFullProcessImageName(handle, 0, image, ref size)) {
                int code=Marshal.GetLastWin32Error();
                if(Exited(handle)) return false;
                throw NativeError(code,"QueryFullProcessImageName");
            }
            if(!String.Equals(Path.GetFullPath(image.ToString()), Path.GetFullPath(expected), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Process executable does not match the console installation");
            IntPtr token;
            if(!OpenProcessToken(handle,8,out token)) {
                int code=Marshal.GetLastWin32Error();
                if(Exited(handle)) return false;
                throw NativeError(code,"OpenProcessToken(query-only)");
            }
            try {
                uint needed; GetTokenInformation(token,1,IntPtr.Zero,0,out needed);
                if(needed==0) throw NativeError(Marshal.GetLastWin32Error(),"GetTokenInformation(size)");
                IntPtr buffer=Marshal.AllocHGlobal((int)needed);
                try {
                    if(!GetTokenInformation(token,1,buffer,needed,out needed)) throw NativeError(Marshal.GetLastWin32Error(),"GetTokenInformation(user)");
                    string owner=new SecurityIdentifier(Marshal.ReadIntPtr(buffer)).Value;
                    if(!String.Equals(owner,expectedOwner,StringComparison.Ordinal)) throw new InvalidOperationException("Data Service runs as a different Windows account. Use its installation account.");
                } finally { Marshal.FreeHGlobal(buffer); }
            } finally { CloseHandle(token); }
            return !Exited(handle);
        } finally { CloseHandle(handle); }
    }
}
'@
    $callerSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $result=@{pid=$ProcessId;queryAccess='PROCESS_QUERY_LIMITED_INFORMATION';callerSid=$callerSid;callerSession=[Diagnostics.Process]::GetCurrentProcess().SessionId}
    try { $result.running=[TcfConsoleProcessQuery]::Running($ProcessId,$ExpectedExecutable,$callerSid) }
    catch {
        $failure=$_.Exception
        while($failure.InnerException){$failure=$failure.InnerException}
        $nativeCode=if($failure -is [ComponentModel.Win32Exception]){$failure.NativeErrorCode}else{$null}
        $result.error=@{nativeCode=$nativeCode;operation=$failure.Data['operation'];message=$failure.Message}
    }
    $result | ConvertTo-Json -Depth 4 -Compress
    exit 0
}
if(!$InstallRoot -or !$ProfileRoot){throw 'Installation and profile paths are required.'}
if ($Action -in @('BootTaskState','StartBootTask')) {
    if (!$TaskEdition) { throw 'An installed console edition is required.' }
    . (Join-Path $PSScriptRoot 'console-startup.ps1')
    $plan = New-ConsoleBootPlan $InstallRoot $ProfileRoot $TaskEdition
    Import-Module (Join-Path $PSHOME 'Modules\ScheduledTasks\ScheduledTasks.psd1') -ErrorAction Stop
    $task = Get-ScheduledTask -TaskPath '\' -ErrorAction Stop | Where-Object TaskName -eq $plan.Name
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    $admin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($task) { Assert-ConsolePatchBootTask $task $plan $identity }
    if ($Action -eq 'StartBootTask') {
        if (!$admin -or !$task -or $task.State -ne 'Ready') {
            throw 'The verified Data Service startup task is not ready to start.'
        }
        Start-ScheduledTask -InputObject $task -ErrorAction Stop
    }
    @{state=if($task){[string]$task.State}else{$null};callerAdministrator=$admin} | ConvertTo-Json -Compress
    exit 0
}
foreach($module in @('Microsoft.PowerShell.Utility','Microsoft.PowerShell.Management','CimCmdlets')) {
    Import-Module (Join-Path $PSHOME ('Modules\'+$module+'\'+$module+'.psd1')) -ErrorAction Stop
}
$shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$launcher=Join-Path $InstallRoot 'Start Data Service.ps1'
if($Action -eq 'CloseViewers') {
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $oldPattern='(?i)-File\s+"'+[regex]::Escape($launcher)+'"\s+-View(?:\s|$)'
    $entry=Join-Path $InstallRoot 'scripts\console-monitor-view.ps1'
    $viewerCommands=foreach($key in @('dashboard','connectivity','equipment')) {
        "& '"+$entry.Replace("'","''")+"' -ProfileRoot '"+$ProfileRoot.Replace("'","''")+"' -ViewerKey '"+$key+"'"
    }
    $closed=0
    foreach($process in (Get-CimInstance Win32_Process -Filter "Name='powershell.exe'")) {
        if($process.ProcessId -eq $PID -or $process.ExecutablePath -ine $shell){continue}
        $match=$process.CommandLine -match $oldPattern
        if(!$match -and $process.CommandLine -match '(?i)-EncodedCommand\s+([A-Za-z0-9+/=]+)') {
            try{$decoded=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($Matches[1]));$match=$decoded -in $viewerCommands}catch{}
        }
        if(!$match){continue}
        $owner=Invoke-CimMethod -InputObject $process -MethodName GetOwnerSid
        if($owner.Sid -ne $sid){continue}
        # Only the exact read-only viewer command in this user's installation.
        # Never terminate a collector, supervisor, or unrelated PowerShell.
        Stop-Process -Id $process.ProcessId -ErrorAction Stop
        Wait-Process -Id $process.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
        $closed++
    }
    @{closed=$closed} | ConvertTo-Json -Compress
} elseif($Action -eq 'StartWorker') {
    $process=Start-Process -FilePath $shell -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$launcher+'"'),'-Background','-ProfileRoot',('"'+$ProfileRoot+'"')) -WorkingDirectory (Split-Path $InstallRoot -Parent) -WindowStyle Hidden -PassThru
    @{pid=$process.Id} | ConvertTo-Json -Compress
} else {
    $process=Start-Process -FilePath $shell -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"'+$launcher+'"'),'-View','-ProfileRoot',('"'+$ProfileRoot+'"')) -WorkingDirectory (Split-Path $InstallRoot -Parent) -WindowStyle Normal -PassThru
    @{pid=$process.Id} | ConvertTo-Json -Compress
}
