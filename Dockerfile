FROM node:24-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/yt \
    && /opt/yt/bin/python -m pip install --no-cache-dir --upgrade 'yt-dlp[default]'

ENV PATH="/opt/yt/bin:${PATH}" HOST=0.0.0.0 PORT=3000 NODE_ENV=production
WORKDIR /app
COPY . .
RUN python3 scripts/source.py
USER node
RUN python3 scripts/media.py --strict && ffmpeg -version >/dev/null
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then(r=>process.exit(r.ok ? 0 : 1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
