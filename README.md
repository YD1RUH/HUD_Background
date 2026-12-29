# HUD Wallpaper

Wallpaper hidup bergaya HUD untuk Windows. Menampilkan CPU, RAM, storage, network, jam, dan berita dunia secara langsung di desktop.

![Tampilan HUD](docs/hud.jpg)

Klik judul berita di garis tengah untuk membuka panel berita:

![Panel berita](docs/news.jpg)

*Gambar di atas memakai data contoh.*

## Kebutuhan

- Windows 11 64-bit. Windows 10 64-bit belum diuji.
- [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Biasanya sudah ada di Windows 11.
- Koneksi internet untuk berita.

## Instalasi

1. Buka halaman [Releases](../../releases/latest).
2. Unduh `HudWallpaper.exe` dan `install.bat`. Simpan keduanya di folder yang sama.
3. Klik dua kali `install.bat`. Hak administrator tidak diperlukan.
4. Tekan `Win+D` untuk melihat desktop.

Program dipasang di `%LOCALAPPDATA%\Programs\HudWallpaper` dan otomatis menyala saat login.

**Jika muncul peringatan SmartScreen:** exe ini belum ditandatangani secara digital. Pastikan file berasal dari halaman Releases repo ini. Jika Anda memercayainya, klik **More info**, lalu **Run anyway**.

**Jika WebView2 belum ada:** installer membuka halaman unduhan Microsoft. Pasang WebView2, lalu jalankan `install.bat` lagi.

## Penggunaan

| Aksi | Cara |
|---|---|
| Buka berita | Klik judul di garis tengah |
| Scroll berita | Putar wheel di atas panel |
| Buka artikel di browser | Klik kartu berita atau **OPEN FULL STORY** |
| Tutup panel | Klik **✕** atau judul yang sama |
| Menu | Klik kanan ikon HUD di tray |

Animasi berhenti sementara saat window maximized atau fullscreen menutupi desktop.

## Pengaturan

Klik kanan ikon tray, pilih **Edit config.json**, simpan perubahan, lalu pilih **Restart**.

| Kunci | Default | Fungsi |
|---|---|---|
| `callsign` | `YD1RUH` | Nama di layar welcome |
| `welcomeOnUnlock` | `true` | Putar welcome setelah unlock |
| `welcomeOnNewDesktop` | `true` | Putar welcome di virtual desktop baru |
| `fps` | `60` | Batas fps |
| `fpsOnBattery` | `30` | Batas fps saat memakai baterai |
| `glitch` | `1.0` | Kekuatan efek glitch, `0` untuk mematikan |
| `pauseWhenCovered` | `true` | Berhenti saat desktop tertutup |
| `pingHost` | `1.1.1.1` | Alamat untuk mengukur ping |
| `newsRefreshMinutes` | `10` | Jeda pembaruan berita, dalam menit |
| `newsFeeds` | BBC, Al Jazeera, NPR | Daftar RSS untuk garis berita |

## Update

Unduh kedua file dari rilis terbaru, lalu jalankan `install.bat` lagi. Pengaturan Anda tetap tersimpan.

## Uninstall

Buka Command Prompt di folder tempat `install.bat` berada, lalu jalankan:

```bat
install.bat /uninstall
```

Program, pengaturan, dan log akan dihapus.

## Privasi

- Data sistem hanya ditampilkan di layar dan tidak dikirim ke mana pun.
- Program mengambil RSS dari sumber berita dan melakukan ping ke `pingHost`.
- Saat Anda mengklik berita, judulnya dikirim ke Google News dan Bing News untuk mencari berita terkait dan gambar. Artikel dan gambarnya diambil dari situs penerbit.

## Masalah umum

- **Wallpaper tidak muncul:** klik kanan ikon tray, lalu pilih **Restart**.
- **Klik berita tidak merespons:** pastikan tidak ada ikon desktop di atas judul berita.
- **Masalah lain:** periksa log di `%LOCALAPPDATA%\HudWallpaper\log.txt`.

## Build dari source

Membutuhkan .NET Framework 4.x, yang sudah ada di Windows.

```bat
build.cmd release\HudWallpaper.exe
```

## Komponen pihak ketiga

- Font Oxanium dan Share Tech Mono, lisensi SIL Open Font License. Teks lisensi ada di `web/fonts`.
- Microsoft WebView2 SDK. Teks lisensi ada di `lib/WebView2-LICENSE.txt`.
