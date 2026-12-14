param(
  [ValidateSet("pin", "unpin")]
  [string]$Mode = "pin"
)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;

public class PomodoroWin {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);

  const int GWL_EXSTYLE = -20;
  const int WS_EX_TOPMOST = 0x00000008;
  const uint SWP = 0x0001 | 0x0002 | 0x0010 | 0x0020;

  public static int SetTopmost(bool topmost, uint[] pids) {
    int count = 0;
    var seen = new HashSet<long>();
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      var sb = new StringBuilder(512);
      GetWindowText(hWnd, sb, sb.Capacity);
      string title = sb.ToString();
      bool matchTitle = title.StartsWith("Pomodoro") || title.IndexOf("Pomodoro") >= 0;
      bool matchPid = false;
      if (pids != null) {
        for (int i = 0; i < pids.Length; i++) {
          if (pids[i] == pid) { matchPid = true; break; }
        }
      }
      if (!matchTitle && !matchPid) return true;
      IntPtr root = GetAncestor(hWnd, 2);
      if (root == IntPtr.Zero) root = hWnd;
      if (seen.Add(root.ToInt64())) {
        Apply(root, topmost);
        count++;
      }
      if (seen.Add(hWnd.ToInt64())) {
        Apply(hWnd, topmost);
        count++;
      }
      return true;
    }, IntPtr.Zero);
    return count;
  }

  static void Apply(IntPtr hWnd, bool topmost) {
    int ex = GetWindowLong(hWnd, GWL_EXSTYLE);
    if (topmost) ex |= WS_EX_TOPMOST;
    else ex &= ~WS_EX_TOPMOST;
    SetWindowLong(hWnd, GWL_EXSTYLE, ex);
    SetWindowPos(hWnd, new IntPtr(topmost ? -1 : -2), 0, 0, 0, 0, SWP);
  }
}
"@

$pids = @()
Get-CimInstance Win32_Process | Where-Object {
  $_.Name -eq 'Pomodoro.exe' -or ($_.Name -match 'msedge|chrome' -and $_.CommandLine -match 'localhost:5173')
} | ForEach-Object { $pids += [uint32]$_.ProcessId }

$count = [PomodoroWin]::SetTopmost(($Mode -eq "pin"), [uint32[]]$pids)
Write-Output $count
