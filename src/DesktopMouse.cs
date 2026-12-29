using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

/// <summary>
/// Reports left clicks and wheel turns on the empty desktop. The icon layer covers the wallpaper, so it gets no mouse input of its own.
/// Events are only observed, never blocked. Clicks on icons and on other windows are ignored.
/// </summary>
class DesktopMouse
{
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct INFO { public POINT pt; public int data, flags, time; public IntPtr extra; }
    delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);
    [DllImport("user32", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, HookProc p, IntPtr mod, uint thread);
    [DllImport("user32")] static extern bool UnhookWindowsHookEx(IntPtr h);
    [DllImport("user32")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
    [DllImport("user32")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr h, uint f);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string n);
    [DllImport("oleacc")] static extern int AccessibleObjectFromPoint(POINT p, out Accessibility.IAccessible acc, [MarshalAs(UnmanagedType.Struct)] out object child);

    readonly Action<int, int, int> act; // x, y, wheel delta (0: click)
    readonly HookProc proc; // field keeps the delegate alive
    readonly ApplicationContext loop = new ApplicationContext();
    IntPtr hook; POINT down; bool pressed; volatile bool stopped;

    public DesktopMouse(Action<int, int, int> a)
    {
        act = a; proc = Hook;
        // Own thread: a busy UI thread must never delay the system mouse.
        new Thread(() =>
        {
            hook = SetWindowsHookEx(14, proc, GetModuleHandle(null), 0); // WH_MOUSE_LL
            if (hook == IntPtr.Zero) { Program.Log("mouse hook failed " + Marshal.GetLastWin32Error()); return; }
            using (var t = new System.Windows.Forms.Timer { Interval = 500 })
            {
                t.Tick += (s, e) => { if (stopped) loop.ExitThread(); }; t.Start();
                Application.Run(loop);
            }
            UnhookWindowsHookEx(hook);
        }) { IsBackground = true }.Start();
    }
    public void Stop() { stopped = true; }

    IntPtr Hook(int code, IntPtr w, IntPtr l)
    {
        int m = (int)w;
        if (code >= 0 && !stopped && (m == 0x201 || m == 0x202 || m == 0x20A)) // LBUTTONDOWN, LBUTTONUP, MOUSEWHEEL
        {
            var i = (INFO)Marshal.PtrToStructure(l, typeof(INFO));
            if (m == 0x201) { pressed = OnDesktop(i.pt); down = i.pt; }
            else if (m == 0x20A) { if (OnDesktop(i.pt)) act(i.pt.X, i.pt.Y, (short)(i.data >> 16)); }
            else if (pressed)
            {
                pressed = false; // a drag draws a selection box, so it is not a click
                if (Math.Abs(i.pt.X - down.X) < 6 && Math.Abs(i.pt.Y - down.Y) < 6) { var p = down; Task.Run(() => { if (!OnIcon(p)) act(p.X, p.Y, 0); }); }
            }
        }
        return CallNextHookEx(hook, code, w, l);
    }

    static bool OnDesktop(POINT p)
    {
        var s = new StringBuilder(32); GetClassName(GetAncestor(WindowFromPoint(p), 2), s, 32);
        return s.ToString() == "Progman" || s.ToString() == "WorkerW";
    }
    static bool OnIcon(POINT p)
    {
        try
        {
            Accessibility.IAccessible a; object child;
            return AccessibleObjectFromPoint(p, out a, out child) == 0 && a != null && Convert.ToInt32(a.get_accRole(child)) == 34; // ROLE_SYSTEM_LISTITEM
        }
        catch { return false; }
    }
}
