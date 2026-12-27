# Trace a download over HTTP

Start the [local server](../README.md#quick-start) and open the app at <http://127.0.0.1:3000>. The offline HTML preview simulates the transfer locally, so use the running server for this exercise.

Open the browser’s developer tools, choose **Network**, and keep the log while using **Try a sample video**. Select **Audio only**, choose a bitrate, and download. Follow the requests in order.

| Request | What to inspect |
| --- | --- |
| `POST /api/inspect` | Send `{"sample":true}` or `{"url":"…"}` as JSON. The response contains metadata, an opaque session ID, and the list of choices. No media bytes are sent yet. |
| `POST /api/prepare` | Send the session and a numeric choice index. The server sends newline-delimited JSON progress events, then a file path and byte count or an error. A transport chunk can split a JSON line. See `readEvents` in [public/app.js](../public/app.js). |
| `GET /api/file/<token>` | `Content-Disposition` suggests a filename and `Content-Length` describes the finished file. Node streams the file from disk to the browser. `HEAD` returns the headers alone. |

The second request can start with HTTP 200 and later report an error in the event stream. Once the server has sent headers, it cannot change that status. Sizes shown before preparation are estimates. An MP3 bitrate is an encoding setting and cannot restore missing audio detail.

## Fetch 128 bytes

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

## Follow the upstream request

For an authorized YouTube request, [lib/formats.js](../lib/formats.js) extracts an eleven-character video ID and [lib/media.js](../lib/media.js) builds a fresh YouTube watch URL. Extra query parameters and arbitrary hostnames never reach the downloader. The server looks up the chosen streams by index. It reuses the inspected stream metadata via private stdin when starting yt-dlp, keeping the same format IDs without a second page lookup for each track. Higher resolutions often have separate audio and video tracks, so yt-dlp fetches both and FFmpeg combines them. DevTools shows the browser’s requests to TubeDrop and a thumbnail request to YouTube. To inspect what the server sends upstream, follow the child process arguments in the media module. Keep its private metadata out of logs.

## Large files and ordered parts

The default 250 MiB threshold applies to files temporarily stored by TubeDrop. If the total source size or output estimate exceeds that value, or the source size is unknown, the picker selects **Download in parts** automatically. You can also select it for small files. If a regular download unexpectedly exceeds the limit, the picker switches modes for your next attempt.

**Try it locally.** Start the server, select **Try a sample video**, keep MP4 and 720p selected, then check **Download in parts**. In a browser with a [writable file picker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker), choose a destination and keep the tab open. The sample uses 64 KiB parts so you can see multiple requests in the Network panel. A YouTube transfer uses up to 8 MiB per part, capped by `MAX_MB`.

1. `POST /api/prepare` with `{"session":"…","index":0,"parts":true}` checks up to 64 KiB of media and returns a JSON ticket containing a private path, the regular and first part sizes in bytes, and a suggested name. This lets the page display startup errors before a save or native download begins. Large choices always use this path, even if the client omits the flag.
2. yt-dlp sends the selected tracks through pipes. FFmpeg combines the streams once, using [fragmented MP4](https://ffmpeg.org/ffmpeg-formats.html#Fragmentation) or another streamable container. The server never needs to store the entire video. Some players may show a duration or seek differently for streamed files.
3. The browser requests `GET /api/parts/<token>/0` for the buffered first part, then `/1`, and so on. These are sequential slices of one file. An individual slice may begin in the middle of a video frame. The client checks `X-Part-Index`, `Content-Length`, and `X-Final-Part`, then writes each part to the same destination before requesting another. The last part is marked complete only after the media tools have finished successfully.
4. The server can resend the latest part twice if a response is interrupted. On success the browser closes the writer to commit the file. On failure it aborts the writer. `DELETE /api/parts/<token>` frees the worker. Inactive transfers expire after two minutes. A single part can take up to five minutes to generate. Starting over is required after expiry, browser closure, or server restart.

If your browser lacks a file picker, the download manager saves one streaming attachment via `GET /api/parts/<token>/download`. This fallback also avoids full-file storage on the server, but it uses a single HTTP response and cannot retry individual parts. Use the browser’s Downloads panel to track or cancel it.

The total network traffic still includes the full media. Hosting limits on bandwidth, response sizes and request duration still apply. Each transfer holds one worker slot, so plan for long downloads and disable proxy response buffering for streaming attachments.
