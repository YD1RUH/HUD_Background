using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Windows.Forms;

/// <summary>Collects real system numbers. Sample() runs on one background thread.</summary>
class Metrics
{
    [StructLayout(LayoutKind.Sequential)]
    struct MEMORYSTATUSEX { public uint len, load; public ulong totalPhys, availPhys, totalPage, availPage, totalVirt, availVirt, ext; }
    [StructLayout(LayoutKind.Sequential)]
    struct PERFORMANCE_INFORMATION
    {
        public int cb; public UIntPtr CommitTotal, CommitLimit, CommitPeak, PhysicalTotal, PhysicalAvailable, SystemCache,
            KernelTotal, KernelPaged, KernelNonpaged, PageSize; public int Handles, Processes, Threads;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct CPUPERF { public long Idle, Kernel, User, Dpc, Interrupt; public uint InterruptCount; }

    [DllImport("kernel32")] static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX m);
    [DllImport("psapi")] static extern bool GetPerformanceInfo(out PERFORMANCE_INFORMATION p, int cb);
    [DllImport("ntdll")] static extern int NtQuerySystemInformation(int cls, [Out] CPUPERF[] buf, int len, out int ret);
    [DllImport("kernel32")] static extern ulong GetTickCount64();

    readonly string pingHost, cpuName;
    readonly int baseMhz;
    readonly CPUPERF[] prev = new CPUPERF[Environment.ProcessorCount];
    PerformanceCounter cPerf, cRead, cWrite, cIdle;
    readonly Dictionary<string, long[]> netPrev = new Dictionary<string, long[]>();
    readonly Stopwatch netClock = Stopwatch.StartNew();
    long totalDown, totalUp;
    volatile int pingMs = -1;
    volatile bool pinging;
    int tick;
    object[] topProcs = new object[0];
    object[] drives = new object[0];
    int tcp;

