param(
  [ValidateSet("tiny", "full")]
  [string]$Mode = "tiny"
)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public class PomodoroFrame {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWnd, EnumProc proc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern int GetSystemMetricsForDpi(int nIndex, uint dpi);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO mi);
  [DllImport("user32.dll")] public static extern int GetWindowRgn(IntPtr hWnd, IntPtr hRgn);
  [DllImport("user32.dll")] public static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool redraw);
  [DllImport("gdi32.dll")] public static extern IntPtr CreateRectRgn(int left, int top, int right, int bottom);
  [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr obj);

  const int GWL_STYLE = -16;
  const int GWL_EXSTYLE = -20;
  const int WS_EX_TOPMOST = 0x00000008;
  const int WS_POPUP = unchecked((int)0x80000000);
  const int WS_DISABLED = 0x08000000;
  const int WS_CAPTION = 0x00C00000;
  const int WS_THICKFRAME = 0x00040000;
  const int WS_SYSMENU = 0x00080000;
  const int WS_MINIMIZEBOX = 0x00020000;
  const int WS_MAXIMIZEBOX = 0x00010000;
  const int WS_VISIBLE = 0x10000000;
  const int WS_CLIPSIBLINGS = 0x04000000;
  const int WS_CLIPCHILDREN = 0x02000000;
  const int SM_CYMENU = 15;
  const uint SWP_NOSIZE = 0x0001;
  const uint SWP_NOZORDER = 0x0004;
  const uint SWP_FRAMECHANGED = 0x0020;
  const uint SWP_SHOWWINDOW = 0x0040;

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct MONITORINFO {
    public int cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public uint dwFlags;
  }

  public class Info {
    public int X, Y, W, H, Style;
    public bool Clipped;
  }

  static bool ready;
  public static void Init() {
    if (ready) return;
    SetProcessDPIAware();
    ready = true;
  }

  public static IntPtr Find(uint[] pids, bool preferLargest) {
    IntPtr found = IntPtr.Zero;
    int best = preferLargest ? int.MinValue : int.MaxValue;
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      var sb = new StringBuilder(512);
      GetWindowText(hWnd, sb, sb.Capacity);
      if (sb.ToString() != "Pomodoro") return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pids != null && pids.Length > 0) {
        bool match = false;
        for (int i = 0; i < pids.Length; i++) if (pids[i] == pid) match = true;
        if (!match) return true;
      }
      RECT rect;
      GetWindowRect(hWnd, out rect);
      int height = rect.Bottom - rect.Top;
      bool better = found == IntPtr.Zero || (preferLargest ? height > best : height < best);
      if (better) { found = hWnd; best = height; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static bool HasRegion(IntPtr hwnd) {
    IntPtr probe = CreateRectRgn(0, 0, 0, 0);
    int kind = GetWindowRgn(hwnd, probe);
    DeleteObject(probe);
    return kind == 2 || kind == 3;
  }

  public static Info Read(IntPtr hwnd) {
    Init();
    RECT rect;
    GetWindowRect(hwnd, out rect);
    var info = new Info();
    info.X = rect.Left;
    info.Y = rect.Top;
    info.W = rect.Right - rect.Left;
    info.H = rect.Bottom - rect.Top;
    info.Style = GetWindowLong(hwnd, GWL_STYLE);
    info.Clipped = HasRegion(hwnd);
    return info;
  }

  static bool FindRender(IntPtr parent, out RECT render) {
    RECT found = new RECT();
    bool got = false;
    EnumChildWindows(parent, (hWnd, lParam) => {
      var cls = new StringBuilder(200);
      GetClassName(hWnd, cls, cls.Capacity);
      if (cls.ToString() != "Chrome_RenderWidgetHostHWND") return true;
      GetWindowRect(hWnd, out found);
      got = true;
      return false;
    }, IntPtr.Zero);
    render = found;
    return got;
  }

  public static uint Dpi(IntPtr hwnd) {
    Init();
    uint dpi = GetDpiForWindow(hwnd);
    if (dpi < 96) dpi = 96;
    return dpi;
  }

  public static int ApplyTiny(IntPtr hwnd) {
    Init();
    SetWindowRgn(hwnd, IntPtr.Zero, true);
    RECT rect;
    GetWindowRect(hwnd, out rect);
    int style = GetWindowLong(hwnd, GWL_STYLE);
    int ex = GetWindowLong(hwnd, GWL_EXSTYLE);
    style &= ~(WS_POPUP | WS_DISABLED);
    style |= WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN;
    SetWindowLong(hwnd, GWL_STYLE, style);
    uint dpi = Dpi(hwnd);
    int width = (int)(380 * dpi / 96);
    int height = (int)(100 * dpi / 96);
    SetWindowPos(hwnd, InsertAfter(ex), rect.Left, rect.Top, width, height, Flags(ex) | SWP_FRAMECHANGED);
    RECT after;
    GetWindowRect(hwnd, out after);
    return after.Bottom - after.Top;
  }

  public static bool Restore(IntPtr hwnd, int x, int y, int w, int h, int style) {
    Init();
    SetWindowRgn(hwnd, IntPtr.Zero, true);
    int ex = GetWindowLong(hwnd, GWL_EXSTYLE);
    if (style != 0) {
      style &= ~(WS_POPUP | WS_DISABLED);
      SetWindowLong(hwnd, GWL_STYLE, style);
    }
    SetWindowPos(hwnd, InsertAfter(ex), x, y, w, h, Flags(ex) | SWP_FRAMECHANGED);
    return true;
  }

  static IntPtr InsertAfter(int ex) {
    if ((ex & WS_EX_TOPMOST) != 0) return new IntPtr(-1);
    return IntPtr.Zero;
  }

  static uint Flags(int ex) {
    uint flags = SWP_SHOWWINDOW;
    if ((ex & WS_EX_TOPMOST) == 0) flags |= SWP_NOZORDER;
    return flags;
  }
}
"@

