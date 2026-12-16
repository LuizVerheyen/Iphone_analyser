' Starts the iPhone deals server without a console window and restarts it if it ever stops.
' install.ps1 makes Windows run this at login (task "iPhone deals server").
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
Do
  sh.Run "cmd /c node server.js >> server.log 2>&1", 0, True
  WScript.Sleep 10000
Loop