    public Metrics(string pingHost)
    {
        this.pingHost = pingHost;
        using (var k = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0"))
        {
            cpuName = k == null ? "CPU" : Convert.ToString(k.GetValue("ProcessorNameString")).Trim();
            baseMhz = k == null ? 0 : Convert.ToInt32(k.GetValue("~MHz", 0));
        }
        cPerf = Counter("Processor Information", "% Processor Performance", "_Total");
        cRead = Counter("PhysicalDisk", "Disk Read Bytes/sec", "_Total");
        cWrite = Counter("PhysicalDisk", "Disk Write Bytes/sec", "_Total");
        cIdle = Counter("PhysicalDisk", "% Idle Time", "_Total");
        CpuLoads();
    }

    static PerformanceCounter Counter(string cat, string name, string inst)
    {
        try { var c = new PerformanceCounter(cat, name, inst, true); c.NextValue(); return c; }
        catch { return null; }
    }
    static double Read(PerformanceCounter c, double fallback)
    {
        if (c == null) return fallback;
        try { return c.NextValue(); } catch { return fallback; }
    }

    double[] CpuLoads()
    {
        var now = new CPUPERF[prev.Length]; int ret;
        var res = new double[prev.Length];
        int size = Marshal.SizeOf(typeof(CPUPERF));
        if (NtQuerySystemInformation(8, now, size * now.Length, out ret) != 0) return res;
        for (int i = 0; i < now.Length; i++)
        {
            double idle = now[i].Idle - prev[i].Idle;
            double total = (now[i].Kernel - prev[i].Kernel) + (now[i].User - prev[i].User); // kernel time includes idle
            res[i] = total > 0 ? Math.Max(0, Math.Min(100, 100 * (1 - idle / total))) : 0;
            prev[i] = now[i];
        }
        return res;
    }

    void Ping()
    {
        if (pinging || string.IsNullOrEmpty(pingHost)) return;
        pinging = true;
        var p = new Ping();
        p.PingCompleted += (s, e) =>
        {
            pingMs = e.Error == null && e.Reply != null && e.Reply.Status == IPStatus.Success ? (int)e.Reply.RoundtripTime : -1;
            pinging = false; p.Dispose();
        };
        try { p.SendAsync(pingHost, 2000, null); } catch { pingMs = -1; pinging = false; p.Dispose(); }
    }

    static object[] TopProcesses()
    {
        var sums = new Dictionary<string, long>();
        foreach (var p in Process.GetProcesses())
        {
            try { long v; sums.TryGetValue(p.ProcessName, out v); sums[p.ProcessName] = v + p.WorkingSet64; }
            catch { }
            finally { p.Dispose(); }
        }
        return sums.OrderByDescending(x => x.Value).Take(14)
            .Select(x => (object)new { n = x.Key, b = x.Value }).ToArray();
    }

    static object[] Drives()
    {
        var list = new List<object>();
        foreach (var d in DriveInfo.GetDrives())
            try
            {
                if (d.DriveType == DriveType.Fixed && d.IsReady)
                    list.Add(new { n = d.Name.Substring(0, 2), total = d.TotalSize, free = d.TotalFreeSpace });
            }
            catch { }
        return list.ToArray();
    }

    public object Sample()
    {
        if (tick % 4 == 0) { topProcs = TopProcesses(); Ping(); }
        if (tick % 15 == 0) drives = Drives();
        if (tick % 4 == 2) try { tcp = IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpConnections().Length; } catch { }
        tick++;

        var cores = CpuLoads();
        var m = new MEMORYSTATUSEX(); m.len = (uint)Marshal.SizeOf(m); GlobalMemoryStatusEx(ref m);
        PERFORMANCE_INFORMATION pi; GetPerformanceInfo(out pi, Marshal.SizeOf(typeof(PERFORMANCE_INFORMATION)));
        double page = (double)(ulong)pi.PageSize;

        // Only adapters that own a gateway: virtual switches would count the same bytes twice.
        double down = 0, up = 0; string nic = null; long link = 0;
        double secs = Math.Max(0.05, netClock.Elapsed.TotalSeconds); netClock.Restart();
        try
        {
            foreach (var n in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (n.OperationalStatus != OperationalStatus.Up || n.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                if (!n.GetIPProperties().GatewayAddresses.Any(g => !g.Address.Equals(System.Net.IPAddress.Any))) continue;
                var s = n.GetIPStatistics(); long[] old;
                if (netPrev.TryGetValue(n.Id, out old))
                {
                    long d = Math.Max(0, s.BytesReceived - old[0]), u = Math.Max(0, s.BytesSent - old[1]);
                    down += d / secs; up += u / secs; totalDown += d; totalUp += u;
                }
                netPrev[n.Id] = new[] { s.BytesReceived, s.BytesSent };
                if (nic == null) { nic = n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 ? "WI-FI" : n.Name; link = n.Speed; }
            }
        }
        catch (NetworkInformationException) { }

        var pw = SystemInformation.PowerStatus;
        bool hasBattery = (pw.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) == 0 && pw.BatteryLifePercent <= 1;
        return new
        {
            type = "stats",
            cpu = new { load = cores.Average(), cores, mhz = baseMhz * Read(cPerf, 100) / 100, name = cpuName },
            ram = new { total = m.totalPhys, used = m.totalPhys - m.availPhys, free = m.availPhys, cache = (ulong)pi.SystemCache * page },
            mem = new { used = (ulong)pi.CommitTotal * page, limit = (ulong)pi.CommitLimit * page, peak = (ulong)pi.CommitPeak * page,
                        paged = (ulong)pi.KernelPaged * page, nonpaged = (ulong)pi.KernelNonpaged * page },
            disk = new { drives, read = Read(cRead, 0), write = Read(cWrite, 0), active = Math.Max(0, Math.Min(100, 100 - Read(cIdle, 100))) },
            net = new { down, up, totalDown, totalUp, ping = pingMs, tcp, nic = nic ?? "OFFLINE", link },
            sys = new { procs = pi.Processes, threads = pi.Threads, handles = pi.Handles, uptime = GetTickCount64() / 1000,
                        ac = pw.PowerLineStatus != PowerLineStatus.Offline, battery = hasBattery ? (int)Math.Round(pw.BatteryLifePercent * 100) : -1 },
            top = topProcs
        };
    }
}
