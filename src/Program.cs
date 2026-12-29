using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

static class Program
{
    public static readonly string Dir = AppDomain.CurrentDomain.BaseDirectory;
    public static readonly string DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HudWallpaper");

    public static void Log(string s)
    {
        try
        {
            var f = Path.Combine(DataDir, "log.txt");
            if (File.Exists(f) && new FileInfo(f).Length > 512 * 1024) File.Delete(f);
            File.AppendAllText(f, DateTime.Now.ToString("s") + " " + s + Environment.NewLine);
        }
        catch { }
    }

    [STAThread]
    static void Main(string[] args)
    {
        Directory.CreateDirectory(DataDir);
        AppDomain.CurrentDomain.AssemblyResolve += (s, e) => Package.LoadAssembly(new System.Reflection.AssemblyName(e.Name).Name);
        Start(args);
    }

    // Separate method: the runtime needs the embedded WebView2 assemblies only from here on.
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static void Start(string[] args)
    {
        AppDomain.CurrentDomain.UnhandledException += (s, e) => Log("fatal " + e.ExceptionObject);
        // Named event lets "HudWallpaper.exe --exit" close the running copy cleanly.
        using (var quit = new EventWaitHandle(false, EventResetMode.AutoReset, "HudWallpaper.Quit"))
        {
            if (args.Contains("--exit")) { quit.Set(); return; }
            using (var mutex = new Mutex(false, "HudWallpaper.Single"))
            {
                bool owned;
                try { owned = mutex.WaitOne(args.Contains("--wait") ? 15000 : 0); } catch (AbandonedMutexException) { owned = true; }
                if (!owned) return;
                quit.Reset();
                Application.EnableVisualStyles();
                bool restart;
                using (var app = new App(args, quit)) { Application.Run(app); restart = app.RestartRequested; }
                mutex.ReleaseMutex();
                if (restart) Process.Start(Application.ExecutablePath, "--wait");
            }
        }
    }
}

/// <summary>Owns the tray icon, the data loops and the wallpaper window.</summary>
class App : ApplicationContext
{
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly NotifyIcon tray = new NotifyIcon();
    readonly WallpaperForm form;
    readonly Listener listener;
    readonly CancellationTokenSource stop = new CancellationTokenSource();
    readonly RegisteredWaitHandle quitWait;
    Dictionary<string, object> cfg;
    string configJson, newsJson;
    List<Headline> headlines = new List<Headline>();
    public bool RestartRequested;

    public App(string[] args, EventWaitHandle quit)
    {
        LoadConfig();
        listener = new Listener(() => { Program.Log("explorer restarted"); Quit(true); });
        form = new WallpaperForm(args, Get("pauseWhenCovered", true)) { WelcomeOnUnlock = Get("welcomeOnUnlock", true), WelcomeOnNewDesktop = Get("welcomeOnNewDesktop", true) };
        form.PageReady += () => { form.Post(configJson); if (newsJson != null) form.Post(newsJson); };
        form.PageMessage += OnPage;
        form.Lost += () => { Program.Log("window lost"); Quit(true); };
        form.Finished += () => Quit(false);

        var menu = new ContextMenuStrip();
        menu.Items.Add("HUD Wallpaper").Enabled = false;
        menu.Items.Add(new ToolStripSeparator());
        var auto = new ToolStripMenuItem("Start with Windows") { Checked = AutoStart, CheckOnClick = true };
        auto.CheckedChanged += (s, e) => AutoStart = auto.Checked;
        menu.Items.Add(auto);
        menu.Items.Add("Edit config.json", null, (s, e) => Process.Start("notepad.exe", "\"" + ConfigPath + "\""));
        menu.Items.Add("Restart", null, (s, e) => Quit(true));
        menu.Items.Add("Exit", null, (s, e) => Quit(false));
        tray.ContextMenuStrip = menu; tray.Text = "HUD Wallpaper"; tray.Icon = MakeIcon(); tray.Visible = true;

        form.Show();
        var ui = SynchronizationContext.Current;
        quitWait = ThreadPool.RegisterWaitForSingleObject(quit, (s, t) => ui.Post(_ => Quit(false), null), null, -1, true);
        new Thread(() => StatsLoop(ui)) { IsBackground = true }.Start();
        Task.Run(() => NewsLoop(ui));
    }

