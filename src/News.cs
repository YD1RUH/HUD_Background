using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Xml;
using System.Xml.Linq;

class Headline { public string source, title, link, desc, image; public long time; }
class Article { public string image, desc; public List<string> paras = new List<string>(); }

static class News
{
    static readonly HttpClient http = Create();
    static HttpClient Create()
    {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        var c = new HttpClient { Timeout = TimeSpan.FromSeconds(20), MaxResponseContentBufferSize = 8 * 1024 * 1024 };
        c.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (compatible; RSSReader/1.0)");
        return c;
    }

    static string Child(XElement e, string name) { var x = e.Elements().FirstOrDefault(c => c.Name.LocalName == name); return x == null ? "" : x.Value; }
    static string Plain(string html) { return Regex.Replace(WebUtility.HtmlDecode(Regex.Replace(WebUtility.HtmlDecode(html ?? ""), "<[^>]+>", " ")), @"\s+", " ").Trim(); }
    static string Link(XElement e)
    {
        var x = e.Elements().FirstOrDefault(c => c.Name.LocalName == "link"); if (x == null) return "";
        return x.Value.Trim().Length > 0 ? x.Value.Trim() : (string)x.Attribute("href") ?? "";
    }
    static string Image(XElement e)
    {
        var x = e.Descendants().FirstOrDefault(c => c.Name.LocalName == "thumbnail" && c.Attribute("url") != null);
        var u = x != null ? (string)x.Attribute("url") : Child(e, "Image"); // Bing uses <News:Image>
        return Regex.Replace(u.Trim(), "^http:", "https:");
    }

    static string Meta(string html, string prop)
    {
        foreach (Match m in Regex.Matches(html, "<meta[^>]+>", RegexOptions.IgnoreCase))
            if (Regex.IsMatch(m.Value, "(property|name)=[\"']" + prop + "[\"']", RegexOptions.IgnoreCase))
            {
                var v = Regex.Match(m.Value, "content=(\"([^\"]*)\"|'([^']*)')", RegexOptions.IgnoreCase);
                if (v.Success) return WebUtility.HtmlDecode(v.Groups[2].Value + v.Groups[3].Value).Trim();
            }
        return "";
    }

    /// <summary>Reads picture, summary and opening paragraphs from the publisher's page. Falls back to the feed data.</summary>
    public static async Task<Article> Read(Headline h)
    {
        var a = new Article { image = h.image ?? "", desc = h.desc ?? "" };
        if (!IsWeb(h.link)) return a;
        try
        {
            var html = System.Text.Encoding.UTF8.GetString(await http.GetByteArrayAsync(h.link).ConfigureAwait(false));
            var img = Meta(html, "og:image"); if (img.Length > 0) a.image = Regex.Replace(img, "^http:", "https:");
            if (a.desc.Length == 0) a.desc = Meta(html, "og:description");
            var text = Regex.Replace(html, @"<(script|style|figure|aside|nav|footer|noscript)\b.*?</\1>", " ", RegexOptions.Singleline | RegexOptions.IgnoreCase);
            var part = Regex.Match(text, @"<article\b.*</article>", RegexOptions.Singleline | RegexOptions.IgnoreCase);
            if (!part.Success) part = Regex.Match(text, @"<main\b.*</main>", RegexOptions.Singleline | RegexOptions.IgnoreCase);
            foreach (Match m in Regex.Matches(part.Success ? part.Value : text, @"<p\b[^>]*>(.*?)</p>", RegexOptions.Singleline | RegexOptions.IgnoreCase))
            {
                var s = Plain(m.Groups[1].Value);
                if (s.Length >= 60 && s != a.desc && !a.paras.Contains(s)) a.paras.Add(s);
                if (a.paras.Count == 10) break;
            }
        }
        catch (Exception ex) { Program.Log("article: " + ex.Message); }
        return a;
    }

