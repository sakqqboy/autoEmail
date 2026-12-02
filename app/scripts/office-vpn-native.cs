using System;
using System.Runtime.InteropServices;
using System.Threading;

namespace TcfConnect
{
    // Loaded only by the fixed-profile PowerShell helper. Windows returns an
    // opaque saved-password handle, never a plaintext password, from this API.
    public static class OfficeVpnNative
    {
        internal const string Entry = "TCF VPN";
        internal const int MissingCredentials = -2;

        // ras.h uses pshpack4.h, including on 64-bit Windows.
        [StructLayout(LayoutKind.Sequential, Pack = 4, CharSet = CharSet.Unicode)]
        internal struct Credentials
        {
            internal uint Size, Mask;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] internal string UserName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] internal string PasswordHandle;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 16)] internal string Domain;
        }

        [StructLayout(LayoutKind.Sequential, Pack = 4, CharSet = CharSet.Unicode)]
        internal struct DialParameters
        {
            internal uint Size;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] internal string EntryName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 129)] internal string PhoneNumber;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 129)] internal string CallbackNumber;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] internal string UserName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] internal string PasswordHandle;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 16)] internal string Domain;
            internal uint SubEntry;
            internal UIntPtr CallbackId;
            internal uint InterfaceIndex;
            internal IntPtr EncryptedPassword;
        }

        [UnmanagedFunctionPointer(CallingConvention.Winapi)]
        internal delegate void Notification(uint message, uint state, uint error);

        internal interface IRas
        {
            uint GetCredentials(string phonebook, string entry, ref Credentials credentials);
            uint Dial(string phonebook, ref DialParameters parameters, Notification callback, out IntPtr connection);
            void HangUp(IntPtr connection);
        }

        private sealed class WindowsRas : IRas
        {
            [DllImport("rasapi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
            private static extern uint RasGetCredentialsW(string phonebook, string entry, ref Credentials credentials);
            [DllImport("rasapi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
            private static extern uint RasDialW(IntPtr extensions, string phonebook, ref DialParameters parameters,
                uint notifierType, Notification notifier, out IntPtr connection);
            [DllImport("rasapi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
            private static extern uint RasHangUpW(IntPtr connection);

            public uint GetCredentials(string phonebook, string entry, ref Credentials credentials)
            { return RasGetCredentialsW(phonebook, entry, ref credentials); }
            public uint Dial(string phonebook, ref DialParameters parameters, Notification callback, out IntPtr connection)
            { return RasDialW(IntPtr.Zero, phonebook, ref parameters, 0, callback, out connection); }
            public void HangUp(IntPtr connection) { RasHangUpW(connection); }
        }

        // One attempt per short-lived helper process, serialized by its mutex.
        // Keep the callback rooted until process exit, including delayed native
        // cancellation notifications after a timeout. It captures no credentials.
        private static Notification notificationRoot;

        [DllImport("rasapi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        private static extern uint RasSetCredentialsW(string phonebook, string entry, ref Credentials credentials, bool remove);

        public static void Remember(string phonebook, string username, string password)
        {
            var parts = username.Split('\\');
            var credentials = new Credentials {
                Size = (uint)Marshal.SizeOf(typeof(Credentials)), Mask = 7,
                Domain = parts.Length == 2 ? parts[0] : "", UserName = parts[parts.Length - 1], PasswordHandle = password
            };
            if (parts.Length > 2 || credentials.Domain.Length > 15 || credentials.UserName.Length == 0 ||
                credentials.UserName.Length > 256 || String.IsNullOrEmpty(password) || password.Length > 256)
                throw new ArgumentException("Invalid VPN credentials.");
            try {
                uint code = RasSetCredentialsW(phonebook, Entry, ref credentials, false);
                if (code != 0) throw new InvalidOperationException("Windows could not save the VPN credentials.");
            } finally { credentials.PasswordHandle = null; }
        }

        public static int Connect(string phonebook, IntPtr owner, Func<bool> outsideOffice)
        { return ConnectVerified(phonebook, null, () => OfficeVpnAuth.Verify(owner), new WindowsRas(), 125000, null, outsideOffice); }

        public static int ConnectRemembered(string phonebook)
        { return Connect(phonebook, new WindowsRas(), 125000); }

        public static int ConnectConfigured(string phonebook, string username, string vpnPassword, IntPtr owner, Func<bool> outsideOffice)
        { return ConnectVerified(phonebook, username, () => OfficeVpnAuth.Verify(owner), new WindowsRas(), 125000, vpnPassword, outsideOffice); }

        internal static int ConnectVerified(string phonebook, string username, Func<int> verify, IRas native, int timeoutMs, string vpnPassword = null, Func<bool> outsideOffice = null)
        {
            int result = verify();
            if (result != 0) return result;
            if (outsideOffice != null && !outsideOffice()) return -8;
            return Connect(phonebook, native, timeoutMs, username, vpnPassword);
        }

        internal static int Connect(string phonebook, IRas native, int timeoutMs, string username = null, string vpnPassword = null)
        {
            if (String.IsNullOrWhiteSpace(phonebook)) throw new ArgumentException("An explicit phonebook is required.");
            var credentials = new Credentials { Size = (uint)Marshal.SizeOf(typeof(Credentials)), Mask = 7 };
            var parameters = new DialParameters { Size = (uint)Marshal.SizeOf(typeof(DialParameters)), EntryName = Entry };
            IntPtr connection = IntPtr.Zero;
            int result = -1;
            try
            {
                if (username == null)
                {
                    uint readCode = native.GetCredentials(phonebook, Entry, ref credentials);
                    if (readCode != 0) return (int)readCode;
                    if ((credentials.Mask & 3) != 3 || String.IsNullOrWhiteSpace(credentials.UserName) ||
                        String.IsNullOrEmpty(credentials.PasswordHandle)) return MissingCredentials;
                    parameters.UserName = credentials.UserName;
                    parameters.PasswordHandle = credentials.PasswordHandle;
                    parameters.Domain = (credentials.Mask & 4) != 0 ? credentials.Domain : "";
                }
                else
                {
                    if (String.IsNullOrWhiteSpace(username) || username.Length > 256) return MissingCredentials;
                    parameters.UserName = username;
                    parameters.Domain = "";
                    int slash = username.IndexOf('\\');
                    if (slash >= 0) { parameters.Domain = username.Substring(0, slash); parameters.UserName = username.Substring(slash + 1); }
                    if (parameters.Domain.Length > 15) return MissingCredentials;
                    if (String.IsNullOrEmpty(vpnPassword) || vpnPassword.Length > 256) return MissingCredentials;
                    parameters.PasswordHandle = vpnPassword;
                }
                // Empty phone/callback fields preserve the validated profile's server.
                var completed = new ManualResetEventSlim(false);
                int callbackResult = -1;
                notificationRoot = delegate(uint message, uint state, uint error)
                {
                    if (error == 0 && state != 0x2000 && state != 0x2001) return;
                    callbackResult = error != 0 ? (int)error : state == 0x2000 ? 0 : 628;
                    completed.Set();
                };
                uint dialCode = native.Dial(phonebook, ref parameters, notificationRoot, out connection);
                if (dialCode != 0) result = (int)dialCode;
                else result = completed.Wait(timeoutMs) ? callbackResult : -1;
                return result;
            }
            finally
            {
                credentials.UserName = credentials.PasswordHandle = credentials.Domain = null;
                parameters.UserName = parameters.PasswordHandle = parameters.Domain = null;
                // Release only this failed/timed-out attempt; successful VPN stays up.
                if (result != 0 && connection != IntPtr.Zero) native.HangUp(connection);
            }
        }
    }
}