    static readonly string ConfigPath = Package.Config();

    void LoadConfig()
    {
        try { cfg = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(ConfigPath)); }
        catch (Exception e) { Program.Log("config: " + e.Message); }
        cfg = cfg ?? new Dictionary<string, object>();
        configJson = json.Serialize(new { type = "config", fps = Get("fps", 60), fpsOnBattery = Get("fpsOnBattery", 30), glitch = Get("glitch", 1.0), callsign = Get("callsign", "YD1RUH") });
    }
    T Get<T>(string k, T def)
    {
        object v;
        try { return cfg.TryGetValue(k, out v) && v != null ? (T)Convert.ChangeType(v, typeof(T), System.Globalization.CultureInfo.InvariantCulture) : def; }
        catch { return def; }
    }

    void StatsLoop(SynchronizationContext ui)
    {
        var m = new Metrics(Get("pingHost", "1.1.1.1"));
        while (!stop.IsCancellationRequested)
        {
            if (!form.Covered)
                try { var s = json.Serialize(m.Sample()); ui.Post(_ => form.Post(s), null); }
                catch (Exception e) { Program.Log("stats: " + e.Message); }
            stop.Token.WaitHandle.WaitOne(1000);
        }
    }

    async Task NewsLoop(SynchronizationContext ui)
    {
        var feeds = new List<KeyValuePair<string, string>>();
        object raw;
        if (cfg.TryGetValue("newsFeeds", out raw) && raw is System.Collections.IEnumerable)
            foreach (var o in (System.Collections.IEnumerable)raw)
            {
                var d = o as Dictionary<string, object>;
                if (d != null && d.ContainsKey("url")) feeds.Add(new KeyValuePair<string, string>(d.ContainsKey("name") ? "" + d["name"] : "NEWS", "" + d["url"]));
            }
        while (!stop.IsCancellationRequested)
        {
            var items = await News.FetchAll(feeds);
            if (items.Count > 0)
            {
                var s = json.Serialize(new { type = "news", items = items.Select(i => new { i.source, i.title, i.time, i.link }) });
                ui.Post(_ => { newsJson = s; headlines = items; form.Post(s); }, null);
            }
            // Retry soon after a failed fetch (for example: started before Wi-Fi connected).
            var wait = items.Count > 0 ? TimeSpan.FromMinutes(Math.Max(1, Get("newsRefreshMinutes", 10))) : TimeSpan.FromSeconds(30);
            try { await Task.Delay(wait, stop.Token); } catch (TaskCanceledException) { }
        }
    }

    async void OnPage(string msg)
    {
        try
        {
            if (msg.StartsWith("open:")) { var url = msg.Substring(5); if (News.IsWeb(url)) Process.Start(url); }
            else if (msg.StartsWith("news:"))
            {
                var d = json.Deserialize<Dictionary<string, object>>(msg.Substring(5));
                string link = "" + d["link"], title = "" + d["title"], id = link + title;
                var h = headlines.FirstOrDefault(x => x.link == link && x.title == title) ?? new Headline { link = link, title = title };
                var related = Task.Run(() => News.Related(title));
                var a = await Task.Run(() => News.Read(h));
                form.Post(json.Serialize(new { type = "article", id, a.image, a.desc, a.paras }));
                var items = await related;
                form.Post(json.Serialize(new { type = "related", id, items = items.Select(i => new { i.source, i.title, i.time, i.link, i.image }) }));
            }
            else Program.Log("page: " + msg);
        }
        catch (Exception e) { Program.Log("page message: " + e.Message); }
    }

    static bool AutoStart
    {
        get { using (var k = Registry.CurrentUser.OpenSubKey(RunKey)) return k != null && k.GetValue("HudWallpaper") != null; }
        set
        {
            using (var k = Registry.CurrentUser.CreateSubKey(RunKey))
                if (value) k.SetValue("HudWallpaper", "\"" + Application.ExecutablePath + "\""); else k.DeleteValue("HudWallpaper", false);
        }
    }

    static Icon MakeIcon()
    {
        using (var b = new Bitmap(32, 32))
        {
            using (var g = Graphics.FromImage(b))
            using (var p = new Pen(Color.FromArgb(40, 240, 150), 3))
            {
                g.Clear(Color.FromArgb(30, 14, 30));
                g.DrawEllipse(p, 4, 4, 23, 23); g.DrawEllipse(p, 11, 4, 9, 23); g.DrawLine(p, 4, 16, 28, 16);
            }
            return Icon.FromHandle(b.GetHicon());
        }
    }

    bool quitting;
    void Quit(bool restart)
    {
        if (quitting) return;
        quitting = true; RestartRequested = restart;
        stop.Cancel(); quitWait.Unregister(null);
        tray.Visible = false; tray.Dispose();
        listener.DestroyHandle();
        form.Shutdown();
        ExitThread();
    }

    /// <summary>Hidden top-level window: Explorer broadcasts TaskbarCreated after it restarts.</summary>
    class Listener : NativeWindow
    {
        [DllImport("user32", CharSet = CharSet.Unicode)] static extern int RegisterWindowMessage(string s);
        readonly int msg = RegisterWindowMessage("TaskbarCreated");
        readonly Action act;
        public Listener(Action a) { act = a; CreateHandle(new CreateParams { Caption = "HudWallpaperListener" }); }
        protected override void WndProc(ref Message m) { if (m.Msg == msg) act(); base.WndProc(ref m); }
    }
}