$pids = @()
Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match 'msedge|chrome' -and $_.CommandLine -match 'localhost:5173'
} | ForEach-Object { $pids += [uint32]$_.ProcessId }

$hwnd = [PomodoroFrame]::Find([uint32[]]$pids, ($Mode -eq "tiny"))
if ($hwnd -eq [IntPtr]::Zero) {
  Write-Output "miss"
  exit 1
}

[PomodoroFrame]::Init()
$info = [PomodoroFrame]::Read($hwnd)
$statePath = Join-Path $env:LOCALAPPDATA "pomodoro-frame.json"

if ($Mode -eq "tiny") {
  $dpi = [PomodoroFrame]::Dpi($hwnd)
  $tinyLimit = [int](100 * $dpi / 96) + 48
  if ($info.H -gt $tinyLimit) {
    @{
      x = $info.X
      y = $info.Y
      w = $info.W
      h = $info.H
      style = ($info.Style -band 0x77FFFFFF)
    } | ConvertTo-Json | Set-Content -Path $statePath -Encoding utf8
  }
  $height = [PomodoroFrame]::ApplyTiny($hwnd)
  if ($height -lt 16 -or $height -gt $tinyLimit) {
    Write-Output "miss $height"
    exit 1
  }
  Write-Output "ok $height"
  exit 0
}

$state = $null
if (Test-Path $statePath) {
  try { $state = Get-Content $statePath -Raw | ConvertFrom-Json } catch { $state = $null }
}
if ($state -and $state.w -gt 80 -and $state.h -gt 80) {
  [PomodoroFrame]::Restore($hwnd, [int]$state.x, [int]$state.y, [int]$state.w, [int]$state.h, [int]$state.style) | Out-Null
} else {
  [PomodoroFrame]::Restore($hwnd, $info.X, $info.Y, 380, 640, $info.Style) | Out-Null
}
Write-Output "ok full"
exit 0
