using System;
using System.IO;
using System.Linq;
using System.Reflection;

/// <summary>
/// Makes the single exe self-contained. Resource names: "lib/x.dll", "web/...", "config.json".
/// Files next to the exe win over embedded ones, so the source folder can be edited without a rebuild.
/// </summary>
static class Package
{
    static readonly Assembly self = Assembly.GetExecutingAssembly();
    static readonly string target = Path.Combine(Program.DataDir, "app");
    public static readonly string WebDir = Path.Combine(Directory.Exists(Path.Combine(Program.Dir, "web")) ? Program.Dir : target, "web");
    /// <summary>Folder of the native loader, or null when it sits next to the exe.</summary>
    public static readonly string LoaderDir = File.Exists(Path.Combine(Program.Dir, "WebView2Loader.dll")) ? null : Path.Combine(target, "lib");

    static byte[] Read(string name)
    {
        using (var s = self.GetManifestResourceStream(name))
        {
            if (s == null) return null;
            var b = new byte[s.Length]; int n = 0, k;
            while (n < b.Length && (k = s.Read(b, n, b.Length - n)) > 0) n += k;
            return b;
        }
    }

    public static Assembly LoadAssembly(string name) { var b = Read("lib/" + name + ".dll"); return b == null ? null : Assembly.Load(b); }

    /// <summary>Writes the page and the native loader to disk, because WebView2 cannot read them from memory.</summary>
    public static void Unpack()
    {
        foreach (var name in self.GetManifestResourceNames().Where(n => n.StartsWith("web/") || n == "lib/WebView2Loader.dll" || n.EndsWith("LICENSE.txt")))
        {
            var file = Path.Combine(target, name.Replace('/', Path.DirectorySeparatorChar)); var b = Read(name);
            if (File.Exists(file) && File.ReadAllBytes(file).SequenceEqual(b)) continue;
            Directory.CreateDirectory(Path.GetDirectoryName(file)); File.WriteAllBytes(file, b);
        }
    }

    /// <summary>Path of the settings file. Creates it with default settings on the first start.</summary>
    public static string Config()
    {
        var near = Path.Combine(Program.Dir, "config.json"); if (File.Exists(near)) return near;
        var file = Path.Combine(Program.DataDir, "config.json");
        if (!File.Exists(file)) File.WriteAllBytes(file, Read("config.json"));
        return file;
    }
}
