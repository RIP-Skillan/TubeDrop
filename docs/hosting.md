# Hosting TubeDrop

Choose what visitors should be able to do before picking a host.

| Goal | Where to run it | What it needs |
| --- | --- | --- |
| Explore the interface and save the six-second sample | [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) | One static HTML file with embedded media |
| Learn how requests and streams work | [Local development server](../README.md#quick-start) | Docker Compose or the native tools |
| Share the working downloader with authorized users | A Docker web service, your own computer or a Linux VM | Long-running Node.js, yt-dlp and FFmpeg processes, temporary disk and outbound HTTPS |

## Static demo on GitHub Pages

Copy the standalone preview from the repository checkout to the root of a dedicated Pages publishing branch as `index.html`. Choose that branch and `/ (root)` in [Settings → Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site). Publish only that file. The demo already includes artwork, fonts and sample encodings. It simulates joining parts in the browser and never contacts YouTube.

The full app in `public/` calls same-origin `/api/` routes. GitHub Pages only serves static content. For the full experience, keep the frontend and API together on the same server.

## Comparing free hosts

For a public test without a payment card, start with Render. If the app already works on your computer and you only need to show it to someone for a few minutes, a temporary link can save you a cloud deployment.

| Service | Good for | Limits to check |
| --- | --- | --- |
| [Render Free](https://render.com/hosting/docker) | A public HTTPS address for a small Docker test. Render advertises free web services without a credit card. | [5 GB of shared outbound traffic per month on Hobby](https://render.com/docs/outbound-bandwidth). The service [sleeps after 15 idle minutes](https://render.com/docs/free). Heavy service-initiated traffic can lead to suspension. |
| [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) | A short, public demo running from your own computer on the [free Personal plan](https://tailscale.com/pricing) for noncommercial use. | Your computer must stay awake and connected. Your upload speed and Funnel’s bandwidth limits apply. |
| [Azure for Students](https://learn.microsoft.com/en-us/azure/education-hub/about-azure-for-students) | An educational Linux VM for eligible full-time students aged 18 or older. Verify with your academic email. No card is required. | The $100 credit lasts up to a year. Compute, storage and networking can consume the credit. Check eligibility and costs before provisioning. |

[Oracle Cloud](https://www.oracle.com/cloud/free/faq/) and [Koyeb](https://www.koyeb.com/docs/faqs/pricing) require card verification. [Railway staff explicitly exclude YouTube downloaders](https://station.railway.com/questions/you-tube-downloader-allowed-628b3f9a).

**Test upstream access early.** A successful sample tests your own server. YouTube can still reject a cloud server’s requests during lookup or media retrieval. Check both stages with a recording you have permission to download. Smaller parts cannot resolve an upstream refusal.

### When the same link works locally

If a recording works on your own computer and the hosted app shows **YouTube requires verification**, the host is receiving a sign-in challenge. [Render shares outbound IP ranges across services](https://render.com/docs/outbound-ip-addresses). That can contribute to a difference between networks, though the message alone cannot identify the cause. TubeDrop does not collect YouTube login credentials. Keep account cookies off the public server.

1. Start a current [local copy](../README.md#quick-start) on the computer running your browser. If the media tools are already installed, run `npm start`.
2. Choose **Open local TubeDrop** under the hosted error, or open [the local page](http://127.0.0.1:3000) and paste the link yourself. The button opens the default local address and carries only the validated video ID in the URL fragment. It never starts a lookup automatically.
3. Click **Get options** in the local tab. The local copy handles the new request and the download. If you run on another port, open that address manually.

Each visitor needs their own running copy for this option. The hosted page cannot start a local server. If YouTube requires verification locally too, use an authorized source such as [YouTube Studio for your own uploads](https://support.google.com/youtube/answer/56100?hl=en).

### Test on Render

The [Blueprint](../render.yaml) uses the existing Dockerfile, one free web service and one worker to keep concurrent media processes within the small instance’s capacity. The health check calls `/health`. The normal 250 MiB temporary file threshold still applies.

1. After pushing the files to GitHub, open the [Render dashboard](https://dashboard.render.com/) and select **New → Blueprint**. Connect the repository and choose the branch containing `render.yaml`.
2. Confirm the proposed resources show **one Free web service** and no paid resources. Choose **Deploy Blueprint**. The file disables automatic app deploys. Changes to the [linked Blueprint configuration](https://render.com/docs/infrastructure-as-code) can still sync.
3. Open the service’s HTTPS address. Try the sample normally and in parts, then try a short authorized video. Watch memory usage and outbound traffic. Without a saved payment method, exceeding the monthly traffic allowance can suspend the workspace’s free services until the next month.

You can also deploy the [public repository URL](https://render.com/docs/web-services) directly through **New → Web Service**. Select Docker, the Free instance, `WORKERS=1` and the health check path `/health`. Use just one deployment method. If the account requires card verification, use the local option below.

### Share a local server temporarily

Start TubeDrop on [localhost](../README.md#quick-start) and test the sample. Install Tailscale on that computer and sign in with a personal account. In another terminal, run

```sh
tailscale funnel 3000
```

Follow the [Funnel setup prompts](https://tailscale.com/docs/use-cases/application-testing/share-local-dev-server-with-internet) and open the printed HTTPS address. **Anyone with the URL can use the downloader through your computer and internet connection.** TubeDrop has no sign-in screen. Keep the session short, stay present and press Ctrl+C in the Funnel terminal when you finish. Confirm the link stops working. For a private session, use [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) and restrict access to trusted devices.

### Test a Linux VM privately

Choose a VM that fits your allowance. Check the storage and network costs. Keep SSH restricted to your own IP and leave port 3000 closed to the internet.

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
- **HTTP 403** — a `youtube_verification` log entry means YouTube requested sign-in. For a generic `youtube_forbidden` during download startup, refresh options once to obtain current stream details. If the same link works locally, [open it in the local app](#when-the-same-link-works-locally).
- **HTTP 429** — wait before retrying. The message distinguishes the server’s request limit from a YouTube rate limit.
- **Restricted video** — private, age-restricted, members-only and region-restricted recordings do not offer a local retry. Choose another authorized recording.
- **Connection failure** — verify outbound DNS and HTTPS on the machine running TubeDrop. The built-in sample works offline even when the server cannot reach YouTube.

When reporting a failure, include the stage, the message, and the selected format and quality. Never share signed URLs, cookies, or download tokens.
