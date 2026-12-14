Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = root

exe = root & "\host\bin\Pomodoro.exe"
If fso.FileExists(exe) Then
  sh.Run """" & exe & """", 1, False
Else
  node = "node"
  If fso.FileExists("C:\Program Files\nodejs\node.exe") Then
    node = """C:\Program Files\nodejs\node.exe"""
  End If
  sh.Run node & " server.mjs", 0, False
End If
