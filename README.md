<p align="center">
  <img src="docs/banner.svg" width="100%" alt="TubeDrop — A local YouTube downloader">
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> &nbsp;·&nbsp;
  <a href="https://github.com/RIP-Skillan/TubeDrop/raw/refs/heads/main/TubeDrop-preview.html">Offline demo</a> &nbsp;·&nbsp;
  <a href="docs/networking.md">Networking lab</a> &nbsp;·&nbsp;
  <a href="#troubleshooting">Troubleshooting</a> &nbsp;·&nbsp;
  <a href="contribution.md">Contribute</a>
</p>

# TubeDrop

Paste a YouTube link, pick a format and quality, and save one file. Open **Network details** to see which streams supplied it, which codecs they use and how long the lookup took.

TubeDrop runs on your computer and helps you learn HTTP through video downloads. The browser uses plain HTML, CSS and JavaScript. A local Node.js server runs [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [FFmpeg](https://ffmpeg.org/) to retrieve, combine or convert tracks. There’s no database or account setup.

**Try it without installing anything.** [Download the standalone demo](https://github.com/RIP-Skillan/TubeDrop/raw/refs/heads/main/TubeDrop-preview.html), open the saved HTML file and select **Try a sample video**. The six-second animation and its formats are bundled in the page. Start the server below to use real HTTP transfers or authorized YouTube links.

## Choose what to save

| Output | Formats | Quality |
| --- | --- | --- |
| Video with sound | MP4, WebM | Available resolutions and frame rates, with matching audio |
| Audio only | M4A, Opus, MP3 | Native audio when available, or MP3 at 96, 128 or 192 kbps |
| Video only | MP4, WebM | Available resolutions with the audio track omitted |

TubeDrop accepts single public recordings, including Shorts, watch links, embeds and `youtu.be` links. The source determines the choices. A higher MP3 bitrate cannot restore detail missing from the recording.

> [!IMPORTANT]
> Use TubeDrop only when YouTube and the rights holders authorize the download. Read [YouTube’s Terms of Service](https://www.youtube.com/t/terms) before using it. The app skips DRM-protected streams and excludes playlists, private videos and active live streams. It accepts no login cookies.

## Quick start

Already set up? Run `npm start` in the project folder and open **[127.0.0.1:3000](http://127.0.0.1:3000)**.

For a first run, clone the project or unzip the source archive and open the TubeDrop directory.

```sh
git clone https://github.com/RIP-Skillan/TubeDrop.git
cd TubeDrop
```

### Run with Node.js on Linux or macOS

Install Node.js 24+ with npm, Python 3.11+ with `venv`, and FFmpeg with `ffprobe`. Use a build with AAC, libmp3lame, libopus, libvpx-vp9 and either libx264 or libopenh264. On Debian or Ubuntu, `sudo apt install ffmpeg python3-venv` provides the media and Python packages.

```sh
npm run setup:media
npm start
```

The setup command installs or updates `yt-dlp[default]` and its [matching EJS package](https://github.com/yt-dlp/yt-dlp/wiki/EJS) inside `.tubedrop-media/`. TubeDrop uses this copy first and enables Node.js as its JavaScript runtime. If you already have both tools, run `npm run check:media` to check them offline. The server has no npm runtime dependencies.

### Run with Docker Compose

If you have [Docker Compose](https://docs.docker.com/compose/), you can run the entire app locally with one command.

```sh
docker compose up --build
```

The first build downloads the media tools. Compose binds the port to your computer’s loopback address. Stop the container with `docker compose down`.

With either setup, open **[127.0.0.1:3000](http://127.0.0.1:3000)** and choose **Try a sample video**.

## Watch a download happen

1. Open the browser’s **Network** panel and enable **Preserve log**.
2. Choose the sample, leave MP4 at 720p, and download it. Look for `/api/inspect`, `/api/prepare` and a request for the finished file.
3. Repeat with **Download in parts**. Browsers with a writable file picker request numbered pieces and write them to the same file. Other browsers save one continuous stream through the download manager.

**The default 250 MiB limit applies to temporary files.** For large or unknown source sizes, TubeDrop switches to streaming automatically. It checks up to 64 KiB before handing the browser a download link. Subsequent YouTube parts are at most 8 MiB. The sample uses 64 KiB pieces so you can see several requests even on a short clip.

There’s no fixed total size cap in the app. Keep the tab open during a multipart download and make sure your device has enough space for the finished file.

[Follow the networking lab](docs/networking.md) to fetch exactly 128 bytes with `curl`, inspect a `206 Partial Content` response and see how the browser retries an interrupted part.

## Troubleshooting

- **The page won’t open.** Keep the terminal running and use the local address it prints. With Docker, check `docker compose ps`.
- **The sample fails.** Check that FFmpeg and ffprobe are available. For a native install, run `npm run check:media` to check your tools.
- **YouTube options fail to load.** Stop the app, run `npm run setup:media`, then restart with `npm start`. For Docker, run `docker compose build --pull --no-cache` and then `docker compose up`.
- **The options load but the download fails.** The request for media can fail separately from the format lookup. Refresh the options once. If YouTube requires sign-in or limits requests, use the sample for the networking lab.

## Contributing

Start with the [contributor guide](contribution.md) for setup, tests and the pull request process. Reproducible bug reports, accessibility improvements, networking exercises and small documentation fixes are welcome.

## License

[MIT](LICENSE) covers TubeDrop, its illustrations and the original sample. The bundled Inter subsets use the [SIL Open Font License](public/fonts/OFL.txt). FFmpeg and yt-dlp have their own licenses. TubeDrop is an independent project.
