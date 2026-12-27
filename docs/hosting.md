# Hosting TubeDrop

Choose what visitors should be able to do before picking a host.

| Goal | Where to run it | What it needs |
| --- | --- | --- |
| Explore the interface and save the six-second sample | [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) | One static HTML file with embedded media |
| Learn how requests and streams work | [Local development server](../README.md#quick-start) | Docker Compose or the native tools |
| Share the working downloader with authorized users | A Linux VM with Docker Compose and HTTPS | Long-running Node.js, yt-dlp and FFmpeg processes, temporary disk and outbound HTTPS |

## Static demo on GitHub Pages

Copy the standalone preview from the repository checkout to the root of a dedicated Pages publishing branch as `index.html`. Choose that branch and `/ (root)` in [Settings → Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site). Publish only that file. The demo already includes artwork, fonts and sample encodings. It simulates joining parts in the browser and never contacts YouTube.

The full app in `public/` calls same-origin `/api/` routes. GitHub Pages only serves static content. For the full experience, keep the frontend and API together on the same server.

## Comparing free hosts

For a first remote test, use a single Oracle Cloud Always Free VM if one is available. It fits the existing Compose configuration and leaves room for FFmpeg. Keep the demo on Pages if you only need to show how the app works. Provider allowances can change, so confirm the active plan and spending controls before creating resources.

| Service | How it fits TubeDrop | Limits to check |
| --- | --- | --- |
| [Oracle Cloud Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) | Best fit here for a working server and long downloads. The Ampere A1 allowance covers a total of 2 OCPUs and 12 GB RAM, with 10 TB of outbound data per month. | [Card verification](https://www.oracle.com/cloud/free/faq/) is required. Free capacity varies by home region, and Oracle can reclaim idle VMs. Choose Always Free resources and stay within the free allocation. |
| [Render Free](https://render.com/docs/free) | Suitable for a brief Docker test. The service sleeps after 15 minutes without inbound traffic. | [Hobby includes 5 GB of outbound data per month](https://render.com/docs/outbound-bandwidth). Extra traffic can incur charges with a payment method or suspend service without one. Heavy outbound requests from the app can also lead to suspension. |
| [Koyeb Free](https://www.koyeb.com/docs/reference/instances) | A small test instance with 512 MB RAM and 0.1 vCPU. Slow conversions and a long streaming response can run into the [100-second HTTP timeout](https://www.koyeb.com/docs/reference/edge-network). | [Check the selected plan before signing up](https://www.koyeb.com/docs/faqs/pricing). Koyeb requires a card and can charge for a paid plan at signup. |

Skip Railway for this app. [Railway staff explicitly exclude YouTube downloaders](https://station.railway.com/questions/you-tube-downloader-allowed-628b3f9a).

**Test upstream access early.** YouTube can reject a cloud server’s requests during either lookup or media retrieval. A larger VM or smaller download parts cannot resolve that refusal. Check a recording you have permission to download before investing time in a public deployment.

### First test on Oracle Cloud

Choose an Always Free eligible `VM.Standard.A1.Flex` instance and a compatible Ubuntu image in your home region. Start with 2 OCPUs and 6 GB RAM if the full allowance is available. Check the storage allocation and cost estimate. Keep SSH restricted to your own IP and leave port 3000 closed to the internet.

Install [Docker Engine and Compose](https://docs.docker.com/engine/install/ubuntu/) on the VM. Run the following commands there with a user that can run Docker.

```sh
git clone https://github.com/RIP-Skillan/TubeDrop.git
cd TubeDrop
WORKERS=1 docker compose up --build -d
docker compose ps
curl -fsS http://127.0.0.1:3000/health
```

On your own computer, forward a local port over SSH. Replace `VM_ADDRESS` with the server’s address and use the same username and identity options you use to log in.

```sh
ssh -N -L 127.0.0.1:3030:127.0.0.1:3000 ubuntu@VM_ADDRESS
```

Open [127.0.0.1:3030](http://127.0.0.1:3030), download the sample both ways, then test an authorized recording. Close the tunnel with Ctrl+C. Run `docker compose down` on the VM when you finish testing. The VM itself remains allocated.

## Full app on a Linux VM

Start with a single instance. A session and its open media streams live in the same Node.js process. A restart or a request routed to another instance loses that state. Use a host that permits subprocesses, streaming responses and the intended traffic. Verify the provider’s terms and [YouTube’s terms](https://www.youtube.com/t/terms) before launch.

**Budget for outgoing data.** Ten 1 GiB downloads send about 10 GiB to visitors, plus protocol overhead and retries. Smaller parts reduce temporary storage needs. The host still sends every byte. Check outbound transfer allowances, request timeouts and spending controls before choosing a plan.

Point a domain at the server and install Caddy on the host. Allow inbound HTTP and HTTPS at the cloud and host firewalls. Run one Compose service behind Caddy. Keep port 3000 bound to loopback. Replace the example domain in this [Caddyfile](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).

```caddyfile
download.example.com {
    reverse_proxy 127.0.0.1:3000 {
        header_up X-Real-IP {remote_host}
    }
}
```

Only set `TRUST_PROXY=1` when the proxy is the only client that can reach the backend and overwrites the incoming IP header. With the example above, run these commands in the project directory. Keep the proxy configuration in place across restarts.

```sh
TRUST_PROXY=1 docker compose up --build -d
docker compose ps
curl -fsS http://127.0.0.1:3000/health
```

Check the HTTPS endpoint from another network, then use **Try a sample video**. Test regular downloads and **Download in parts**. Allow long requests and disable response buffering. Avoid access logs containing file tokens.

## Configuration

| Setting | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Node listener. Docker uses `0.0.0.0` inside the container. |
| `PORT` | `3000` | HTTP port. Update the port mapping too if changing it in Compose. |
| `MAX_MB` | `250` | Temporary file threshold in MiB. Larger transfers use parts. Regular merging needs additional working space. |
| `WORKERS` | `2` | Concurrent inspections, preparations, and open part transfers combined. |
| `TRUST_PROXY` | `0` | Set to `1` to use the proxy-supplied X-Real-IP address for rate limits. |

The single process limits each IP to 30 inspections and 10 preparations per ten minutes. Formats expire after 15 minutes. Up to ten prepared files are retained, with links valid for two minutes. A cleanup task runs every ten seconds and waits for active transfers to finish. A restart invalidates all sessions and links. Abrupt termination can leave temporary directories behind. Use disposable storage with a quota and monitor usage.

## Before sharing the link

Before a public launch, set traffic and spending limits, restrict the service’s access to internal networks, review provider policies, and monitor errors. Per-process counters alone do not prevent distributed abuse. Run a small authorized test on the intended host first. Use `GET /health` to check the server process. Test upstream access separately with an authorized recording. If extraction breaks, run `npm run setup:media` for local installs or rebuild with `docker compose build --pull --no-cache` and restart.

## Troubleshooting

A successful lookup means the server received a format list. The media host may still reject a request for the bytes. TubeDrop reports the stage in its terminal and sends a short message to the browser. Private media URLs and request headers stay on the server.

- **Missing EJS, old yt-dlp, or player support errors** — stop the server, run `npm run setup:media`, then `npm start`. For Compose, run `docker compose build --pull --no-cache` and `docker compose up -d`. Refresh the browser after restarting. Existing tickets are invalid after restart.
- **HTTP 403** — refresh the options once to obtain current stream details. If this keeps happening, check the installation with `npm run check:media`. YouTube can also deny the request independently of the application.
- **HTTP 429** — wait before retrying. The message distinguishes the server’s request limit from a YouTube rate limit.
- **Verification, age, or sign-in required** — the public downloader cannot complete those requests. Choose another authorized recording.
- **Connection failure** — verify outbound DNS and HTTPS on the machine running TubeDrop. The built-in sample works offline even when the server cannot reach YouTube.

When reporting a failure, include the stage, the message, and the selected format and quality. Never share signed URLs, cookies, or download tokens.
