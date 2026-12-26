# TubeDrop

A small, self-hosted YouTube downloader for learning how a browser, an HTTP server, and a media service exchange data. The frontend is plain HTML, CSS, and JavaScript. Node.js serves the app, yt-dlp discovers and retrieves streams, and FFmpeg merges or converts them.

- Paste a single YouTube watch, Shorts, embed, or youtu.be link. A playlist parameter on a video link is ignored.
- Choose video with sound, audio only, or silent video. MP4 and WebM resolutions depend on the source. Audio options include MP3 conversions and native M4A or Opus tracks when available.
- Download large files in ordered parts and save them as one playable file.
- Inspect request timings, codecs, and stream IDs under **Network details**.
- Use **Try a sample video** for an offline exercise with a six-second original animation. No YouTube request is made for the sample.

## Before using or hosting

[YouTube’s Terms of Service](https://www.youtube.com/t/terms) restrict automated access and downloading. Use the YouTube functionality only with the required authorization from YouTube and applicable rights holders. Review these restrictions before exposing a service to other people. A public video or an open-source license for this software does not itself give permission to download media.

The app accepts single public recordings. It does not use account cookies, handle private videos, process active live streams, or offer DRM-protected formats. YouTube may restrict requests from your network or hosting provider. Use the sample to learn the HTTP flow independently of those restrictions.

## Run locally

### With Docker

From the project directory, run the following command.

```sh
docker compose up --build
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Compose publishes the app only on the local machine. Stop it with `docker compose down`. The first build requires internet access to install the media tools.

### Without Docker

Install Node.js 24 or newer with npm, Python 3.11 or newer with venv, and FFmpeg including ffprobe. Use a build with AAC, libmp3lame, libopus, libvpx-vp9, and either libx264 or libopenh264. For example, on Debian or Ubuntu you can install the media and Python packages with `sudo apt install ffmpeg python3-venv`.

Run these commands from the project directory on Linux or macOS.

```sh
npm run setup:media
npm start
```

The first command installs or upgrades `yt-dlp[default]` in the project’s isolated `.tubedrop-media` directory, including the [matching EJS package](https://github.com/yt-dlp/yt-dlp/wiki/EJS). TubeDrop prefers this copy over the system executable and enables Node as its JavaScript runtime. No shell activation is needed. If your system already provides both dependencies, you can run `npm run check:media` and skip the install when the check is clean. The check runs offline and prints the executable and version. No npm libraries are needed to run the site.

Visit [http://127.0.0.1:3000](http://127.0.0.1:3000) and click **Try a sample video**. To test the part writer and file picker independently of YouTube, check **Download in parts**.

The start script builds `TubeDrop.zip` from the paths in [scripts/source.py](scripts/source.py). The **Source code** button serves this archive. Update that list when adding source files, and run `npm run source` to refresh the ZIP while developing. `npm run dev` restarts the server when its modules change.

## When a lookup or download fails

A successful lookup means the server received a format list. The media host may still reject a request for the bytes. TubeDrop reports the stage in its terminal and sends a short message to the browser. Private media URLs and request headers stay on the server.

- **Missing EJS, old yt-dlp, or player support errors** — stop the server, run `npm run setup:media`, then `npm start`. For Compose, run `docker compose build --pull --no-cache` and `docker compose up -d`. Refresh the browser after restarting. Existing tickets are invalid after restart.
- **HTTP 403** — refresh the options once to obtain current stream details. If this keeps happening, check the installation with `npm run check:media`. YouTube can also deny the request independently of the application.
- **HTTP 429** — wait before retrying. The message distinguishes the server’s request limit from a YouTube rate limit.
- **Verification, age, or sign-in required** — the public downloader cannot complete those requests. Choose another authorized recording.
- **Connection failure** — verify outbound DNS and HTTPS on the machine running TubeDrop. The built-in sample works offline and does not check upstream connectivity.

When reporting a failure, include the stage, the message, and the selected format and quality. Never share signed URLs, cookies, or download tokens.

## A networking exercise

Open the browser’s developer tools, choose **Network**, and keep the log while using **Try a sample video**. Select **Audio only**, choose a bitrate, and download. Follow the requests in order.

| Request | What to inspect |
| --- | --- |
| `POST /api/inspect` | Send `{"sample":true}` or `{"url":"…"}` as JSON. The response contains metadata, an opaque session ID, and the list of choices. No media bytes are sent yet. |
| `POST /api/prepare` | Send the session and a numeric choice index. The server sends newline-delimited JSON progress events, then a file path and byte count or an error. A transport chunk can split a JSON line. See `readEvents` in [public/app.js](public/app.js). |
| `GET /api/file/<token>` | `Content-Disposition` suggests a filename and `Content-Length` describes the finished file. Node streams the file from disk to the browser. `HEAD` returns the headers alone. |

The second request can start with HTTP 200 and later report an error in the event stream. Once the server has sent headers, it cannot change that status. Sizes shown before preparation are estimates. An MP3 bitrate is an encoding setting and cannot restore missing audio detail.

Try a range request with curl while the app is running. The commands below select the first sample option and fetch only its first 128 bytes.

```sh
base=http://127.0.0.1:3000
session=$(curl -fsS "$base/api/inspect" -H 'Content-Type: application/json' \
  -d '{"sample":true}' | node -p 'JSON.parse(require("fs").readFileSync(0)).session')
file=$(curl -fsS "$base/api/prepare" -H 'Content-Type: application/json' \
  -d "{\"session\":\"$session\",\"index\":0}" | tail -1 | \
  node -p 'JSON.parse(require("fs").readFileSync(0)).href')
curl -sSI "$base$file"
curl -sS -D - -H 'Range: bytes=0-127' "$base$file" -o /dev/null
```

Look for `206 Partial Content`, `Content-Range`, and a length of 128. Request a range entirely beyond the end to see `416`. Download URLs act like temporary credentials. Keep them private and run the exercise within two minutes.

For an authorized YouTube request, [lib/formats.js](lib/formats.js) extracts an eleven-character video ID and [lib/media.js](lib/media.js) builds a fresh YouTube watch URL. Extra query parameters and arbitrary hostnames never reach the downloader. The server looks up the chosen streams by index. It reuses the inspected stream metadata via private stdin when starting yt-dlp, keeping the same format IDs without a second page lookup for each track. Higher resolutions often have separate audio and video tracks, so yt-dlp fetches both and FFmpeg combines them. The browser sees your server’s requests and the thumbnail request. The server’s upstream media requests occur outside the browser.

## Large files and ordered parts

The default 250 MiB threshold applies to files temporarily stored by TubeDrop. If the total source size or output estimate exceeds that value, or the source size is unknown, the picker selects **Download in parts** automatically. You can also select it for small files. If a regular download unexpectedly exceeds the limit, the picker switches modes for your next attempt.

**Try it locally.** Start the server, select **Try a sample video**, keep MP4 and 720p selected, then check **Download in parts**. In a browser with a [writable file picker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker), choose a destination and keep the tab open. The sample uses 64 KiB parts so you can see multiple requests in the Network panel. A YouTube transfer uses up to 8 MiB per part, capped by `MAX_MB`.

1. `POST /api/prepare` with `{"session":"…","index":0,"parts":true}` checks up to 64 KiB of media and returns a JSON ticket containing a private path, the regular and first part sizes in bytes, and a suggested name. This lets the page display startup errors before a save or native download begins. Large choices always use this path, even if the client omits the flag.
2. yt-dlp sends the selected tracks through pipes. FFmpeg combines the streams once, using [fragmented MP4](https://ffmpeg.org/ffmpeg-formats.html#Fragmentation) or another streamable container. The server never needs to store the entire video. Some players may show a duration or seek differently for streamed files.
3. The browser requests `GET /api/parts/<token>/0` for the buffered first part, then `/1`, and so on. These are sequential slices of one file. They are not stand-alone clips. The client checks `X-Part-Index`, `Content-Length`, and `X-Final-Part`, then writes each part to the same destination before requesting another. The last part is marked complete only after the media tools have finished successfully.
4. The server can resend the latest part twice if a response is interrupted. On success the browser closes the writer to commit the file. On failure it aborts the writer. `DELETE /api/parts/<token>` frees the worker. Inactive transfers expire after two minutes. A single part can take up to five minutes to generate. Starting over is required after expiry, browser closure, or server restart.

If your browser lacks a file picker, the download manager saves one streaming attachment via `GET /api/parts/<token>/download`. This fallback also avoids full-file storage on the server, but it uses a single HTTP response and cannot retry individual parts. Use the browser’s Downloads panel to track or cancel it.

The total network traffic still includes the full media. This feature does not remove hosting limits on bandwidth, individual response sizes, or request duration. Each transfer holds one worker slot, so plan for long downloads and disable proxy response buffering for streaming attachments.

## Tests

```sh
npm test
```

The test suite uses Node’s HTTP parser over in-memory streams, validates file types with ffprobe, runs a real yt-dlp merge on two locally generated tracks, and tests part ordering, retries, cancellation, and native streaming. It needs the same tools as the app and no external video. The optional browser check starts a loopback server and uses Playwright.

```sh
npm run source
npm install --no-save --package-lock=false playwright@1
npx playwright install chromium
npm run test:browser
```

[GitHub Actions](.github/workflows/check.yml) runs the checks, saves screenshots, builds the container, and tests inside it. Rebuild the bundled sample with `sh scripts/sample.sh` if you edit the SVG artwork. This step also needs Inkscape.

## Publish the project on GitHub

Review the license and files, create an empty public repository on GitHub, and replace the remote URL below. If the project is already in a Git repository, use its existing setup.

```sh
git init -b main
git add .github .dockerignore .gitignore Dockerfile compose.yaml LICENSE README.md \
  package.json package-lock.json public lib scripts test server.js sample.webm
git diff --cached --stat
git commit -m 'Build TubeDrop video and audio downloader'
git remote add origin https://github.com/YOUR-USERNAME/TubeDrop.git
git push -u origin main
```

## Hosting considerations

A running Node process, subprocesses, writable temporary storage, and outgoing network access are required. A static host alone, including GitHub Pages, cannot run this backend. The code is free to use under MIT. Server compute, disk, and outgoing traffic can still cost money.

For an authorized deployment, use one container on a Linux host. Run the Compose setup behind an HTTPS reverse proxy. Keep port 3000 bound to loopback. Use the following [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) example on the host after pointing your domain at the server and replacing the example domain.

```caddyfile
download.example.com {
    reverse_proxy 127.0.0.1:3000 {
        header_up X-Real-IP {remote_host}
    }
}
```

Only set `TRUST_PROXY=1` when the proxy is the only client that can reach the backend and overwrites the incoming IP header. With the example above, run `TRUST_PROXY=1 docker compose up --build -d`. Keep proxy timeouts long enough for file preparation. Avoid access logs containing file tokens.

| Setting | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Node listener. Docker uses `0.0.0.0` inside the container. |
| `PORT` | `3000` | HTTP port. Update the port mapping too if changing it in Compose. |
| `MAX_MB` | `250` | Temporary file threshold in MiB. Larger transfers use parts. Regular merging needs additional working space. |
| `WORKERS` | `2` | Concurrent inspections, preparations, and open part transfers combined. |
| `TRUST_PROXY` | `0` | Set to `1` to use the proxy-supplied X-Real-IP address for rate limits. |

The single process limits each IP to 30 inspections and 10 preparations per ten minutes. Formats expire after 15 minutes. Up to ten prepared files are retained, with links valid for two minutes. A cleanup task runs every ten seconds and waits for active transfers to finish. A restart invalidates all sessions and links. Abrupt termination can leave temporary directories behind. Use disposable storage with a quota and monitor usage.

Before a public launch, set traffic and spending limits, restrict the service’s access to internal networks, review provider policies, and monitor errors. Per-process counters alone do not prevent distributed abuse. Run a small authorized test on the intended host first. Use `GET /health` to check the server process. It does not test access to YouTube. If extraction breaks, run `npm run setup:media` for local installs or rebuild with `docker compose build --pull --no-cache` and restart.

## License

The app, illustration, and original sample are distributed under the [MIT License](LICENSE). The bundled Inter font subsets use the [SIL Open Font License](public/fonts/OFL.txt). yt-dlp and FFmpeg are separate dependencies with their own licenses. TubeDrop is an independent project.