class WallpaperForm : Form
{
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string w);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string w);
    [DllImport("user32")] static extern bool EnumWindows(EnumProc e, IntPtr l);
    [DllImport("user32")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
    [DllImport("user32")] static extern IntPtr SetParent(IntPtr c, IntPtr p);
    [DllImport("user32")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int hh, uint f);
    [DllImport("user32")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32")] static extern int SetWindowLong(IntPtr h, int i, int v);
    [DllImport("user32")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte a, uint f);
    [DllImport("user32")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32")] static extern bool RedrawWindow(IntPtr h, IntPtr r, IntPtr g, uint f);

    readonly WebView2 web = new WebView2();
    readonly System.Windows.Forms.Timer watch = new System.Windows.Forms.Timer { Interval = 250 };
    readonly bool windowed, pauseWhenCovered;
    readonly string shot; readonly double shotAt; readonly int shotCount;
    bool ready, closing;
    IntPtr host;
    readonly HashSet<string> seenDesktops = new HashSet<string>();
    public bool WelcomeOnUnlock, WelcomeOnNewDesktop;
    public volatile bool Covered;
    public event Action PageReady, Lost, Finished;
    public event Action<string> PageMessage;
    DesktopMouse mouse;

    public WallpaperForm(string[] args, bool pause)
    {
        windowed = args.Contains("--window"); pauseWhenCovered = pause && !windowed;
        // --shot <prefix> <seconds> <count>: saves previews, then exits. Used to verify rendering.
        int i = Array.IndexOf(args, "--shot");
        if (i >= 0) { shot = args[i + 1]; shotAt = double.Parse(args[i + 2], System.Globalization.CultureInfo.InvariantCulture); shotCount = int.Parse(args[i + 3]); }
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = windowed; StartPosition = FormStartPosition.Manual;
        BackColor = Color.FromArgb(30, 16, 31); Text = "HUD Wallpaper";
        Bounds = Screen.PrimaryScreen.Bounds;
        web.Dock = DockStyle.Fill; web.DefaultBackgroundColor = BackColor;
        Controls.Add(web);
    }

    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams
    {
        get { var p = base.CreateParams; if (!windowed) p.ExStyle |= 0x80 | 0x08000000; return p; } // TOOLWINDOW | NOACTIVATE
    }

    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        if (!windowed) Attach();
        try
        {
            // Without these flags Chromium stops drawing a window it believes is hidden behind the desktop.
            var opt = new CoreWebView2EnvironmentOptions("--disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding");
            Package.Unpack();
            if (Package.LoaderDir != null) CoreWebView2Environment.SetLoaderDllFolderPath(Package.LoaderDir);
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataDir, "WebView2"), opt);
            await web.EnsureCoreWebView2Async(env);
        }
        catch (Exception ex)
        {
            Program.Log("webview: " + ex); if (closing) return;
            MessageBox.Show("WebView2 failed to start:\n" + ex.Message, "HUD Wallpaper"); Finished(); return;
        }
        var core = web.CoreWebView2;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsZoomControlEnabled = false;
        core.SetVirtualHostNameToFolderMapping("hud.example", Package.WebDir, CoreWebView2HostResourceAccessKind.Allow);
        core.ProcessFailed += (s, a) => { Program.Log("process failed " + a.ProcessFailedKind); if (a.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) Lost(); else if (a.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) core.Reload(); };
        core.WebMessageReceived += (s, a) => PageMessage(a.TryGetWebMessageAsString());
        core.NavigationCompleted += async (s, a) => { ready = true; SendLayout(); PageReady(); if (shot != null) await TakeShots(); };
        core.Navigate("https://hud.example/index.html");

        SystemEvents.DisplaySettingsChanged += OnDisplay;
        SystemEvents.UserPreferenceChanged += OnPreference;
        SystemEvents.SessionSwitch += OnSession;
        if (!windowed) mouse = new DesktopMouse((x, y, d) => { try { BeginInvoke((Action)(() => OnMouse(x, y, d))); } catch (InvalidOperationException) { } });
        ReadDesktops(seenDesktops);
        watch.Tick += (s, a) => Watch(); watch.Start();
    }

    async Task TakeShots()
    {
        await Task.Delay(TimeSpan.FromSeconds(1.5));
        int f0 = int.Parse(await web.CoreWebView2.ExecuteScriptAsync("frames")); var clock = Stopwatch.StartNew();
        await Task.Delay(TimeSpan.FromSeconds(shotAt));
        int f1 = int.Parse(await web.CoreWebView2.ExecuteScriptAsync("frames"));
        Program.Log("fps " + ((f1 - f0) / clock.Elapsed.TotalSeconds).ToString("0.0"));
        for (int n = 0; n < shotCount; n++)
        {
            using (var f = File.Create(shot + n + ".png")) await web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, f);
            await Task.Delay(900);
        }
        Finished();
    }

    public void Post(string s) { if (ready && !closing) try { web.CoreWebView2.PostWebMessageAsJson(s); } catch (Exception e) { Program.Log("post: " + e.Message); } }

    void SendLayout()
    {
        var sc = Screen.PrimaryScreen;
        Post(string.Format("{{\"type\":\"layout\",\"top\":{0},\"bottom\":{1},\"height\":{2}}}",
            sc.WorkingArea.Top - sc.Bounds.Top, sc.Bounds.Bottom - sc.WorkingArea.Bottom, sc.Bounds.Height));
    }

    void Attach()
    {
        IntPtr progman = FindWindow("Progman", null), r;
        // Undocumented message: tells Progman to split the wallpaper layer from the icons.
        SendMessageTimeout(progman, 0x052C, (IntPtr)0xD, (IntPtr)1, 0, 1000, out r);
        IntPtr icons = FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
        bool layeredDesktop = (GetWindowLong(progman, -20) & 0x00200000) != 0 && icons != IntPtr.Zero;
        if (layeredDesktop) host = progman; // Windows 11 24H2 and later
        else
        {
            EnumWindows((h, l) => { if (FindWindowEx(h, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) host = FindWindowEx(IntPtr.Zero, h, "WorkerW", null); return true; }, IntPtr.Zero);
            if (host == IntPtr.Zero) host = progman;
        }
        int style = GetWindowLong(Handle, -16);
        SetWindowLong(Handle, -16, (style & ~unchecked((int)0x80000000)) | 0x40000000); // POPUP becomes CHILD
        if (layeredDesktop)
        {
            SetWindowLong(Handle, -20, GetWindowLong(Handle, -20) | 0x80000);
            SetLayeredWindowAttributes(Handle, 0, 255, 2);
        }
        SetParent(Handle, host);
        Place(icons);
        Program.Log("attached to " + host + (layeredDesktop ? " (layered desktop)" : " (WorkerW)"));
    }

    void Place(IntPtr icons)
    {
        var b = Screen.PrimaryScreen.Bounds; var v = SystemInformation.VirtualScreen;
        // Insert right below the icon view, so icons stay on top and clickable.
        SetWindowPos(Handle, host == FindWindow("Progman", null) && icons != IntPtr.Zero ? icons : IntPtr.Zero,
            b.X - v.X, b.Y - v.Y, b.Width, b.Height, 0x10 | 0x40);
    }

    void OnDisplay(object s, EventArgs e)
    {
        if (closing) return;
        if (windowed) Bounds = Screen.PrimaryScreen.Bounds; else Place(FindWindowEx(host, IntPtr.Zero, "SHELLDLL_DefView", null));
        SendLayout();
    }
    void OnPreference(object s, UserPreferenceChangedEventArgs e) { if (!closing && e.Category == UserPreferenceCategory.Desktop) SendLayout(); }

    /// <summary>Screen coordinates. Delta 0 is a click, anything else a wheel turn.</summary>
    void OnMouse(int x, int y, int delta)
    {
        var b = Screen.PrimaryScreen.Bounds; if (closing || !b.Contains(x, y)) return;
        Post(string.Format("{{\"type\":\"{0}\",\"x\":{1},\"y\":{2},\"d\":{3}}}", delta == 0 ? "click" : "wheel", x - b.X, y - b.Y, delta));
    }

    void Welcome(string why) { Program.Log("welcome: " + why); Post("{\"type\":\"welcome\"}"); }

    void OnSession(object s, SessionSwitchEventArgs e)
    {
        if (!closing && WelcomeOnUnlock && (e.Reason == SessionSwitchReason.SessionUnlock || e.Reason == SessionSwitchReason.SessionLogon)) Welcome(e.Reason.ToString());
    }

    /// <summary>Returns the current virtual desktop id, or null. Adds all existing ids to <paramref name="all"/> when given.</summary>
    static string ReadDesktops(HashSet<string> all)
    {
        try
        {
            using (var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\VirtualDesktops"))
            {
                if (k == null) return null;
                var ids = k.GetValue("VirtualDesktopIDs") as byte[]; var cur = k.GetValue("CurrentVirtualDesktop") as byte[];
                if (all != null && ids != null) for (int i = 0; i + 16 <= ids.Length; i += 16) all.Add(BitConverter.ToString(ids, i, 16));
                var id = cur != null && cur.Length == 16 ? BitConverter.ToString(cur) : null;
                if (all != null && id != null) all.Add(id);
                return id;
            }
        }
        catch { return null; }
    }

    void Watch()
    {
        if (closing || windowed) return;
        if (!IsWindow(host)) { Lost(); return; }
        // First visit to a virtual desktop that was created after startup.
        if (WelcomeOnNewDesktop) { var id = ReadDesktops(null); if (id != null && seenDesktops.Add(id)) Welcome("new desktop"); }
        if (!pauseWhenCovered) return;
        bool c = false; IntPtr fg = GetForegroundWindow();
        if (fg != IntPtr.Zero)
        {
            var name = new StringBuilder(64); GetClassName(fg, name, 64); var n = name.ToString();
            if (n != "Progman" && n != "WorkerW" && Screen.FromHandle(fg).Primary)
            {
                RECT q; GetWindowRect(fg, out q); var b = Screen.PrimaryScreen.Bounds;
                c = IsZoomed(fg) || (n != "XamlExplorerHostIslandWindow" && n != "Windows.UI.Core.CoreWindow" && q.L <= b.Left && q.T <= b.Top && q.R >= b.Right && q.B >= b.Bottom);
            }
        }
        if (c != Covered) { Covered = c; Post("{\"type\":\"pause\",\"value\":" + (c ? "true" : "false") + "}"); }
    }

    protected override void OnHandleDestroyed(EventArgs e)
    {
        base.OnHandleDestroyed(e);
        if (!closing && !RecreatingHandle && Lost != null) Lost();
    }

    public void Shutdown()
    {
        if (closing) return;
        closing = true; watch.Stop(); if (mouse != null) mouse.Stop();
        SystemEvents.DisplaySettingsChanged -= OnDisplay; SystemEvents.UserPreferenceChanged -= OnPreference; SystemEvents.SessionSwitch -= OnSession;
        try { web.Dispose(); } catch { }
        try { Close(); Dispose(); } catch { }
        if (host != IntPtr.Zero) RedrawWindow(host, IntPtr.Zero, IntPtr.Zero, 0x85); // INVALIDATE | ERASE | ALLCHILDREN
    }
}
