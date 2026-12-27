<p align="center">
  <img src="docs/banner.svg" width="100%" alt="TubeDrop — A self-hosted YouTube downloader">
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> &nbsp;·&nbsp;
  <a href="https://github.com/RIP-Skillan/TubeDrop/raw/refs/heads/main/TubeDrop-preview.html">Offline demo</a> &nbsp;·&nbsp;
  <a href="docs/networking.md">Networking lab</a> &nbsp;·&nbsp;
  <a href="docs/hosting.md">Hosting</a> &nbsp;·&nbsp;
  <a href="contribution.md">Contribute</a>
</p>

# TubeDrop

Paste a YouTube link, pick a format and quality, and save one file. Open **Network details** to see which streams supplied it, which codecs they use and how long the lookup took.

TubeDrop is a small, self-hosted project for learning HTTP through video downloads. The browser uses plain HTML, CSS and JavaScript. A Node.js server runs [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [FFmpeg](https://ffmpeg.org/) to retrieve, combine or convert tracks. There’s no database or account setup.

**Try it without installing anything.** [Download the standalone demo](https://github.com/RIP-Skillan/TubeDrop/raw/refs/heads/main/TubeDrop-preview.html), open the saved HTML file and select **Try a sample video**. The six-second animation and its formats are bundled in the page. Start the server below to use real HTTP transfers or authorized YouTube links.

## Choose what to save

| Output | Formats | Quality |
| --- | --- | --- |
| Video with sound | MP4, WebM | Available resolutions and frame rates, with matching audio |
| Audio only | M4A, Opus, MP3 | Native audio when available, or MP3 at 96, 128 or 192 kbps |
| Video only | MP4, WebM | Available resolutions with the audio track omitted |

TubeDrop accepts single public recordings, including Shorts, watch links, embeds and `youtu.be` links. The source determines the choices. A higher MP3 bitrate cannot restore detail missing from the recording.

> [!IMPORTANT]
> Use TubeDrop only when YouTube and the rights holders authorize the download. Read [YouTube’s Terms of Service](https://www.youtube.com/t/terms) before using or hosting it. The app skips DRM-protected streams and excludes playlists, private videos and active live streams. It accepts no login cookies.

## Quick start

Clone the project and start it with [Docker Compose](https://docs.docker.com/compose/).

```sh
git clone https://github.com/RIP-Skillan/TubeDrop.git
cd TubeDrop
docker compose up --build
```

Open **[127.0.0.1:3000](http://127.0.0.1:3000)** and choose **Try a sample video**. Compose binds to the local machine. The first build downloads the media tools. Stop the service with `docker compose down`.

<details>
<summary><strong>Run without Docker on Linux or macOS</strong></summary>

Install Node.js 24+ with npm, Python 3.11+ with `venv`, and FFmpeg with `ffprobe`. Use a build with AAC, libmp3lame, libopus, libvpx-vp9 and either libx264 or libopenh264. On Debian or Ubuntu, `sudo apt install ffmpeg python3-venv` provides the media and Python packages.

From the cloned directory, run

```sh
npm run setup:media
npm start
```

The setup command installs or updates `yt-dlp[default]` and its [matching EJS package](https://github.com/yt-dlp/yt-dlp/wiki/EJS) inside `.tubedrop-media/`. TubeDrop uses this copy first and enables Node.js as its JavaScript runtime. If you already have both tools, run `npm run check:media` to check them offline. The server has no npm runtime dependencies.

</details>

## Watch a download happen

1. Open the browser’s **Network** panel and enable **Preserve log**.
2. Choose the sample, leave MP4 at 720p, and download it. Look for `/api/inspect`, `/api/prepare` and a request for the finished file.
3. Repeat with **Download in parts**. Browsers with a writable file picker request numbered pieces and write them to the same file. Other browsers save one continuous stream through the download manager.

**The default 250 MiB limit applies to temporary files.** For large or unknown source sizes, TubeDrop switches to streaming automatically. It checks up to 64 KiB before handing the browser a download link. Subsequent YouTube parts are at most 8 MiB. The sample uses 64 KiB pieces so you can see several requests even on a short clip.

There’s no fixed total size cap in the app. Keep the tab open during a multipart download. Server timeouts, bandwidth allowances and available disk space on your device still matter.

[Follow the networking lab](docs/networking.md) to fetch exactly 128 bytes with `curl`, inspect a `206 Partial Content` response and see how the browser retries an interrupted part.

## Hosting and troubleshooting

Use [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) for the standalone demo. To try the full app without a payment card, [deploy a free Render web service](docs/hosting.md#test-on-render) or [share a local server temporarily](docs/hosting.md#share-a-local-server-temporarily). For longer downloads, [compare free hosts](docs/hosting.md#comparing-free-hosts) and check the outbound traffic allowance before sharing a public link.

**YouTube asks your host to sign in?** If the same authorized link works on your computer, start TubeDrop there and choose [Open local TubeDrop](docs/hosting.md#when-the-same-link-works-locally) under the error. The local page prefills the link and waits for **Get options**. Each visitor needs their own local copy for this option.

**Options load but the download fails?** A format lookup and a media request are separate operations. YouTube can reject either one. Try the sample first, then [check the error and media tools](docs/hosting.md#troubleshooting).

## Contributing

Start with the [contributor guide](contribution.md) for setup, tests and the pull request process. Reproducible bug reports, accessibility improvements, networking exercises and small documentation fixes are welcome.

## License

[MIT](LICENSE) covers TubeDrop, its illustrations and the original sample. The bundled Inter subsets use the [SIL Open Font License](public/fonts/OFL.txt). FFmpeg and yt-dlp have their own licenses. TubeDrop is an independent project.
