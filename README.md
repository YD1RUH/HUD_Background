# HUD Wallpaper

A live, HUD-style wallpaper for Windows. It shows CPU, RAM, storage, network, clock, and world news on your desktop in real time.

![HUD view](docs/hud.jpg)

Click a headline in the middle ticker to open the news panel:

![News panel](docs/news.jpg)

*The images above use sample data.*

## Requirements

- Windows 11 64-bit. Windows 10 64-bit has not been tested.
- [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Windows 11 usually includes it.
- An internet connection for the news.

## Installation

1. Open the [Releases](../../releases/latest) page.
2. Download `HudWallpaper.exe` and `install.bat`. Save both in the same folder.
3. Double-click `install.bat`. Administrator rights are not required.
4. Press `Win+D` to see the desktop.

The program is installed in `%LOCALAPPDATA%\Programs\HudWallpaper` and starts automatically when you sign in.

**If SmartScreen shows a warning:** the exe is not digitally signed. Make sure the file came from this repository's Releases page. If you trust it, click **More info**, then **Run anyway**.

**If WebView2 is missing:** the installer opens the Microsoft download page. Install WebView2, then run `install.bat` again.

## Usage

| Action | How |
|---|---|
| Open a story | Click a headline in the middle ticker |
| Scroll the news | Turn the mouse wheel over the panel |
| Open the article in your browser | Click a news card or **OPEN FULL STORY** |
| Close the panel | Click **✕** or the same headline |
| Menu | Right-click the HUD icon in the tray |

The animation pauses while a maximized or fullscreen window covers the desktop.

## Settings

Right-click the tray icon, choose **Edit config.json**, save your changes, then choose **Restart**.

| Key | Default | Purpose |
|---|---|---|
| `callsign` | `YD1RUH` | Name on the welcome screen |
| `welcomeOnUnlock` | `true` | Play the welcome screen after unlocking |
| `welcomeOnNewDesktop` | `true` | Play the welcome screen on a new virtual desktop |
| `fps` | `60` | Frame rate limit |
| `fpsOnBattery` | `30` | Frame rate limit on battery power |
| `glitch` | `1.0` | Strength of the glitch effect, `0` turns it off |
| `pauseWhenCovered` | `true` | Pause while the desktop is covered |
| `pingHost` | `1.1.1.1` | Address used to measure ping |
| `newsRefreshMinutes` | `10` | Minutes between news updates |
| `newsFeeds` | BBC, Al Jazeera, NPR | RSS feeds for the news ticker |

## Updating

Download both files from the latest release, then run `install.bat` again. Your settings are kept.

## Uninstalling

Open Command Prompt in the folder that contains `install.bat`, then run:

```bat
install.bat /uninstall
```

This removes the program, its settings, and its logs.

## Privacy

- System data is only shown on screen. It is not sent anywhere.
- The program downloads RSS feeds from the news sources and pings `pingHost`.
- When you click a headline, its title is sent to Google News and Bing News to find related stories and pictures. The article and its pictures are loaded from the publisher's site.

## Troubleshooting

- **The wallpaper does not appear:** right-click the tray icon, then choose **Restart**.
- **Clicking a headline does nothing:** make sure no desktop icon covers the headline.
- **Other problems:** check the log at `%LOCALAPPDATA%\HudWallpaper\log.txt`.

## Building from source

Requires .NET Framework 4.x, which is included with Windows.

```bat
build.cmd release\HudWallpaper.exe
```

## Third-party components

- Oxanium and Share Tech Mono fonts, SIL Open Font License. License texts are in `web/fonts`.
- Microsoft WebView2 SDK. License text is in `lib/WebView2-LICENSE.txt`.
