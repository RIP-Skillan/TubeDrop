# Contributing to TubeDrop

Welcome! The bundled sample lets you reproduce most of the download flow without a YouTube link. A clear bug report, a better explanation of an HTTP header or a small accessibility fix is a good first contribution.

## Report a problem

First try **Try a sample video** on a running server. Repeat with **Download in parts** selected. This helps separate local conversion and browser issues from an upstream failure.

[Open an issue](https://github.com/RIP-Skillan/TubeDrop/issues/new) with the smallest steps that reproduce the problem. Include the following details if relevant.

- What you expected and what happened
- Browser, operating system and local or Docker setup
- Format, quality and whether you selected parts
- Where it failed — lookup, preparation, first part, later part or saving
- The short error message and whether the sample also failed

Remove personal details, cookies, authorization headers, session IDs, download tokens and signed media links. Network exports and screenshots can contain these values. For a suspected vulnerability, contact [the maintainer](https://github.com/RIP-Skillan) privately before sharing reproduction details publicly.

## Develop locally

[Fork TubeDrop](https://github.com/RIP-Skillan/TubeDrop/fork) and clone your fork. Replace `YOUR-USERNAME` with your username. Create a branch from the latest upstream `main` and choose a short name that describes the change.

```sh
git clone https://github.com/YOUR-USERNAME/TubeDrop.git
cd TubeDrop
git remote add upstream https://github.com/RIP-Skillan/TubeDrop.git
git fetch upstream
git switch --no-track -c fix/keyboard-focus upstream/main
```

Install the [native prerequisites](README.md#quick-start) and start the development server.

```sh
npm run setup:media
npm run dev
```

Open [the local app](http://127.0.0.1:3000). Server module edits trigger a restart and invalidate open sessions. Refresh the page after changing browser files. You can also run the [Docker setup](README.md#quick-start) and rebuild after changes.

## Find your way around

| Area | Start here |
| --- | --- |
| Layout, controls and keyboard navigation | [public/index.html](public/index.html), [public/style.css](public/style.css), [public/app.js](public/app.js) |
| URL parsing, codecs and quality options | [lib/formats.js](lib/formats.js) |
| Media commands, conversion and temporary files | [lib/media.js](lib/media.js) |
| HTTP routes, rate limits and cancellation | [server.js](server.js) |
| Ordered parts, retries and file writing | [lib/parts.js](lib/parts.js), [public/parts.js](public/parts.js) |
| Local fixtures and tests | [test/](test/), [scripts/browser.js](scripts/browser.js) |

## Make a focused change

- Follow the surrounding JavaScript style. Use ES modules, two spaces for indentation and descriptive names.
- Keep user input separate from subprocess arguments. Preserve the host allowlist, format selection by index, worker limits and cancellation cleanup.
- Keep the project usable without an account. Avoid changes that collect credentials or bypass access restrictions.
- Use original or authorized fixtures. Keep automated tests offline and avoid live YouTube dependencies.
- For UI changes, test keyboard navigation and a narrow screen. For streaming changes, check both a normal file and multipart mode, including cancellation.
- Add distributable files to [scripts/source.py](scripts/source.py). Check [.dockerignore](.dockerignore) when adding a new top-level path. Keep the archive allowlist explicit.
- Update the relevant guide if behavior changes. If you edit the sample artwork, regenerate the sample with `sh scripts/sample.sh` using Inkscape and FFmpeg.

## Verify your work

For code changes, run the following commands with the media tools installed.

```sh
npm run check:media
npm run source
npm test
git diff --check
```

The tests exercise HTTP requests, FFmpeg outputs, a local yt-dlp merge, part ordering, retries, cancellation and the streaming fallback. For documentation changes, check the links and run any examples you edited.

<details>
<summary>Optional Chromium check for browser changes</summary>

```sh
npm install --no-save --package-lock=false playwright@1
npx playwright install chromium
npm run test:browser
```

Chromium needs a loopback listener. Screenshots go to `test-results/`. The [CI workflow](.github/workflows/check.yml) also builds and tests the container.

</details>

## Open a pull request

1. Review `git status` and stage only the files you intend to change. Leave virtual environments, generated source archives, downloaded media and logs out of the commit.
2. Write a short commit subject describing the change and push your branch to your fork with `git push -u origin HEAD`.
3. Open a pull request against `RIP-Skillan/TubeDrop:main`. Describe the problem, the fix and how you tested it. Add a sanitized screenshot for a visible change. Mention checks you could not run.
4. Push follow-up changes to the same branch and request another review when ready.

Please send changes through pull requests. [@RIP-Skillan](https://github.com/RIP-Skillan) is the sole [code owner](.github/CODEOWNERS) and handles final approval. Community feedback is welcome. Keep the discussion focused on reproducible behavior and treat other contributors respectfully.

The [maintainer guide](docs/maintainers.md) explains the GitHub review and branch settings.

By contributing, you agree that your changes may be distributed under the project’s [MIT License](LICENSE). Preserve third-party notices and include the source and license for new assets.