    public static bool IsWeb(string url) { Uri u; return Uri.TryCreate(url, UriKind.Absolute, out u) && (u.Scheme == "https" || u.Scheme == "http"); }

    static HashSet<string> Words(string s) { return new HashSet<string>(Regex.Matches(s.ToLowerInvariant(), @"[\p{L}\p{N}]{3,}").Cast<Match>().Select(m => m.Value)); }

    /// <summary>Related stories from the Google News feed. That feed has no pictures, so they come from Bing News where the titles match.</summary>
    public static async Task<List<Headline>> Related(string title)
    {
        var q = Uri.EscapeDataString(title);
        var g = Fetch("GOOGLE NEWS", "https://news.google.com/rss/search?q=" + q + "&hl=en-US&gl=US&ceid=US:en", 30);
        var b = Fetch("BING", "https://www.bing.com/news/search?q=" + q + "&format=rss", 30);
        await Task.WhenAll(g, b).ConfigureAwait(false);
        var pics = b.Result.Where(x => x.image.Length > 0).Select(x => new { x.image, words = Words(x.title) }).ToList();
        var own = Words(title); var res = new List<Headline>();
        foreach (var h in g.Result)
        {
            // Google appends " - Publisher" to each title.
            if (h.title.EndsWith(" - " + h.source)) h.title = h.title.Substring(0, h.title.Length - h.source.Length - 3);
            var w = Words(h.title);
            if (w.SetEquals(own) || res.Any(x => x.title == h.title)) continue;
            var best = pics.Select(p => new { p, score = 2.0 * p.words.Intersect(w).Count() / Math.Max(1, p.words.Count + w.Count) }).OrderByDescending(x => x.score).FirstOrDefault();
            h.image = "";
            if (best != null && best.score >= .5) { h.image = best.p.image; pics.Remove(best.p); }
            res.Add(h);
        }
        return res.OrderBy(x => x.image.Length > 0 ? 0 : 1).Take(16).ToList(); // stable sort: relevance order is kept
    }

    static async Task<List<Headline>> Fetch(string name, string url, int max = 12)
    {
        var list = new List<Headline>();
        try
        {
            using (var s = new MemoryStream(await http.GetByteArrayAsync(url).ConfigureAwait(false)))
            using (var r = XmlReader.Create(s, new XmlReaderSettings { DtdProcessing = DtdProcessing.Ignore, XmlResolver = null }))
                foreach (var e in XDocument.Load(r).Descendants().Where(x => x.Name.LocalName == "item" || x.Name.LocalName == "entry").Take(max))
                {
                    var t = e.Elements().FirstOrDefault(x => x.Name.LocalName == "title");
                    var d = e.Elements().FirstOrDefault(x => x.Name.LocalName == "pubDate" || x.Name.LocalName == "updated");
                    if (t == null) continue;
                    var title = Regex.Replace(WebUtility.HtmlDecode(t.Value), @"\s+", " ").Trim();
                    DateTimeOffset when; long unix = 0;
                    if (d != null && DateTimeOffset.TryParse(d.Value, System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.None, out when)) unix = when.ToUnixTimeMilliseconds();
                    if (title.Length > 0) list.Add(new Headline { source = Child(e, "source").Trim().Length > 0 ? Child(e, "source").Trim() : name, title = title, time = unix, link = Link(e), desc = Plain(Child(e, "description")), image = Image(e) });
                }
        }
        catch (Exception ex) { Program.Log("news " + name + ": " + ex.Message); }
        return list;
    }

    /// <summary>Fetches every feed and interleaves them, so sources alternate on screen.</summary>
    public static async Task<List<Headline>> FetchAll(IEnumerable<KeyValuePair<string, string>> feeds)
    {
        var all = await Task.WhenAll(feeds.Select(f => Fetch(f.Key, f.Value))).ConfigureAwait(false);
        var res = new List<Headline>();
        for (int i = 0; i < 12; i++) foreach (var l in all) if (i < l.Count) res.Add(l[i]);
        return res;
    }
}
