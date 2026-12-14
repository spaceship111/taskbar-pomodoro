using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class PomodoroHost : Form {
  readonly WebView2 view;
  readonly string target;
  readonly string boundsPath;
  readonly JavaScriptSerializer json = new JavaScriptSerializer();
  Rectangle fullBounds;
  CoreWebView2 core;
  System.Windows.Forms.Timer alarmTimer;
  bool alarm;
  bool blinkOn;
  string timerMode = "focus";
  string timerStatus = "idle";
  int timerSeconds;
  int timerFill;
  bool timerKnown;
  bool timerSound = true;
  HttpListener site;
  static Dictionary<string, byte[]> siteFiles;
  string paintedKey = "";
  Icon fileIcon;
  IntPtr dynamicIcon;
  static MemoryStream iconStream;

  const int WM_GETMINMAXINFO = 0x0024;
  const int WM_SETICON = 0x0080;
  const int ICON_SMALL = 0;
  const int ICON_BIG = 1;
  const int GCLP_HICON = -14;
  const int GCLP_HICONSM = -34;
  const uint FLASHW_STOP = 0;
  const uint FLASHW_ALL = 0x00000003;
  const uint FLASHW_TIMER = 0x00000004;

  static readonly Color WorkColor = Color.FromArgb(255, 226, 75, 58);
  static readonly Color RestColor = Color.FromArgb(255, 46, 140, 72);
  static readonly Color AlarmColor = Color.FromArgb(255, 255, 214, 90);
  static readonly Color AlarmInk = Color.FromArgb(255, 90, 51, 44);

  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern int GetSystemMetricsForDpi(int index, uint dpi);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FLASHWINFO info);
  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr hIcon);
  [DllImport("user32.dll", EntryPoint = "SetClassLongPtrW")] static extern IntPtr SetClassLongPtr(IntPtr hWnd, int index, IntPtr newLong);
  [DllImport("user32.dll")] static extern IntPtr CreateIconIndirect(ref ICONINFO iconInfo);
  [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr hdc, ref BITMAPINFOHEADER pbmi, uint usage, out IntPtr bits, IntPtr section, uint offset);
  [DllImport("gdi32.dll")] static extern IntPtr CreateBitmap(int width, int height, uint planes, uint bitCount, IntPtr bits);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr hObject);

  [StructLayout(LayoutKind.Sequential)]
  struct POINT { public int X, Y; }

  [StructLayout(LayoutKind.Sequential)]
  struct MINMAXINFO {
    public POINT reserved, maxSize, maxPos, minTrack, maxTrack;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct FLASHWINFO {
    public uint cbSize;
    public IntPtr hwnd;
    public uint dwFlags;
    public uint uCount;
    public uint dwTimeout;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct ICONINFO {
    public bool fIcon;
    public int xHotspot;
    public int yHotspot;
    public IntPtr hbmMask;
    public IntPtr hbmColor;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct BITMAPINFOHEADER {
    public int biSize;
    public int biWidth;
    public int biHeight;
    public short biPlanes;
    public short biBitCount;
    public int biCompression;
    public int biSizeImage;
    public int biXPelsPerMeter;
    public int biYPelsPerMeter;
    public int biClrUsed;
    public int biClrImportant;
  }

  PomodoroHost(string target) {
    this.target = target;
    boundsPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "pomodoro-host.json");
    Text = "Pomodoro";
    AutoScaleMode = AutoScaleMode.None;
    StartPosition = FormStartPosition.Manual;
    FormBorderStyle = FormBorderStyle.Sizable;
    MinimumSize = new Size(320, 240);
    BackColor = Color.FromArgb(255, 253, 249);
    fullBounds = LoadBounds();
    if (fullBounds.Width > 80 && fullBounds.Height > 80) {
      Bounds = fullBounds;
    } else {
      Location = new Point(40, 40);
      ClientSize = new Size(380, 640);
      fullBounds = Bounds;
    }
    view = new WebView2();
    view.Dock = DockStyle.Fill;
    view.DefaultBackgroundColor = Color.FromArgb(255, 255, 253, 249);
    Controls.Add(view);
    fileIcon = LoadFileIcon();
    if (fileIcon != null) Icon = (Icon)fileIcon.Clone();
  }

  protected override void OnHandleCreated(EventArgs e) {
    base.OnHandleCreated(e);
    PaintTaskbar();
  }

  protected override void OnShown(EventArgs e) {
    base.OnShown(e);
    paintedKey = "";
    PaintTaskbar();
  }

  static Icon LoadFileIcon() {
    Stream stream = typeof(PomodoroHost).Assembly.GetManifestResourceStream("PomodoroIcon.ico");
    if (stream == null) return null;
    try {
      byte[] bytes = new byte[stream.Length];
      int read = 0;
      while (read < bytes.Length) {
        int n = stream.Read(bytes, read, bytes.Length - read);
        if (n <= 0) break;
        read += n;
      }
      if (read != bytes.Length) return null;
      iconStream = new MemoryStream(bytes);
      return new Icon(iconStream, 256, 256);
    } catch {
      return null;
    } finally {
      stream.Dispose();
    }
  }

  protected override void WndProc(ref Message m) {
    base.WndProc(ref m);
    if (m.Msg != WM_GETMINMAXINFO) return;
    MINMAXINFO info = (MINMAXINFO)Marshal.PtrToStructure(m.LParam, typeof(MINMAXINFO));
    info.minTrack.X = 160;
    info.minTrack.Y = 8;
    Marshal.StructureToPtr(info, m.LParam, false);
  }

  protected override void OnResizeEnd(EventArgs e) {
    base.OnResizeEnd(e);
    if (FormBorderStyle != FormBorderStyle.None) RememberFull();
  }

  protected override void OnFormClosing(FormClosingEventArgs e) {
    if (FormBorderStyle != FormBorderStyle.None) RememberFull();
    try { if (site != null) site.Stop(); } catch { }
    base.OnFormClosing(e);
  }

  async void Start() {
    try {
      string folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "pomodoro-webview");
      string debugPort = Environment.GetEnvironmentVariable("POMO_DEBUG_PORT");
      CoreWebView2EnvironmentOptions options = null;
      if (!string.IsNullOrEmpty(debugPort)) {
        options = new CoreWebView2EnvironmentOptions("--remote-debugging-port=" + debugPort + " --remote-allow-origins=*");
      }
      CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, folder, options);
      await view.EnsureCoreWebView2Async(env);
      core = view.CoreWebView2;
      core.Settings.AreDefaultContextMenusEnabled = false;
      core.Settings.AreDevToolsEnabled = !string.IsNullOrEmpty(debugPort);
      core.Settings.IsStatusBarEnabled = false;
      core.Settings.IsZoomControlEnabled = false;
      core.DocumentTitleChanged += delegate { ApplyCaption(); };
      core.WebMessageReceived += OnMessage;
      string page = string.IsNullOrEmpty(target) ? StartPage() : target;
      core.Navigate(page);
    } catch (Exception ex) {
      MessageBox.Show(ex.Message, "Pomodoro", MessageBoxButtons.OK, MessageBoxIcon.Error);
      Close();
    }
  }

  void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
    if (InvokeRequired) {
      BeginInvoke(new Action(() => OnMessage(sender, e)));
      return;
    }
    string source = e.Source ?? "";
    if (source.IndexOf("localhost", StringComparison.OrdinalIgnoreCase) < 0 && source.IndexOf("127.0.0.1", StringComparison.OrdinalIgnoreCase) < 0) return;
    Dictionary<string, object> msg;
    try {
      msg = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
    } catch {
      return;
    }
    if (msg == null || !msg.ContainsKey("type")) return;
    string type = Convert.ToString(msg["type"]);
    if (type == "move") {
      MoveBy(msg);
      return;
    }
    if (type == "timer") {
      try {
        ApplyTimer(msg);
      } catch {
        // A bad timer message should not close the window.
      }
      return;
    }
    if (type == "pin") {
      TopMost = ReadBool(msg, "on");
      return;
    }
    if (type == "ical") {
      FetchIcal(msg);
      return;
    }
    if (type != "layout") return;
    string id = msg.ContainsKey("id") ? Convert.ToString(msg["id"]) : "";
    string mode = msg.ContainsKey("mode") ? Convert.ToString(msg["mode"]) : "full";
    try {
      if (mode == "tiny") ApplyTiny();
      else ApplyFull();
      Reply(true, id);
    } catch {
      Reply(false, id);
    }
  }

  void MoveBy(Dictionary<string, object> msg) {
    if (FormBorderStyle != FormBorderStyle.None) return;
    if (!msg.ContainsKey("dx") || !msg.ContainsKey("dy")) return;
    uint dpi = Dpi();
    int dx = (int)Math.Round(Convert.ToDouble(msg["dx"]) * dpi / 96.0);
    int dy = (int)Math.Round(Convert.ToDouble(msg["dy"]) * dpi / 96.0);
    if (Math.Abs(dx) > 2000 || Math.Abs(dy) > 2000) return;
    Location = new Point(Location.X + dx, Location.Y + dy);
  }

  void ApplyTiny() {
    if (FormBorderStyle != FormBorderStyle.None) RememberFull();
    uint dpi = Dpi();
    int height = MenuHeight(dpi);
    int width = Width;
    int minWidth = (int)(320 * dpi / 96);
    if (width < minWidth) width = (int)(380 * dpi / 96);
    Point origin = Location;
    FormBorderStyle = FormBorderStyle.None;
    MinimumSize = new Size(minWidth, height);
    Location = origin;
    ClientSize = new Size(width, height);
    PerformLayout();
    ApplyCaption();
  }

  void ApplyFull() {
    FormBorderStyle = FormBorderStyle.Sizable;
    MinimumSize = new Size(320, 240);
    Rectangle back = fullBounds;
    if (back.Width < 80 || back.Height < 80) back = new Rectangle(40, 40, 380, 640);
    Bounds = back;
    PerformLayout();
    ApplyCaption();
  }

  void ApplyTimer(Dictionary<string, object> msg) {
    timerMode = msg.ContainsKey("mode") ? Convert.ToString(msg["mode"]) : "focus";
    timerStatus = msg.ContainsKey("status") ? Convert.ToString(msg["status"]) : "idle";
    timerSeconds = Math.Max(0, ReadInt(msg, "seconds"));
    timerFill = Math.Max(0, Math.Min(1000, ReadInt(msg, "fill")));
    if (msg.ContainsKey("sound")) timerSound = ReadBool(msg, "sound");
    timerKnown = true;
    SetAlarm(ReadBool(msg, "alarm"));
    PaintTaskbar();
  }

  static int ReadInt(Dictionary<string, object> msg, string key) {
    if (!msg.ContainsKey(key) || msg[key] == null) return 0;
    return Convert.ToInt32(msg[key]);
  }

  static bool ReadBool(Dictionary<string, object> msg, string key) {
    if (!msg.ContainsKey(key) || msg[key] == null) return false;
    object value = msg[key];
    if (value is bool) return (bool)value;
    return Convert.ToBoolean(value);
  }

  void SetAlarm(bool next) {
    if (alarm == next) return;
    alarm = next;
    blinkOn = true;
    if (next) {
      if (alarmTimer == null) {
        alarmTimer = new System.Windows.Forms.Timer();
        alarmTimer.Interval = 500;
        alarmTimer.Tick += delegate {
          blinkOn = !blinkOn;
          PaintTaskbar();
        };
      }
      alarmTimer.Start();
      Flash(true);
      PlayChime();
      return;
    }
    if (alarmTimer != null) alarmTimer.Stop();
    Flash(false);
  }

  void Flash(bool on) {
    if (!IsHandleCreated) return;
    FLASHWINFO info = new FLASHWINFO();
    info.cbSize = (uint)Marshal.SizeOf(typeof(FLASHWINFO));
    info.hwnd = Handle;
    info.dwFlags = on ? (FLASHW_ALL | FLASHW_TIMER) : FLASHW_STOP;
    info.uCount = uint.MaxValue;
    FlashWindowEx(ref info);
  }

  string Caption() {
    return "Pomodoro";
  }

  void ApplyCaption() {
    string next = Caption();
    if (Text != next) Text = next;
  }

  void PaintTaskbar() {
    ApplyCaption();
    if (!IsHandleCreated) return;
    bool flash = alarm && blinkOn;
    int shown = timerSeconds < 60 ? timerSeconds : timerSeconds / 60;
    string key = (timerKnown ? "1" : "0") + "|" + timerMode + "|" + timerStatus + "|" + shown + "|" + timerFill + "|" + flash;
    if (key == paintedKey) return;
    IntPtr next = IntPtr.Zero;
    bool owns = false;
    try {
      if (!timerKnown && fileIcon != null) {
        next = fileIcon.Handle;
      } else {
        using (Bitmap bmp = DrawBadge(256, flash)) {
          next = BitmapToHicon(bmp);
        }
        owns = next != IntPtr.Zero;
      }
      if (next == IntPtr.Zero) return;
      IntPtr previous = dynamicIcon;
      PublishIcon(next);
      dynamicIcon = owns ? next : IntPtr.Zero;
      if (previous != IntPtr.Zero && previous != next) DestroyIcon(previous);
      paintedKey = key;
    } catch {
      if (owns && next != IntPtr.Zero && next != dynamicIcon) DestroyIcon(next);
    }
  }

  void PublishIcon(IntPtr hicon) {
    SendMessage(Handle, WM_SETICON, (IntPtr)ICON_SMALL, hicon);
    SendMessage(Handle, WM_SETICON, (IntPtr)ICON_BIG, hicon);
    // Windows 11 ignores a small WM_SETICON on the taskbar and uses the class icon.
    SetClassLongPtr(Handle, GCLP_HICONSM, hicon);
    SetClassLongPtr(Handle, GCLP_HICON, hicon);
  }

  Bitmap DrawBadge(int size, bool flash) {
    Bitmap bmp = new Bitmap(size, size, PixelFormat.Format32bppArgb);
    using (Graphics g = Graphics.FromImage(bmp)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.PixelOffsetMode = PixelOffsetMode.HighQuality;
      g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
      g.Clear(Color.Transparent);
      float s = size;
      bool rest = timerMode == "short-break" || timerMode == "long-break";
      Color juice = rest ? RestColor : WorkColor;
      if (timerStatus == "paused" && !flash) juice = Darken(juice);
      if (flash) juice = AlarmColor;
      int total = timerSeconds < 0 ? 0 : timerSeconds;
      bool lastMinute = total < 60;
      Color digit = flash ? AlarmInk : (lastMinute ? AlarmColor : Color.White);
      Color sweep = flash ? AlarmInk : (rest ? Color.FromArgb(235, 210, 245, 200) : Color.FromArgb(235, 255, 214, 186));
      float sweepDeg = SessionSweep();
      RectangleF body = new RectangleF(s * 0.10f, s * 0.26f, s * 0.80f, s * 0.66f);
      using (GraphicsPath tomato = new GraphicsPath()) {
        tomato.AddEllipse(body);
        g.SetClip(tomato);
        using (Brush flesh = new SolidBrush(juice)) g.FillEllipse(flesh, body);
        if (sweepDeg > 0.4f) {
          RectangleF outer = RectangleF.Inflate(body, -s * 0.02f, -s * 0.02f);
          RectangleF inner = RectangleF.Inflate(body, -s * 0.13f, -s * 0.11f);
          using (GraphicsPath ring = new GraphicsPath()) {
            ring.FillMode = FillMode.Alternate;
            ring.AddEllipse(outer);
            ring.AddEllipse(inner);
            g.SetClip(ring, CombineMode.Intersect);
            using (Brush sweepBrush = new SolidBrush(sweep)) {
              g.FillPie(sweepBrush, outer.X - s * 0.02f, outer.Y - s * 0.02f, outer.Width + s * 0.04f, outer.Height + s * 0.04f, -90f, sweepDeg);
            }
          }
        }
        g.ResetClip();
      }
      using (Pen outline = new Pen(AlarmInk, Math.Max(2f, s * 0.03f))) g.DrawEllipse(outline, body);
      using (Brush leafBrush = new SolidBrush(Color.FromArgb(255, 58, 150, 72))) {
        g.FillEllipse(leafBrush, s * 0.30f, s * 0.15f, s * 0.18f, s * 0.11f);
        g.FillEllipse(leafBrush, s * 0.46f, s * 0.12f, s * 0.24f, s * 0.13f);
      }
      using (Pen stem = new Pen(Color.FromArgb(255, 36, 110, 52), Math.Max(2f, s * 0.03f))) {
        stem.StartCap = LineCap.Round;
        stem.EndCap = LineCap.Round;
        g.DrawLine(stem, s * 0.50f, s * 0.30f, s * 0.50f, s * 0.14f);
      }
      string text = (lastMinute ? total : total / 60).ToString();
      float em = text.Length > 2 ? s * 0.26f : s * 0.40f;
      using (Font font = new Font("Segoe UI", em, FontStyle.Bold, GraphicsUnit.Pixel))
      using (Brush textBrush = new SolidBrush(digit))
      using (StringFormat fmt = new StringFormat()) {
        fmt.Alignment = StringAlignment.Center;
        fmt.LineAlignment = StringAlignment.Center;
        g.DrawString(text, font, textBrush, body, fmt);
      }
    }
    return bmp;
  }

  float SessionSweep() {
    int remain = 1000 - timerFill;
    if (remain <= 0) return 0f;
    if (remain >= 1000) return 360f;
    return remain * 0.36f;
  }

  [DllImport("kernel32.dll")]
  static extern bool Beep(uint frequency, uint duration);

  void PlayChime() {
    if (!timerSound) return;
    ThreadPool.QueueUserWorkItem(delegate {
      try {
        Beep(523, 140);
        Beep(659, 160);
        Beep(784, 220);
      } catch {
        // A missing beep device should not stop the timer.
      }
    });
  }

  static Color Darken(Color color) {
    return Color.FromArgb(color.A, color.R * 7 / 10, color.G * 7 / 10, color.B * 7 / 10);
  }

  static IntPtr BitmapToHicon(Bitmap bmp) {
    int w = bmp.Width;
    int h = bmp.Height;
    BITMAPINFOHEADER header = new BITMAPINFOHEADER();
    header.biSize = Marshal.SizeOf(typeof(BITMAPINFOHEADER));
    header.biWidth = w;
    header.biHeight = h;
    header.biPlanes = 1;
    header.biBitCount = 32;
    header.biSizeImage = w * h * 4;
    IntPtr bits;
    IntPtr color = CreateDIBSection(IntPtr.Zero, ref header, 0, out bits, IntPtr.Zero, 0);
    if (color == IntPtr.Zero) return IntPtr.Zero;
    BitmapData src = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    try {
      int stride = src.Stride;
      byte[] row = new byte[Math.Max(stride, w * 4)];
      for (int y = 0; y < h; y++) {
        Marshal.Copy(IntPtr.Add(src.Scan0, y * stride), row, 0, stride);
        for (int x = 0; x < w; x++) {
          int i = x * 4;
          byte a = row[i + 3];
          row[i] = (byte)(row[i] * a / 255);
          row[i + 1] = (byte)(row[i + 1] * a / 255);
          row[i + 2] = (byte)(row[i + 2] * a / 255);
        }
        Marshal.Copy(row, 0, IntPtr.Add(bits, (h - 1 - y) * w * 4), w * 4);
      }
    } finally {
      bmp.UnlockBits(src);
    }
    int maskStride = ((w + 31) / 32) * 4;
    byte[] maskBits = new byte[maskStride * h];
    GCHandle pin = GCHandle.Alloc(maskBits, GCHandleType.Pinned);
    IntPtr mask = IntPtr.Zero;
    try {
      mask = CreateBitmap(w, h, 1, 1, pin.AddrOfPinnedObject());
    } finally {
      pin.Free();
    }
    ICONINFO info = new ICONINFO();
    info.fIcon = true;
    info.hbmColor = color;
    info.hbmMask = mask;
    IntPtr hIcon = CreateIconIndirect(ref info);
    DeleteObject(color);
    if (mask != IntPtr.Zero) DeleteObject(mask);
    return hIcon;
  }

  string StartPage() {
    LoadSite();
    if (siteFiles == null || !siteFiles.ContainsKey("index.html")) throw new Exception("The Pomodoro page is missing.");
    try {
      ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
      site = new HttpListener();
      site.Prefixes.Add("http://127.0.0.1:5173/");
      site.Prefixes.Add("http://localhost:5173/");
      site.Start();
      Thread thread = new Thread(delegate() { Serve(); });
      thread.IsBackground = true;
      thread.Start();
    } catch {
      try { if (site != null) site.Close(); } catch { }
      site = null;
    }
    return "http://localhost:5173/";
  }

  static void LoadSite() {
    siteFiles = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
    string text = Encoding.UTF8.GetString(HostBoot.ReadResource("SiteManifest.txt"));
    string[] lines = text.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
    foreach (string line in lines) {
      int space = line.IndexOf(' ');
      if (space <= 0) continue;
      string resource = line.Substring(0, space).Trim();
      string path = line.Substring(space + 1).Trim().Replace('\\', '/');
      if (resource.Length == 0 || path.Length == 0) continue;
      siteFiles[path] = HostBoot.ReadResource(resource);
    }
  }

  static bool LookupSite(string relative, out byte[] data) {
    data = null;
    if (siteFiles != null && siteFiles.TryGetValue(relative, out data)) return true;
    if (Path.GetExtension(relative).Length == 0 && siteFiles != null && siteFiles.TryGetValue("index.html", out data)) return true;
    data = null;
    return false;
  }

  void Serve() {
    while (site != null && site.IsListening) {
      HttpListenerContext ctx;
      try {
        ctx = site.GetContext();
      } catch {
        return;
      }
      try {
        string path = ctx.Request.Url.AbsolutePath;
        if (path == "/api/health") {
          WriteText(ctx, 200, "application/json", "{\"ok\":true}");
          continue;
        }
        if (path == "/api/pin") {
          bool on = true;
          string query = ctx.Request.Url.Query;
          if (query != null && query.IndexOf("on=0", StringComparison.Ordinal) >= 0) on = false;
          bool pin = on;
          BeginInvoke(new Action(delegate { TopMost = pin; }));
          WriteText(ctx, 200, "application/json", "{\"pinned\":" + (on ? "1" : "0") + ",\"on\":" + (on ? "true" : "false") + "}");
          continue;
        }
        if (path == "/api/ical") {
          WriteIcal(ctx);
          continue;
        }
        string relative = Uri.UnescapeDataString(path).TrimStart('/');
        if (relative.Length == 0) relative = "index.html";
        relative = relative.Replace('\\', '/');
        if (relative.IndexOf("..", StringComparison.Ordinal) >= 0) {
          WriteText(ctx, 403, "text/plain", "Forbidden");
          continue;
        }
        byte[] data;
        if (!LookupSite(relative, out data)) {
          WriteText(ctx, 404, "text/plain", "Not found");
          continue;
        }
        string ext = Path.GetExtension(relative);
        if (ext.Length == 0) ext = ".html";
        ctx.Response.StatusCode = 200;
        ctx.Response.ContentType = Mime(ext);
        if (string.Equals(ext, ".html", StringComparison.OrdinalIgnoreCase)) {
          ctx.Response.Headers["Cache-Control"] = "no-store";
        }
        ctx.Response.ContentLength64 = data.Length;
        ctx.Response.OutputStream.Write(data, 0, data.Length);
        ctx.Response.OutputStream.Close();
      } catch {
        try { ctx.Response.Abort(); } catch { }
      }
    }
  }

  void WriteIcal(HttpListenerContext ctx) {
    string raw = "";
    string query = ctx.Request.Url.Query;
    int at = query == null ? -1 : query.IndexOf("url=", StringComparison.Ordinal);
    if (at >= 0) raw = Uri.UnescapeDataString(query.Substring(at + 4).Split('&')[0]);
    string safe;
    string error;
    if (!AllowedIcal(raw, out safe, out error)) {
      WriteText(ctx, 400, "application/json", "{\"error\":" + JsonString(error) + "}");
      return;
    }
    try {
      string text = DownloadIcal(safe);
      WriteText(ctx, 200, "application/json", "{\"text\":" + JsonString(text) + "}");
    } catch (Exception ex) {
      WriteText(ctx, 502, "application/json", "{\"error\":" + JsonString(ex.Message) + "}");
    }
  }

  static void WriteText(HttpListenerContext ctx, int status, string type, string body) {
    byte[] data = Encoding.UTF8.GetBytes(body);
    ctx.Response.StatusCode = status;
    ctx.Response.ContentType = type + "; charset=utf-8";
    ctx.Response.ContentLength64 = data.Length;
    ctx.Response.OutputStream.Write(data, 0, data.Length);
    ctx.Response.OutputStream.Close();
  }

  static string Mime(string ext) {
    if (string.Equals(ext, ".html", StringComparison.OrdinalIgnoreCase)) return "text/html; charset=utf-8";
    if (string.Equals(ext, ".js", StringComparison.OrdinalIgnoreCase)) return "text/javascript; charset=utf-8";
    if (string.Equals(ext, ".css", StringComparison.OrdinalIgnoreCase)) return "text/css; charset=utf-8";
    if (string.Equals(ext, ".json", StringComparison.OrdinalIgnoreCase)) return "application/json";
    if (string.Equals(ext, ".svg", StringComparison.OrdinalIgnoreCase)) return "image/svg+xml";
    if (string.Equals(ext, ".ico", StringComparison.OrdinalIgnoreCase)) return "image/x-icon";
    if (string.Equals(ext, ".woff2", StringComparison.OrdinalIgnoreCase)) return "font/woff2";
    return "application/octet-stream";
  }

  void FetchIcal(Dictionary<string, object> msg) {
    string id = msg.ContainsKey("id") ? Convert.ToString(msg["id"]) : "";
    string raw = msg.ContainsKey("url") ? Convert.ToString(msg["url"]) : "";
    ThreadPool.QueueUserWorkItem(delegate {
      string safe;
      string error;
      string text = null;
      bool ok = AllowedIcal(raw, out safe, out error);
      if (ok) {
        try {
          text = DownloadIcal(safe);
        } catch (Exception ex) {
          ok = false;
          error = ex.Message;
        }
      }
      string payload = ok
        ? "{\"type\":\"ical\",\"ok\":true,\"id\":" + JsonString(SafeId(id)) + ",\"text\":" + JsonString(text) + "}"
        : "{\"type\":\"ical\",\"ok\":false,\"id\":" + JsonString(SafeId(id)) + ",\"error\":" + JsonString(error ?? "Could not load calendar.") + "}";
      try {
        BeginInvoke(new Action(delegate {
          if (core != null) core.PostWebMessageAsJson(payload);
        }));
      } catch { }
    });
  }

  static string DownloadIcal(string url) {
    HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
    request.Method = "GET";
    request.UserAgent = "pomodoro-timer/1.0";
    request.Timeout = 20000;
    request.ReadWriteTimeout = 20000;
    using (HttpWebResponse response = (HttpWebResponse)request.GetResponse()) {
      if ((int)response.StatusCode < 200 || (int)response.StatusCode >= 300) {
        throw new Exception("Google Calendar returned " + (int)response.StatusCode + ".");
      }
      using (StreamReader reader = new StreamReader(response.GetResponseStream())) {
        string text = reader.ReadToEnd();
        if (text.Length > 2000000) throw new Exception("Calendar file is too large.");
        return text;
      }
    }
  }

  static bool AllowedIcal(string raw, out string safe, out string error) {
    safe = null;
    error = null;
    Uri uri;
    if (string.IsNullOrEmpty(raw) || !Uri.TryCreate(raw, UriKind.Absolute, out uri) || uri.Scheme != "https") {
      error = "Calendar URL must use https.";
      return false;
    }
    string host = uri.Host.ToLowerInvariant();
    if (host != "calendar.google.com" && host != "www.google.com" && host != "calendar.googleusercontent.com" && host != "www.calendar.google.com") {
      error = "Only Google Calendar iCal URLs are allowed.";
      return false;
    }
    safe = uri.AbsoluteUri;
    return true;
  }

  static string SafeId(string id) {
    if (id == null) return "";
    StringBuilder sb = new StringBuilder();
    foreach (char c in id) {
      if ((c >= '0' && c <= '9') || c == '.') sb.Append(c);
    }
    return sb.ToString();
  }

  static string JsonString(string value) {
    if (value == null) return "\"\"";
    StringBuilder sb = new StringBuilder();
    sb.Append('"');
    foreach (char c in value) {
      if (c == '\\' || c == '"') {
        sb.Append('\\');
        sb.Append(c);
      } else if (c == '\n') {
        sb.Append("\\n");
      } else if (c == '\r') {
        sb.Append("\\r");
      } else if (c == '\t') {
        sb.Append("\\t");
      } else if (c < 32) {
        sb.Append("\\u");
        sb.Append(((int)c).ToString("x4"));
      } else {
        sb.Append(c);
      }
    }
    sb.Append('"');
    return sb.ToString();
  }

  void Reply(bool ok, string id) {
    if (core == null) return;
    string safe = "";
    foreach (char c in id) {
      if ((c >= '0' && c <= '9') || c == '.') safe += c;
    }
    core.PostWebMessageAsJson("{\"type\":\"layout\",\"ok\":" + (ok ? "true" : "false") + ",\"id\":\"" + safe + "\"}");
  }

  void RememberFull() {
    if (Width < 80 || Height < 80) return;
    fullBounds = Bounds;
    try {
      File.WriteAllText(boundsPath, "{\"x\":" + fullBounds.X + ",\"y\":" + fullBounds.Y + ",\"w\":" + fullBounds.Width + ",\"h\":" + fullBounds.Height + "}");
    } catch {
      // The window still restores from the in-memory rectangle this session.
    }
  }

  Rectangle LoadBounds() {
    try {
      if (!File.Exists(boundsPath)) return Rectangle.Empty;
      Dictionary<string, object> saved = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(boundsPath));
      int x = Convert.ToInt32(saved["x"]);
      int y = Convert.ToInt32(saved["y"]);
      int w = Convert.ToInt32(saved["w"]);
      int h = Convert.ToInt32(saved["h"]);
      if (w < 80 || h < 80) return Rectangle.Empty;
      return new Rectangle(x, y, w, h);
    } catch {
      return Rectangle.Empty;
    }
  }

  uint Dpi() {
    uint dpi = GetDpiForWindow(Handle);
    if (dpi < 96) dpi = 96;
    return dpi;
  }

  static int MenuHeight(uint dpi) {
    int height = GetSystemMetricsForDpi(15, dpi);
    if (height < 16) height = (int)(20 * dpi / 96);
    return height;
  }

  public static void Run(string[] args) {
    SetProcessDPIAware();
    Application.EnableVisualStyles();
    Application.SetCompatibleTextRenderingDefault(false);
    string target = args.Length > 0 && args[0].Length > 0 ? args[0] : null;
    PomodoroHost form = new PomodoroHost(target);
    form.Shown += delegate { form.Start(); };
    Application.Run(form);
  }
}

