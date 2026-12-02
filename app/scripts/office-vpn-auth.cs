using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Security.Principal;
using System.Text;
using System.Threading;
using Windows.Foundation;
using Windows.Security.Credentials.UI;

namespace TcfConnect
{
    // Runs only in the short-lived native helper. Windows credentials never
    // cross stdin/stdout, Electron IPC, application settings or the renderer.
    public static class OfficeVpnAuth
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct UiInfo
        {
            public int Size;
            public IntPtr Parent;
            public string Message, Caption;
            public IntPtr Banner;
        }
        [DllImport("credui.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        private static extern uint CredUIPromptForWindowsCredentialsW(ref UiInfo info, uint error,
            ref uint package, IntPtr input, uint inputSize, out IntPtr output, out uint outputSize, IntPtr save, uint flags);
        [DllImport("credui.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        private static extern bool CredPackAuthenticationBufferW(uint flags, string user, string password, IntPtr buffer, ref uint size);
        [DllImport("credui.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        private static extern bool CredUnPackAuthenticationBufferW(uint flags, IntPtr buffer, uint size,
            StringBuilder user, ref uint userSize, StringBuilder domain, ref uint domainSize, IntPtr password, ref uint passwordSize);
        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        private static extern bool LogonUserW(string user, string domain, IntPtr password, int type, int provider, out IntPtr token);
        [DllImport("kernel32.dll", ExactSpelling = true)]
        private static extern bool CloseHandle(IntPtr handle);

        private static void Clear(IntPtr memory, uint bytes)
        { if (memory != IntPtr.Zero) for (uint i = 0; i < bytes; i++) Marshal.WriteByte(memory, (int)i, 0); }

        [ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
        private interface IUserConsentVerifierInterop
        {
            IntPtr RequestVerificationForWindowAsync(IntPtr window, [MarshalAs(UnmanagedType.HString)] string message, ref Guid iid);
        }

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr window);

        // Only the helper waits. The app stays responsive while Windows owns the PIN UI.
        private static T AwaitResult<T>(IAsyncOperation<T> operation, int timeoutMs)
        {
            var elapsed = Stopwatch.StartNew();
            try
            {
                while (operation.Status == AsyncStatus.Started)
                {
                    if (elapsed.ElapsedMilliseconds >= timeoutMs) { operation.Cancel(); throw new TimeoutException(); }
                    Thread.Sleep(80);
                }
                if (operation.Status == AsyncStatus.Canceled) throw new OperationCanceledException();
                return operation.GetResults();
            }
            finally { if (operation.Status != AsyncStatus.Started) operation.Close(); }
        }

        private static UserConsentVerificationResult PromptHello(IUserConsentVerifierInterop verifier, IntPtr owner)
        {
            // Windows SDK IID for IAsyncOperation<UserConsentVerificationResult>.
            var iid = new Guid("fd596ffd-2318-558f-9dbe-d21df43764a5");
            var raw = verifier.RequestVerificationForWindowAsync(owner, "Confirm your identity to connect TCF VPN.", ref iid);
            if (raw == IntPtr.Zero) throw new InvalidOperationException();
            try { return AwaitResult((IAsyncOperation<UserConsentVerificationResult>)Marshal.GetObjectForIUnknown(raw), 120000); }
            finally { Marshal.Release(raw); }
        }

        internal static int ChooseVerification(UserConsentVerifierAvailability availability, Func<UserConsentVerificationResult> hello, Func<int> password)
        {
            if (availability == UserConsentVerifierAvailability.DeviceBusy) return -7;
            if (availability == UserConsentVerifierAvailability.DeviceNotPresent || availability == UserConsentVerifierAvailability.NotConfiguredForUser ||
                availability == UserConsentVerifierAvailability.DisabledByPolicy) return password();
            if (availability != UserConsentVerifierAvailability.Available) return -5;
            switch (hello())
            {
                case UserConsentVerificationResult.Verified: return 0;
                case UserConsentVerificationResult.Canceled: return -3;
                case UserConsentVerificationResult.DeviceBusy: return -7;
                case UserConsentVerificationResult.RetriesExhausted: return -6;
                default: return -5;
            }
        }

        public static int Verify(IntPtr owner)
        {
            if (!IsWindow(owner)) return -5;
            try
            {
                var availability = AwaitResult(UserConsentVerifier.CheckAvailabilityAsync(), 10000);
                // Older Windows versions can have Hello but lack the desktop interop interface.
                var password = new Func<int>(() => VerifyPassword(owner));
                if (availability != UserConsentVerifierAvailability.Available)
                    return ChooseVerification(availability, null, password);
                var verifier = WindowsRuntimeMarshal.GetActivationFactory(typeof(UserConsentVerifier)) as IUserConsentVerifierInterop;
                if (verifier == null) return password();
                return ChooseVerification(availability, () => PromptHello(verifier, owner), password);
            }
            catch (OperationCanceledException) { return -3; }
            catch { return -5; }
        }

        private static int VerifyPassword(IntPtr owner)
        {
            IntPtr input = IntPtr.Zero, output = IntPtr.Zero, password = IntPtr.Zero, token = IntPtr.Zero;
            uint inputSize = 0, outputSize = 0, passwordBytes = 0;
            try
            {
                using (var current = WindowsIdentity.GetCurrent())
                {
                    CredPackAuthenticationBufferW(0, current.Name, "", IntPtr.Zero, ref inputSize);
                    if (inputSize == 0 || inputSize > 65536) return -5;
                    input = Marshal.AllocCoTaskMem((int)inputSize);
                    if (!CredPackAuthenticationBufferW(0, current.Name, "", input, ref inputSize)) return -5;
                    var info = new UiInfo { Size = Marshal.SizeOf(typeof(UiInfo)), Parent = owner, Caption = "TCF Connect - Connect TCF VPN",
                        Message = "Windows Hello is unavailable. Confirm your Windows account password to connect TCF VPN." };
                    uint package = 0;
                    // Native Windows secure desktop, current account, no Save checkbox.
                    uint result = CredUIPromptForWindowsCredentialsW(ref info, 0, ref package, input, inputSize,
                        out output, out outputSize, IntPtr.Zero, 0x1200);
                    if (result == 1223) return -3;
                    if (result != 0) return -5;
                    uint userSize = 0, domainSize = 0, passwordSize = 0;
                    CredUnPackAuthenticationBufferW(1, output, outputSize, null, ref userSize, null, ref domainSize, IntPtr.Zero, ref passwordSize);
                    if (userSize > 4096 || domainSize > 4096 || passwordSize < 2 || passwordSize > 4096) return -4;
                    var user = new StringBuilder((int)Math.Max(userSize, 1));
                    var domain = new StringBuilder((int)Math.Max(domainSize, 1));
                    passwordBytes = passwordSize * 2;
                    password = Marshal.AllocCoTaskMem((int)passwordBytes);
                    if (!CredUnPackAuthenticationBufferW(1, output, outputSize, user, ref userSize, domain, ref domainSize, password, ref passwordSize)) return -4;
                    string account = user.ToString(), authority = domain.ToString();
                    int slash = account.IndexOf('\\');
                    if (slash >= 0) { authority = account.Substring(0, slash); account = account.Substring(slash + 1); }
                    if (account.Contains("@") && String.IsNullOrEmpty(authority)) authority = null;
                    else if (String.IsNullOrEmpty(authority)) authority = ".";
                    // Interactive logon also supports cached domain logon while off-site.
                    if (!LogonUserW(account, authority, password, 2, 0, out token)) return -4;
                    using (var verified = new WindowsIdentity(token))
                        return current.User != null && current.User.Equals(verified.User) ? 0 : -4;
                }
            }
            catch { return -5; }
            finally
            {
                if (token != IntPtr.Zero) CloseHandle(token);
                Clear(password, passwordBytes); if (password != IntPtr.Zero) Marshal.FreeCoTaskMem(password);
                Clear(output, outputSize); if (output != IntPtr.Zero) Marshal.FreeCoTaskMem(output);
                Clear(input, inputSize); if (input != IntPtr.Zero) Marshal.FreeCoTaskMem(input);
            }
        }
    }
}
