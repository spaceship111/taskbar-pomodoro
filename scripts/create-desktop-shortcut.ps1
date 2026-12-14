$root = Split-Path -Parent $PSScriptRoot
$shell = New-Object -ComObject WScript.Shell

function New-PomodoroShortcut($path) {
  $shortcut = $shell.CreateShortcut($path)
  $shortcut.TargetPath = "wscript.exe"
  $shortcut.Arguments = "//nologo `"$root\start.vbs`""
  $shortcut.WorkingDirectory = $root
  $shortcut.WindowStyle = 7
  $shortcut.Description = "Pomodoro timer that follows Google Calendar"
  $shortcut.IconLocation = "$root\host\bin\Pomodoro.exe,0"
  $shortcut.Save()
  Write-Output "Created $path"
}

New-PomodoroShortcut (Join-Path ([Environment]::GetFolderPath("Desktop")) "Pomodoro.lnk")
New-PomodoroShortcut (Join-Path ([Environment]::GetFolderPath("Programs")) "Pomodoro.lnk")
New-PomodoroShortcut (Join-Path ([Environment]::GetFolderPath("Startup")) "Pomodoro.lnk")
