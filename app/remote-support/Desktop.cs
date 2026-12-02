using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Windows.Forms;

namespace TcfSupport {
    internal sealed class Desktop {
        [DllImport("user32.dll")] internal static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] private static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
        [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr handle);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetUserObjectInformation(IntPtr handle, int index, System.Text.StringBuilder name, int bytes, out int required);
        [DllImport("user32.dll")] private static extern uint SendInput(uint count, INPUT[] inputs, int size);
        [DllImport("user32.dll")] private static extern uint MapVirtualKey(uint key, uint mode);
        [DllImport("wtsapi32.dll", CharSet = CharSet.Unicode)] private static extern bool WTSQuerySessionInformation(
            IntPtr server, int session, int infoClass, out IntPtr result, out int bytes);
        [DllImport("wtsapi32.dll")] private static extern void WTSFreeMemory(IntPtr buffer);

        [StructLayout(LayoutKind.Sequential)]
        struct MOUSE { public int x, y; public uint data, flags, time; public UIntPtr extra; }
        [StructLayout(LayoutKind.Sequential)]
        struct KEY { public ushort vk, scan; public uint flags, time; public UIntPtr extra; }
        [StructLayout(LayoutKind.Explicit)]
        struct BODY { [FieldOffset(0)] public MOUSE mouse; [FieldOffset(0)] public KEY key; }
        [StructLayout(LayoutKind.Sequential)]
        struct INPUT { public uint type; public BODY body; }

        readonly HashSet<int> keys = new HashSet<int>();
        readonly HashSet<string> buttons = new HashSet<string>();
        static readonly ImageCodecInfo jpeg = ImageCodecInfo.GetImageEncoders().First(x => x.MimeType == "image/jpeg");

        internal static void CheckAccount() {
            using (var identity = WindowsIdentity.GetCurrent()) {
                if (identity.IsSystem || new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
                    throw new InvalidOperationException("กรุณาเปิด TCF Connect ด้วยสิทธิ์ Windows ปกติ");
            }
        }
        internal static void CheckScreen() {
            // WTS_CURRENT_SESSION / WTSConnectState. A disconnected RDP session can still have an input desktop.
            IntPtr info;
            int bytes;
            if (!WTSQuerySessionInformation(IntPtr.Zero, -1, 8, out info, out bytes))
                throw new InvalidOperationException("ไม่สามารถตรวจสอบเซสชัน Windows ได้");
            try {
                if (bytes < 4 || Marshal.ReadInt32(info) != 0)
                    throw new InvalidOperationException("ผู้ใช้ไม่ได้ใช้งานเซสชัน Windows นี้แล้ว");
            } finally { WTSFreeMemory(info); }
            var handle = OpenInputDesktop(0, false, 1);
            try {
                var name = new System.Text.StringBuilder(256);
                int size;
                if (handle == IntPtr.Zero || !GetUserObjectInformation(handle, 2, name, 512, out size) ||
                    !String.Equals(name.ToString(), "Default", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("การเชื่อมต่อสิ้นสุดเมื่อ Windows ล็อกหรือสลับหน้าจอที่ได้รับการป้องกัน");
            } finally { if (handle != IntPtr.Zero) CloseDesktop(handle); }
        }
        internal static byte[] Capture() {
            CheckScreen();
            var bounds = Screen.PrimaryScreen.Bounds;
            double scale = Math.Min(1, Math.Min(1440d / bounds.Width, 900d / bounds.Height));
            using (var source = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb))
            using (var g = Graphics.FromImage(source)) {
                g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
                var cursor = Cursor.Position;
                cursor.Offset(-bounds.Left, -bounds.Top);
                Cursors.Default.Draw(g, new Rectangle(cursor, Cursors.Default.Size));
                using (var scaled = new Bitmap(source, Math.Max(1, (int)(bounds.Width * scale)), Math.Max(1, (int)(bounds.Height * scale))))
                using (var stream = new MemoryStream())
                using (var options = new EncoderParameters(1)) {
                    options.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 55L);
                    scaled.Save(stream, jpeg, options);
                    CheckScreen();
                    return stream.ToArray();
                }
            }
        }
        static void Send(INPUT input) {
            if (SendInput(1, new[] { input }, Marshal.SizeOf(typeof(INPUT))) != 1)
                throw new InvalidOperationException("Windows ไม่อนุญาตให้ควบคุมหน้าต่างนี้");
        }
        static void Mouse(uint flags, int x = 0, int y = 0, int data = 0) {
            Send(new INPUT { body = new BODY { mouse = new MOUSE { flags = flags, x = x, y = y, data = unchecked((uint)data) } } });
        }
        static void Key(int vk, bool down) {
            bool extended = (vk >= 0x21 && vk <= 0x2e) || vk == 0x5b || vk == 0x5c || vk == 0x6f || vk == 0xa3 || vk == 0xa5;
            Send(new INPUT { type = 1, body = new BODY { key = new KEY { vk = (ushort)vk, scan = (ushort)MapVirtualKey((uint)vk, 0),
                flags = (down ? 0u : 2u) | (extended ? 1u : 0u) } } });
        }
        static uint ButtonFlag(string button, bool down) {
            if (button == "left") return down ? 2u : 4u;
            if (button == "right") return down ? 8u : 16u;
            if (button == "middle") return down ? 32u : 64u;
            throw new InvalidDataException("Invalid mouse button.");
        }
        internal void Apply(Dictionary<string, object> input) {
            CheckScreen();
            string kind = (string)input["kind"];
            if (kind == "release") { Release(); return; }
            if (kind == "key") {
                int vk = (int)input["key"];
                bool down = (bool)input["down"];
                if (vk < 8 || vk > 254 || (!down && !keys.Contains(vk))) return;
                Key(vk, down);
                if (down) keys.Add(vk); else keys.Remove(vk);
                return;
            }
            int x = (int)input["x"], y = (int)input["y"];
            if (x < 0 || y < 0 || x > 65535 || y > 65535) throw new InvalidDataException("Invalid screen position.");
            Mouse(0x8001, x, y);
            if (kind == "wheel") Mouse(0x0800, data: (int)input["delta"]);
            if (kind == "button") {
                string button = (string)input["button"];
                bool down = (bool)input["down"];
                if (!down && !buttons.Contains(button)) return;
                Mouse(ButtonFlag(button, down));
                if (down) buttons.Add(button); else buttons.Remove(button);
            }
        }
        internal void Release() {
            foreach (var key in keys) try { Key(key, false); } catch (InvalidOperationException) {}
            foreach (var button in buttons) try { Mouse(ButtonFlag(button, false)); } catch (InvalidOperationException) {}
            keys.Clear();
            buttons.Clear();
        }
    }
}

