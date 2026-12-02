using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace TcfSupport {
    internal sealed class Grant {
        public string token { get; set; }
        public string code { get; set; }
        public string name { get; set; }
        public string url { get; set; }
        public bool host { get; set; }
    }
    internal sealed class HostUpdate {
        public string state { get; set; }
        public string name { get; set; }
        public Dictionary<string,object>[] inputs { get; set; }
    }
    internal sealed class ViewerScreen : PictureBox {
        public ViewerScreen() {
            SetStyle(ControlStyles.Selectable, true);
            TabStop = true;
            SizeMode = PictureBoxSizeMode.Zoom;
            Dock = DockStyle.Fill;
            BackColor = Color.FromArgb(16, 24, 32);
        }
    }
    internal sealed class SupportWindow : Form, IMessageFilter {
        readonly Grant grant;
        readonly TextReader parent;
        readonly Label status = new Label(), invitation = new Label();
        readonly Button allow = new Button(), stop = new Button();
        readonly ViewerScreen screen = new ViewerScreen();
        readonly Desktop desktop = new Desktop();
        readonly HttpClient http;
        readonly CancellationTokenSource lifetime = new CancellationTokenSource();
        readonly JavaScriptSerializer json = new JavaScriptSerializer();
        readonly List<object> pending = new List<object>();
        string state = "waiting", serial = "0";
        bool accepted, ended, lastMove;
        readonly HashSet<Keys> pressed = new HashSet<Keys>();

        internal SupportWindow(Grant grant, TextReader parent) {
            this.grant = grant;
            this.parent = parent;
            var uri = new Uri(grant.url);
            if (uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback))
                throw new InvalidDataException("ต้องเชื่อมต่อผ่าน HTTPS");
            http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = !uri.IsLoopback }) {
                Timeout = TimeSpan.FromSeconds(6), MaxResponseContentBufferSize = 800 * 1024
            };
            http.DefaultRequestHeaders.Add("X-Support-Token", grant.token);
            Text = "TCF Remote Desktop";
            Font = new Font("Segoe UI", 10);
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = grant.host ? new Size(490, 170) : new Size(1000, 680);
            MinimumSize = grant.host ? new Size(470, 205) : new Size(600, 390);
            TopMost = grant.host;
            if (grant.host) MaximizeBox = false;
            var bar = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
                WrapContents = true, Padding = new Padding(10), BackColor = Color.FromArgb(229, 240, 248) };
            status.AutoSize = true;
            status.MaximumSize = new Size(grant.host ? 440 : 720, 0);
            status.Margin = new Padding(3, 6, 12, 8);
            status.Text = grant.host ? "แจ้งรหัสนี้ให้ฝ่ายไอที • ใช้ได้ครั้งเดียว" : "กำลังรอผู้ใช้อนุญาต…";
            bar.Controls.Add(status);
            if (grant.host) {
                bar.SetFlowBreak(status, true);
                invitation.AutoSize = true;
                invitation.Font = new Font("Consolas", 22, FontStyle.Bold);
                invitation.Text = grant.code;
                bar.Controls.Add(invitation);
                bar.SetFlowBreak(invitation, true);
                allow.Text = "อนุญาตให้ควบคุม";
                allow.AutoSize = true;
                allow.Visible = false;
                allow.Click += (s, e) => { accepted = true; allow.Enabled = false; };
                bar.Controls.Add(allow);
            }
            stop.AutoSize = true;
            stop.Text = "ตัดการเชื่อมต่อ";
            stop.Click += (s, e) => Close();
            bar.Controls.Add(stop);
            if (!grant.host) {
                Controls.Add(screen);
                WireViewer();
            }
            Controls.Add(bar);
            Shown += async (s, e) => {
                SystemEvents.SessionSwitch += SessionChanged;
                if (!grant.host) Application.AddMessageFilter(this);
                WatchParent();
                await Run();
            };
            FormClosing += (s, e) => End(null);
            FormClosed += (s, e) => {
                SystemEvents.SessionSwitch -= SessionChanged;
                Application.RemoveMessageFilter(this);
                http.Dispose();
                screen.Dispose();
            };
        }
        void SessionChanged(object sender, SessionSwitchEventArgs e) {
            if ((e.Reason == SessionSwitchReason.SessionLock || e.Reason == SessionSwitchReason.SessionLogoff ||
                e.Reason == SessionSwitchReason.ConsoleDisconnect || e.Reason == SessionSwitchReason.RemoteDisconnect) && IsHandleCreated)
                BeginInvoke(new Action(Close));
        }
        async void WatchParent() {
            try { await Task.Run(() => parent.ReadLine()); }
            catch (IOException) {}
            if (!IsDisposed) Close();
        }
        void End(string reason) {
            if (ended) return;
            ended = true;
            lifetime.Cancel();
            desktop.Release();
            if (screen.Image != null) { screen.Image.Dispose(); screen.Image = null; }
            pending.Clear();
            invitation.Text = "";
            allow.Visible = false;
            status.Text = reason ?? "สิ้นสุดการเชื่อมต่อ";
            stop.Text = "ปิด";
            // Electron also revokes this capability on child exit. Lease expiry covers a crashed process.
            Revoke();
        }
        async void Revoke() {
            try { using (var response = await http.DeleteAsync(grant.url)) {} } catch (Exception) {}
        }
        async Task Run() {
            try {
                while (!ended) {
                    Desktop.CheckScreen();
                    using (var request = new HttpRequestMessage(HttpMethod.Post, grant.url)) {
                        if (grant.host) {
                            if (accepted) request.Headers.Add("X-Support-Accept", "yes");
                            if (state == "active") {
                                byte[] bytes = Desktop.Capture();
                                request.Content = new ByteArrayContent(bytes);
                                request.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg");
                            }
                        } else {
                            request.Headers.Add("X-Support-Frame", serial);
                            request.Content = new StringContent(json.Serialize(pending), Encoding.UTF8, "application/json");
                            pending.Clear();
                            lastMove = false;
                        }
                        using (var response = await http.SendAsync(request, lifetime.Token)) {
                            if (ended) return;
                            if (response.StatusCode == HttpStatusCode.Gone) { End("สิ้นสุดการเชื่อมต่อ • หากต้องการเชื่อมต่ออีกครั้งให้สร้างรหัสใหม่"); return; }
                            response.EnsureSuccessStatusCode();
                            if (grant.host) {
                                var update = json.Deserialize<HostUpdate>(await response.Content.ReadAsStringAsync());
                                if (ended) return;
                                state = update.state;
                                if (state == "requested") {
                                    invitation.Text = "";
                                    allow.Visible = true;
                                    status.Text = update.name + " (ไอที) ขออนุญาตดูหน้าจอและควบคุมเมาส์กับคีย์บอร์ด";
                                } else if (state == "active") {
                                    if (!accepted) throw new InvalidDataException("ยังไม่ได้อนุญาตให้ควบคุม");
                                    allow.Visible = false;
                                    status.Text = "กำลังแชร์หน้าจอให้ " + update.name;
                                    foreach (var item in update.inputs) desktop.Apply(item);
                                }
                            } else {
                                state = Header(response, "X-Support-State");
                                if (state == "active") {
                                    status.Text = "กำลังซัพพอร์ต " + grant.name + " • คลิกในภาพเพื่อควบคุม • F12 เพื่อจบ";
                                    if (response.StatusCode != HttpStatusCode.NoContent) {
                                        var bytes = await response.Content.ReadAsByteArrayAsync();
                                        if (ended) return;
                                        using (var stream = new MemoryStream(bytes))
                                        using (var image = Image.FromStream(stream)) {
                                            if (image.Width > 1440 || image.Height > 900) throw new InvalidDataException("ภาพมีขนาดเกินกำหนด");
                                            var old = screen.Image;
                                            screen.Image = new Bitmap(image);
                                            if (old != null) old.Dispose();
                                        }
                                        serial = Header(response, "X-Support-Frame");
                                    }
                                }
                            }
                        }
                    }
                    await Task.Delay(state == "active" ? 140 : 400, lifetime.Token);
                }
            } catch (Exception e) {
                if (!ended) End("หยุดการเชื่อมต่อ • " + e.Message);
            }
        }
        static string Header(HttpResponseMessage response, string name) {
            return String.Join("", response.Headers.GetValues(name));
        }
        void Add(object data, bool move = false) {
            if (ended || state != "active" || screen.Image == null) return;
            if (move && lastMove && pending.Count > 0) pending.RemoveAt(pending.Count - 1);
            if (pending.Count >= 95) { End("หยุดการเชื่อมต่อเนื่องจากเครือข่ายส่งคำสั่งไม่ทัน"); return; }
            pending.Add(data);
            lastMove = move;
        }
        Point? Position(MouseEventArgs e) {
            var img = screen.Image;
            if (img == null) return null;
            double scale = Math.Min((double)screen.ClientSize.Width / img.Width, (double)screen.ClientSize.Height / img.Height);
            double w = img.Width * scale, h = img.Height * scale;
            double x = e.X - (screen.ClientSize.Width - w) / 2, y = e.Y - (screen.ClientSize.Height - h) / 2;
            if (!screen.Capture && (x < 0 || y < 0 || x >= w || y >= h)) return null;
            return new Point((int)Math.Round(Math.Min(1, Math.Max(0, x / Math.Max(1, w - 1))) * 65535),
                (int)Math.Round(Math.Min(1, Math.Max(0, y / Math.Max(1, h - 1))) * 65535));
        }
        void Button(MouseEventArgs e, bool down) {
            var pos = Position(e);
            if (pos.HasValue && (e.Button == MouseButtons.Left || e.Button == MouseButtons.Right || e.Button == MouseButtons.Middle))
                Add(new { kind = "button", x = pos.Value.X, y = pos.Value.Y, button = e.Button.ToString().ToLowerInvariant(), down });
        }
        void WireViewer() {
            screen.MouseMove += (s, e) => { var p = Position(e); if (p.HasValue) Add(new { kind = "move", x = p.Value.X, y = p.Value.Y }, true); };
            screen.MouseDown += (s, e) => { if (!Position(e).HasValue) return; screen.Focus(); screen.Capture = true; Button(e, true); };
            screen.MouseUp += (s, e) => { Button(e, false); screen.Capture = false; };
            screen.MouseWheel += (s, e) => { var p = Position(e); if (p.HasValue) Add(new { kind = "wheel", x = p.Value.X, y = p.Value.Y, delta = Math.Max(-1200, Math.Min(1200, e.Delta)) }); };
            screen.LostFocus += (s, e) => { pressed.Clear(); Add(new { kind = "release" }); };
        }
        public bool PreFilterMessage(ref Message msg) {
            if (ended || !screen.Focused || state != "active" || msg.Msg < 0x100 || msg.Msg > 0x105) return false;
            bool down = msg.Msg == 0x100 || msg.Msg == 0x104;
            bool up = msg.Msg == 0x101 || msg.Msg == 0x105;
            if (!down && !up) return false;
            var key = (Keys)(int)msg.WParam;
            if (key == Keys.F12) { if (down) Close(); return true; }
            if (up && !pressed.Contains(key)) return true;
            if (down) pressed.Add(key); else pressed.Remove(key);
            Add(new { kind = "key", key = (int)key, down });
            return true;
        }
    }
    internal static class Program {
        [STAThread] static void Main() {
            Application.EnableVisualStyles();
            Desktop.SetProcessDPIAware();
            try {
                Desktop.CheckAccount();
                var parent = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
                var line = parent.ReadLine();
                if (String.IsNullOrEmpty(line)) throw new InvalidOperationException("เปิด Remote Desktop จากเมนูบัญชีใน TCF Connect");
                var grant = new JavaScriptSerializer().Deserialize<Grant>(line);
                if (grant == null || String.IsNullOrEmpty(grant.token)) throw new InvalidDataException("ไม่มีสิทธิ์การเชื่อมต่อ");
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
                Application.Run(new SupportWindow(grant, parent));
            } catch (Exception e) { MessageBox.Show(e.Message, "TCF Remote Desktop", MessageBoxButtons.OK, MessageBoxIcon.Information); }
        }
    }
}

