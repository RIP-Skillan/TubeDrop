"""Package only known distributable files, never local credentials or downloads."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parent.parent
files = """
    LICENSE README.md contribution.md package.json package-lock.json .gitignore .dockerignore
    docs/banner.svg docs/hosting.md docs/networking.md docs/maintainers.md
    .github/CODEOWNERS .github/CONTRIBUTING.md .github/PULL_REQUEST_TEMPLATE.md .github/main.ruleset.json
    Dockerfile compose.yaml render.yaml .github/workflows/check.yml
    server.js lib/formats.js lib/media.js lib/parts.js
    public/index.html public/app.js public/parts.js public/access.js public/style.css public/drop.svg
    public/steps.svg public/mark.svg public/cloud.svg public/fonts/OFL.txt
    public/fonts/InterDisplay-Black.woff2 public/fonts/Inter-Bold.woff2 public/fonts/Inter-Medium.woff2
    sample.webm scripts/sample.sh scripts/source.py scripts/media.py scripts/browser.js
    test/formats.test.js test/http.test.js test/streams.test.js test/parts.test.js
""".split()

with ZipFile(root / "TubeDrop.zip", "w", ZIP_DEFLATED) as output:
    for file in files:
        path = root / file
        if path.resolve() != path:
            raise ValueError(f"Unexpected symlink in source archive: {file}")
        output.write(path, "TubeDrop/" + file)