static class HostBoot {
  static readonly Dictionary<string, Assembly> loaded = new Dictionary<string, Assembly>(StringComparer.OrdinalIgnoreCase);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool SetDllDirectory(string lpPathName);

  [STAThread]
  static void Main(string[] args) {
    AppDomain.CurrentDomain.AssemblyResolve += Resolve;
    try {
      PrepareWebView();
    } catch (Exception ex) {
      MessageBox.Show(ex.Message, "Pomodoro", MessageBoxButtons.OK, MessageBoxIcon.Error);
      return;
    }
    PomodoroHost.Run(args);
  }

  static void PrepareWebView() {
    string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "pomodoro-host", "webview2");
    Directory.CreateDirectory(dir);
    WriteEmbedded(dir, "Wv2Loader.dll", "WebView2Loader.dll");
    WriteEmbedded(dir, "Wv2Core.dll", "Microsoft.Web.WebView2.Core.dll");
    WriteEmbedded(dir, "Wv2WinForms.dll", "Microsoft.Web.WebView2.WinForms.dll");
    SetDllDirectory(dir);
    Assembly core = LoadFromDir(dir, "Microsoft.Web.WebView2.Core");
    Type env = core.GetType("Microsoft.Web.WebView2.Core.CoreWebView2Environment");
    if (env == null) return;
    MethodInfo setPath = env.GetMethod("SetLoaderDllFolderPath", BindingFlags.Public | BindingFlags.Static, null, new Type[] { typeof(string) }, null);
    if (setPath != null) setPath.Invoke(null, new object[] { dir });
  }

  static void WriteEmbedded(string dir, string resource, string fileName) {
    byte[] bytes = ReadResource(resource);
    string path = Path.Combine(dir, fileName);
    if (File.Exists(path)) {
      byte[] have = File.ReadAllBytes(path);
      if (have.Length == bytes.Length) {
        bool same = true;
        for (int i = 0; i < bytes.Length; i++) {
          if (have[i] != bytes[i]) {
            same = false;
            break;
          }
        }
        if (same) return;
      }
    }
    File.WriteAllBytes(path, bytes);
  }

  public static byte[] ReadResource(string name) {
    using (Stream stream = typeof(HostBoot).Assembly.GetManifestResourceStream(name)) {
      if (stream == null) throw new Exception("Missing embedded file " + name + ".");
      byte[] bytes = new byte[stream.Length];
      int read = 0;
      while (read < bytes.Length) {
        int n = stream.Read(bytes, read, bytes.Length - read);
        if (n <= 0) break;
        read += n;
      }
      if (read != bytes.Length) throw new Exception("Could not read " + name + ".");
      return bytes;
    }
  }

  static Assembly LoadFromDir(string dir, string name) {
    Assembly asm = Assembly.LoadFrom(Path.Combine(dir, name + ".dll"));
    loaded[name] = asm;
    return asm;
  }

  static Assembly Resolve(object sender, ResolveEventArgs e) {
    string name;
    try {
      name = new AssemblyName(e.Name).Name;
    } catch {
      return null;
    }
    if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms") return null;
    Assembly have;
    if (loaded.TryGetValue(name, out have)) return have;
    string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "pomodoro-host", "webview2");
    string path = Path.Combine(dir, name + ".dll");
    if (!File.Exists(path)) return null;
    return LoadFromDir(dir, name);
  }
}
