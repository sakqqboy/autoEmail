param([Parameter(Mandatory=$true)][int]$FixtureProcessId,[Parameter(Mandatory=$true)][string]$ExpectedExecutable,[switch]$DenyRead,[switch]$DenySynchronize)
$ErrorActionPreference='Stop'
# Test-only: restrict a disposable child owned by this fixture. Never used by an installer.
$fixtureProcess=Get-Process -Id $FixtureProcessId -ErrorAction Stop
if($fixtureProcess.Path -ine $ExpectedExecutable){throw 'Unexpected fixture executable.'}
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
public static class FixtureProcessAccess {
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint rights, bool inherit, int pid);
    [DllImport("advapi32.dll", SetLastError=true)] static extern bool GetKernelObjectSecurity(IntPtr handle, uint info, byte[] buffer, uint size, out uint needed);
    [DllImport("advapi32.dll", SetLastError=true)] static extern bool SetKernelObjectSecurity(IntPtr handle, uint info, byte[] buffer);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    public static void Restrict(int pid, bool denyRead, bool denySynchronize) {
        var handle=OpenProcess(0x00060000, false, pid); // READ_CONTROL | WRITE_DAC on fixture only.
        if(handle==IntPtr.Zero) throw new Win32Exception();
        try {
            uint size; GetKernelObjectSecurity(handle,4,null,0,out size);
            var bytes=new byte[size];
            if(!GetKernelObjectSecurity(handle,4,bytes,size,out size)) throw new Win32Exception();
            var descriptor=new RawSecurityDescriptor(bytes,0);
            var everyone=new SecurityIdentifier(WellKnownSidType.WorldSid,null);
            int denied=denyRead?0x00101401:denySynchronize?0x00100401:0x00000401;
            descriptor.DiscretionaryAcl.InsertAce(0,new CommonAce(AceFlags.None,AceQualifier.AccessDenied,denied,everyone,false,null));
            bytes=new byte[descriptor.BinaryLength]; descriptor.GetBinaryForm(bytes,0);
            if(!SetKernelObjectSecurity(handle,4,bytes)) throw new Win32Exception();
        } finally { CloseHandle(handle); }
    }
}
'@
[FixtureProcessAccess]::Restrict($FixtureProcessId,$DenyRead.IsPresent,$DenySynchronize.IsPresent)
