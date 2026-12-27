"""Check yt-dlp offline or install the complete package in an isolated environment."""
from pathlib import Path
import argparse
import json
import os
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parent.parent
env = root / ".tubedrop-media"
local = env / "bin" / "yt-dlp"
python = env / "bin" / "python"


def check():
    binary = str(local) if local.is_file() else shutil.which("yt-dlp")
    if not binary:
        print("TubeDrop needs yt-dlp for YouTube links.")
        return False
    # A simulated local metadata file reports the libraries in the actual
    # executable, even if its Python interpreter differs from this script's.
    metadata = {"id": "check", "title": "check", "url": "https://example.invalid/check.mp4"}
    result = subprocess.run(
        [binary, "--ignore-config", "--no-plugin-dirs", "--verbose", "--simulate",
         "--no-check-formats", "--js-runtimes", "node", "--load-info-json", "-"],
        input=json.dumps(metadata), capture_output=True, text=True, timeout=15,
    )
    log = result.stderr
    version = next((line.split("version ", 1)[1].split()[0] for line in log.splitlines()
                    if line.startswith("[debug] yt-dlp version ")), "unknown")
    print(f"TubeDrop media check — {binary} ({version})")
    issues = []
    if result.returncode:
        issues.append("the local yt-dlp probe failed")
    if "older than 90 days" in log:
        print("  Warning — yt-dlp is over 90 days old. Run npm run setup:media to check for updates.")
    if not any("node-" in line for line in log.splitlines() if "JS runtimes:" in line):
        issues.append("yt-dlp could not find Node.js")
    if "yt_dlp_ejs" not in log and "yt-dlp-ejs" not in log:
        issues.append("yt-dlp did not report its EJS library")
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        issues.append("FFmpeg or ffprobe is missing")
    for issue in issues:
        print(f"  Warning — {issue}")
    return not issues


def install():
    if not python.exists():
        subprocess.run([sys.executable, "-m", "venv", "--copies", str(env)], check=True)
    subprocess.run([str(python), "-m", "pip", "install", "--disable-pip-version-check",
                    "--upgrade", "--retries", "1", "--timeout", "15", "yt-dlp[default]"], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--strict", action="store_true", help="Fail when required media tools are missing")
    args = parser.parse_args()
    try:
        if args.install:
            install()
        if not check():
            print("For a local install, run npm run setup:media and restart TubeDrop. Docker users should rebuild the image.")
            sys.exit(1 if args.install or args.strict else 0)
        print("Media tools found. This offline check does not test YouTube access.")
    except (OSError, subprocess.SubprocessError) as error:
        print(f"TubeDrop media setup failed ({type(error).__name__}). Check Python, venv and connectivity to PyPI.", file=sys.stderr)
        sys.exit(1 if args.install or args.strict else 0)
