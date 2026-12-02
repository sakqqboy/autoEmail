function Start-ConsoleLimitedReceiver {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

// A boot task registered as Limited can still start with administrator rights
// on some Windows accounts. Run only this account's fixed receiver with a
// normal-user token. Keep the boot task alive until its receiver exits.
public static class TcfLimitedReceiver {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct StartupInfo {
        public uint size;
        public string reserved, desktop, title;
        public uint x, y, width, height, columns, rows, fill, flags;
        public ushort show, reservedCount;
        public IntPtr reservedBytes, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo {
        public IntPtr process, thread;
        public uint processId, threadId;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct MandatoryLabel { public IntPtr sid; public uint attributes; }

    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool SaferCreateLevel(uint scope, uint level, uint flags, out IntPtr handle, IntPtr reserved);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool SaferComputeTokenFromLevel(IntPtr level, IntPtr current, out IntPtr token, uint flags, IntPtr reserved);
    [DllImport("advapi32.dll")]
    static extern bool SaferCloseLevel(IntPtr level);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool SetTokenInformation(IntPtr token, int type, ref MandatoryLabel label, int length);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcessAsUserW(IntPtr token, string app, StringBuilder command,
        IntPtr processSecurity, IntPtr threadSecurity, bool inherit, uint flags, IntPtr environment,
        string cwd, ref StartupInfo startup, out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr handle, out int code);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    static void Check(bool result, string operation) {
        if (!result) throw new Win32Exception(Marshal.GetLastWin32Error(), operation);
    }

    public static int Run() {
        string root = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "Programs", "TCF Connect Data Service Console");
        string runtime = Path.Combine(root, "runtime", "node.exe");
        string receiver = Path.Combine(root, "src", "console-update-host.mjs");
        IntPtr level;
        Check(SaferCreateLevel(1, 0x20000, 1, out level, IntPtr.Zero), "Open normal-user level");
        try {
            IntPtr token;
            Check(SaferComputeTokenFromLevel(level, IntPtr.Zero, out token, 0, IntPtr.Zero), "Restrict receiver token");
            try {
                using (var reduced = new WindowsIdentity(token))
                using (var current = WindowsIdentity.GetCurrent()) {
                    if (!reduced.User.Equals(current.User) || new WindowsPrincipal(reduced).IsInRole(WindowsBuiltInRole.Administrator))
                        throw new InvalidOperationException("A normal-user token for the installation account is required.");
                }
                var medium = new SecurityIdentifier("S-1-16-8192");
                var bytes = new byte[medium.BinaryLength];
                medium.GetBinaryForm(bytes, 0);
                var pinned = GCHandle.Alloc(bytes, GCHandleType.Pinned);
                try {
                    var label = new MandatoryLabel { sid = pinned.AddrOfPinnedObject(), attributes = 0x20 };
                    Check(SetTokenInformation(token, 25, ref label, Marshal.SizeOf(typeof(MandatoryLabel)) + bytes.Length), "Set medium integrity");
                } finally { pinned.Free(); }
                var startup = new StartupInfo { size = (uint)Marshal.SizeOf(typeof(StartupInfo)) };
                var command = new StringBuilder("\"" + runtime + "\" --no-warnings \"" + receiver + "\"");
                ProcessInfo child;
                Check(CreateProcessAsUserW(token, runtime, command, IntPtr.Zero, IntPtr.Zero, false, 0x08000000,
                    IntPtr.Zero, root, ref startup, out child), "Start normal-user receiver");
                CloseHandle(child.thread);
                try {
                    Check(WaitForSingleObject(child.process, UInt32.MaxValue) == 0, "Wait for receiver");
                    int code;
                    Check(GetExitCodeProcess(child.process, out code), "Read receiver exit code");
                    return code;
                } finally { CloseHandle(child.process); }
            } finally { CloseHandle(token); }
        } finally { SaferCloseLevel(level); }
    }
}
'@
    return [TcfLimitedReceiver]::Run()
}
