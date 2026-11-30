using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
class WindowMonitor {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint id);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
  static void Main(string[] args) {
    if (args[0] == "inspect") { Console.WriteLine(GetWindowLong(new IntPtr(Int64.Parse(args[1])), -20)); return; }
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
    int parent = int.Parse(args[0]);
    int ticks = 0;
    while (true) {
      if (ticks++ % 10 == 0) {
        try { using (Process p = Process.GetProcessById(parent)) { if (p.HasExited) return; } } catch { return; }
      }
      string message = "{\"active\":false}";
      try {
        IntPtr hwnd = GetForegroundWindow(); uint id;
        GetWindowThreadProcessId(hwnd, out id);
        bool dota;
        using (Process p = Process.GetProcessById((int)id)) { dota = String.Equals(p.ProcessName, "dota2", StringComparison.OrdinalIgnoreCase); }
        RECT rect; POINT origin = new POINT();
        if (dota && !IsIconic(hwnd) && GetClientRect(hwnd, out rect) && ClientToScreen(hwnd, ref origin) && rect.Right > 0 && rect.Bottom > 0) {
          message = String.Format("{{\"active\":true,\"x\":{0},\"y\":{1},\"width\":{2},\"height\":{3}}}", origin.X, origin.Y, rect.Right, rect.Bottom);
        }
      } catch { }
      Console.WriteLine(message); Console.Out.Flush(); Thread.Sleep(100);
    }
  }
}
