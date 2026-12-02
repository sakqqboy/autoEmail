using System;
using System.Runtime.InteropServices;
using Windows.Security.Credentials.UI;
using N = TcfConnect.OfficeVpnNative;

namespace TcfConnect
{
    public static class OfficeVpnNativeTests
    {
        private static int checks;
        private static void Check(bool value, string message)
        { checks++; if (!value) throw new Exception(message); }

        private sealed class FakeRas : N.IRas
        {
            internal uint Mask = 7, ReadCode, DialCode, Error, State = 0x2000;
            internal bool Notify = true, ReturnHandle = true;
            internal string User = "fixture-vpn-user", Handle = "opaque-saved-password-reference";
            internal int Dials, HangUps, Reads;
            internal string ExpectedBook = @"C:\fixture-user\rasphone.pbk";
            public uint GetCredentials(string phonebook, string entry, ref N.Credentials value)
            {
                Reads++;
                Check(phonebook == ExpectedBook && entry == "TCF VPN", "Credentials must use the explicit fixed profile");
                Check(value.Mask == 7, "Retrieve username, password handle and domain only; never PSK/default credentials");
                value.Mask = Mask; value.UserName = User; value.PasswordHandle = Handle; value.Domain = "FIXTURE";
                return ReadCode;
            }
            public uint Dial(string phonebook, ref N.DialParameters value, N.Notification callback, out IntPtr connection)
            {
                Dials++;
                Check(phonebook == ExpectedBook && value.EntryName == "TCF VPN", "Dial must use the same explicit phonebook and profile");
                Check(value.UserName == User && value.PasswordHandle == Handle, "Forward the saved username and opaque handle unchanged");
                Check(value.Domain == ((Mask & 4) != 0 ? "FIXTURE" : ""), "Use the saved domain only when present");
                Check(String.IsNullOrEmpty(value.PhoneNumber) && String.IsNullOrEmpty(value.CallbackNumber), "Do not override the validated server");
                Check(value.EncryptedPassword == IntPtr.Zero && value.InterfaceIndex == 0, "Do not replace credentials or routing");
                connection = ReturnHandle ? new IntPtr(73) : IntPtr.Zero;
                if (Notify) { callback(0, 5, 0); callback(0, State, Error); }
                return DialCode;
            }
            public void HangUp(IntPtr connection)
            { Check(connection == new IntPtr(73), "Only release the handle of this attempt"); HangUps++; }
        }

        private static int Run(FakeRas native) { return N.Connect(native.ExpectedBook, native, 1); }
        public static string Run()
        {
            checks = 0;
            Check(Marshal.SizeOf(typeof(N.Credentials)) == 1068, "RASCREDENTIALSW ABI size");
            Check(Marshal.SizeOf(typeof(N.DialParameters)) == (IntPtr.Size == 8 ? 2120 : 2112), "RASDIALPARAMSW ABI size");
            Check(Marshal.OffsetOf(typeof(N.DialParameters), "CallbackId").ToInt32() == 2100, "RAS structures must use pack=4 on x64");
            var native = new FakeRas();
            foreach (UserConsentVerificationResult hello in Enum.GetValues(typeof(UserConsentVerificationResult)))
            {
                native = new FakeRas();
                int result = N.ConnectVerified(native.ExpectedBook, null, () => OfficeVpnAuth.ChooseVerification(
                    UserConsentVerifierAvailability.Available, () => hello, () => { throw new Exception("Unexpected password fallback"); }), native, 1);
                bool verified = hello == UserConsentVerificationResult.Verified;
                Check((result == 0) == verified && native.Dials == (verified ? 1 : 0), "Only verified Hello may dial");
            }
            Check(OfficeVpnAuth.ChooseVerification(UserConsentVerifierAvailability.NotConfiguredForUser, null, () => -4) == -4,
                "Devices without Hello must still verify the Windows account password");
            Check(OfficeVpnAuth.ChooseVerification(UserConsentVerifierAvailability.DeviceBusy, null, null) == -7,
                "Busy Hello does not start a password prompt or dial");
            foreach (int rejected in new int[] { -3, -4, -5, -6, -7 })
            {
                native = new FakeRas();
                Check(N.ConnectVerified(native.ExpectedBook, "staff", () => rejected, native, 1) == rejected && native.Dials == 0,
                    "Cancelled, failed or unavailable Windows verification must never dial");
            }
            native = new FakeRas();
            Check(N.ConnectVerified(native.ExpectedBook, null, () => 0, native, 1) == 0 && native.Dials == 1,
                "Verified Windows identity can connect with the existing saved profile");
            native = new FakeRas();
            Check(N.ConnectVerified(native.ExpectedBook, null, () => 0, native, 1, null, () => false) == -8 && native.Dials == 0,
                "Moving to the office while Hello was open must prevent the dial");
            native = new FakeRas { User = "staff", Handle = "fixture-vpn-secret", Mask = 3 };
            Check(N.ConnectVerified(native.ExpectedBook, "staff", () => 0, native, 1, "fixture-vpn-secret") == 0 && native.Dials == 1 && native.Reads == 0,
                "Configured username uses the organization credential after verification without reading saved passwords");
            native = new FakeRas();
            Check(Run(native) == 0 && native.Dials == 1 && native.HangUps == 0, "Keep a successful connection open");
            native = new FakeRas { Mask = 3, ExpectedBook = @"C:\fixture-all-users\rasphone.pbk" };
            Check(Run(native) == 0 && native.Dials == 1, "Support the selected all-users phonebook without assuming a domain");
            foreach (var mask in new uint[] { 0, 1, 2 })
            {
                native = new FakeRas { Mask = mask };
                Check(Run(native) == -2 && native.Dials == 0, "Missing credentials must never dial with the logon account");
            }
            native = new FakeRas { User = " " };
            Check(Run(native) == -2 && native.Dials == 0, "Reject an empty saved username");
            native = new FakeRas { Handle = "" };
            Check(Run(native) == -2 && native.Dials == 0, "Reject an empty password handle");
            native = new FakeRas { ReadCode = 621 };
            Check(Run(native) == 621 && native.Dials == 0, "Do not dial after a phonebook read failure");
            native = new FakeRas { DialCode = 628, Notify = false };
            Check(Run(native) == 628 && native.Dials == 1 && native.HangUps == 1, "Return immediate RAS failure and release its attempt");
            native = new FakeRas { Error = 691 };
            Check(Run(native) == 691 && native.Dials == 1 && native.HangUps == 1, "Never retry rejected credentials");
            native = new FakeRas { State = 0x2001 };
            Check(Run(native) == 628 && native.HangUps == 1, "A disconnected state is not success");
            native = new FakeRas { Notify = false };
            Check(Run(native) == -1 && native.Dials == 1 && native.HangUps == 1, "Cancel only this attempt on timeout");
            native = new FakeRas { DialCode = 633, Notify = false, ReturnHandle = false };
            Check(Run(native) == 633 && native.HangUps == 0, "Never hang up an absent or unrelated connection");
            return "PASS " + checks + " native RAS assertions; fake transport only, no real VPN changes.";
        }
    }
}
