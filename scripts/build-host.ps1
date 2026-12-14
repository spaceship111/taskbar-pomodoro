$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root

Get-Process -Name Pomodoro -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 600

$npm = "C:\Program Files\nodejs\npm.cmd"
if (-not (Test-Path $npm)) { $npm = "npm.cmd" }
& $npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$dist = Join-Path $root "dist"
$files = @(Get-ChildItem -Path $dist -Recurse -File | Where-Object { $_.Extension -ne ".map" })
if ($files.Count -eq 0) { throw "dist is empty" }

$manifestPath = Join-Path $root "host\site-manifest.txt"
$lines = New-Object System.Collections.Generic.List[string]
$resources = New-Object System.Collections.Generic.List[string]
for ($i = 0; $i -lt $files.Count; $i++) {
  $rel = $files[$i].FullName.Substring($dist.Length).TrimStart('\', '/') -replace '\\', '/'
  $name = "sitefile$i"
  $lines.Add("$name $rel")
  $resources.Add(("/resource:{0},{1}" -f $files[$i].FullName, $name))
}
[System.IO.File]::WriteAllLines($manifestPath, $lines.ToArray())

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$bin = Join-Path $root "host\bin"
$cscArgs = @(
  "/nologo",
  "/target:winexe",
  "/platform:x64",
  ("/out:{0}" -f (Join-Path $bin "Pomodoro.exe")),
  ("/win32icon:{0}" -f (Join-Path $root "host\pomodoro.ico")),
  ("/resource:{0},PomodoroIcon.ico" -f (Join-Path $root "host\pomodoro.ico")),
  ("/resource:{0},SiteManifest.txt" -f $manifestPath),
  ("/resource:{0},Wv2Core.dll" -f (Join-Path $bin "Microsoft.Web.WebView2.Core.dll")),
  ("/resource:{0},Wv2WinForms.dll" -f (Join-Path $bin "Microsoft.Web.WebView2.WinForms.dll")),
  ("/resource:{0},Wv2Loader.dll" -f (Join-Path $bin "WebView2Loader.dll")),
  "/r:System.dll",
  "/r:System.Drawing.dll",
  "/r:System.Windows.Forms.dll",
  "/r:System.Web.Extensions.dll",
  ("/r:{0}" -f (Join-Path $bin "Microsoft.Web.WebView2.Core.dll")),
  ("/r:{0}" -f (Join-Path $bin "Microsoft.Web.WebView2.WinForms.dll"))
)
$cscArgs += $resources.ToArray()
$cscArgs += (Join-Path $root "host\Program.cs")

& $csc $cscArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host ("Built {0}" -f (Join-Path $bin "Pomodoro.exe"))
