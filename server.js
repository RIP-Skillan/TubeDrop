import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { AppError } from './lib/formats.js';
import { Transfer } from './lib/parts.js';
import { inspect, prepare, streamMedia } from './lib/media.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const assets = new Set([
  'index.html', 'style.css', 'app.js', 'parts.js', 'access.js', 'mark.svg', 'drop.svg', 'cloud.svg', 'steps.svg',
  'fonts/InterDisplay-Black.woff2', 'fonts/Inter-Bold.woff2', 'fonts/Inter-Medium.woff2', 'fonts/OFL.txt',
]);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.zip': 'application/zip',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4a': 'audio/mp4', '.opus': 'audio/ogg', '.mp3': 'audio/mpeg',
};
const minute = 60_000;
const remove = dir => rm(dir, { recursive: true, force: true, maxRetries: 2 }).catch(() => console.error('Temporary file cleanup failed'));

function send(res, code, body, type = 'application/json; charset=utf-8') {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': data.length });
  res.end(data);
}

async function readInput(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw new AppError(415, 'Send JSON with this request.');
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new AppError(403, 'Open TubeDrop to start a download.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new AppError(413, 'That request is too long.');
    chunks.push(chunk);
  }
  try {
    const obj = JSON.parse(Buffer.concat(chunks));
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch { /* report a single consistent error */ }
  throw new AppError(400, 'Invalid JSON request.');
}

export function byteRange(header, size) {
  if (!header) return { start: 0, end: size - 1 };
  const parts = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!parts || (!parts[1] && !parts[2])) return null;
  const start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]));
  const end = parts[1] && parts[2] ? Math.min(size - 1, Number(parts[2])) : size - 1;
  return start > end ? null : { start, end };
}

function outputName(item, choice) {
  const title = item.title.replace(/[\p{C}<>:"/\\|?*]/gu, ' ').trim() || 'TubeDrop';
  return [...title].slice(0, 50).join('') + ' - ' + choice.quality + '.' + choice.ext;
}

function attachment(item, choice) {
  const filename = outputName(item, choice);
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
  return 'attachment; filename="TubeDrop.' + choice.ext + '"; filename*=UTF-8\'\'' + encoded;
}

async function deliver(req, res, file) {
  if (!file || file.expires <= Date.now()) throw new AppError(410, 'This file expired. Start a new download.');
  const range = byteRange(req.headers.range, file.size);
  res.setHeader('Accept-Ranges', 'bytes');
  if (!range) {
    res.writeHead(416, { 'Content-Range': 'bytes */' + file.size });
    return res.end();
  }
  const { start, end } = range;
  if (req.headers.range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + file.size);
  if (file.active >= 3 || file.sent >= file.size * 3) throw new AppError(429, 'Start a new download to try again.');
  res.writeHead(req.headers.range ? 206 : 200, {
    'Content-Type': types[extname(file.path)], 'Content-Length': end - start + 1,
    'Content-Disposition': file.attachment,
  });
  if (req.method === 'HEAD') return res.end();
  file.active++;
  file.sent += end - start + 1;
  try {
    await pipeline(createReadStream(file.path, range), res);
  } finally {
    file.active--;
  }
}

function publicError(error) {
  if (error instanceof AppError) return error;
  if (error.name === 'TimeoutError') return new AppError(504, 'This took too long. Try a shorter video or lower quality.');
  console.error('Request failed:', error.code || error.name);
  return new AppError(500, 'The server could not complete the request. Please try again.');
}

export function createApp({ limitMB = 250, concurrency = 2, trustProxy = false } = {}) {
  if (![limitMB, concurrency].every(v => Number.isSafeInteger(v) && v > 0)) throw new Error('Invalid server limits');
  const limit = limitMB * 1024 * 1024;
  const partSizeFor = item => item.sample ? 64 * 1024 : Math.min(8 * 1024 * 1024, limit);
  const sessions = new Map(), files = new Map(), rates = new Map();
  const transfers = new Map();
  let working = 0;
  const shutdown = new AbortController();
  const sweep = setInterval(() => {
    for (const entries of [sessions, files, rates, transfers]) {
      for (const [key, entry] of entries) {
        if (entry.expires <= Date.now() && !entry.active) {
          entries.delete(key);
          entry.close?.();
          if (entry.dir) void remove(entry.dir);
        }
      }
    }
  }, 10_000).unref();

  function admit(req, action) {
    const ip = trustProxy && req.headers['x-real-ip'] || req.socket.remoteAddress;
    if (rates.size > 10_000 && !rates.has(ip)) throw new AppError(503, 'The server is busy. Try again later.');
    if (!rates.has(ip) || rates.get(ip).expires <= Date.now()) {
      rates.set(ip, { inspect: 30, prepare: 10, expires: Date.now() + 10 * minute });
    }
    if (--rates.get(ip)[action] < 0) throw new AppError(429, 'Too many requests. Please wait ten minutes.', 'tubedrop_rate_limit');
    if (working + transfers.size >= concurrency) {
      throw new AppError(503, 'All download slots are busy. Please try again in a few minutes.');
    }
  }

  async function handle(req, res) {
    const path = req.url.split('?')[0];
    const get = ['GET', 'HEAD'].includes(req.method);
    const partPath = /^\/api\/parts\/([a-f0-9-]{36})(?:\/(download|\d{1,10}))?$/.exec(path);
    if (partPath) {
      const [, token, action] = partPath;
      const job = transfers.get(token);
      if (!job || (!job.active && job.expires <= Date.now())) throw new AppError(410, 'Transfer expired. Start a new download.');
      if (req.method === 'DELETE' && !action) {
        job.close();
        transfers.delete(token);
        res.writeHead(204);
        return res.end();
      }
      if (req.method !== 'GET' || !action) throw new AppError(405, 'Invalid part request.');
      try {
        if (action === 'download') return await job.download(res);
        const { data, final } = await job.read(Number(action));
        // Keep the worker busy until the socket has drained this response.
        // Concurrent requests must not queue the rest of the file in RAM.
        if (res.destroyed) return;
        job.active = true;
        const release = () => {
          res.off('finish', release);
          res.off('close', release);
          job.expires = Date.now() + 120_000;
          job.active = false;
        };
        res.once('finish', release);
        res.once('close', release);
        res.setHeader('X-Part-Index', action);
        res.setHeader('X-Final-Part', final ? '1' : '0');
        return send(res, 200, data, 'application/octet-stream');
      } finally {
        if (job.controller.signal.aborted) transfers.delete(token);
      }
    }
    if (get && path === '/health') return send(res, 200, { ok: true });
    if (get && path.startsWith('/api/file/')) return deliver(req, res, files.get(path.slice(10)));
    if (get) {
      const name = path === '/' ? 'index.html' : path.slice(1);
      if (assets.has(name)) {
        const data = await readFile(join(root, 'public', name));
        return send(res, 200, data, types[extname(name)]);
      }
      if (path === '/license') return send(res, 200, await readFile(join(root, 'LICENSE')), types['.txt']);
      if (path === '/source.zip') {
        res.setHeader('Content-Disposition', 'attachment; filename="TubeDrop.zip"');
        return send(res, 200, await readFile(join(root, 'TubeDrop.zip')), types['.zip']);
      }
    }
    if (req.method !== 'POST' || !['/api/inspect', '/api/prepare'].includes(path)) throw new AppError(404, 'Not found.');
    const data = await readInput(req);
    const action = path.slice(5);
    admit(req, action);
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    const signal = AbortSignal.any([controller.signal, shutdown.signal, AbortSignal.timeout(action === 'inspect' ? 45_000 : 5 * minute)]);
    working++;
    let dir;
    try {
      if (action === 'inspect') {
        const item = await inspect(data, limit, signal);
        const session = randomUUID();
        if (sessions.size >= 500) sessions.delete(sessions.keys().next().value);
        sessions.set(session, { item, expires: Date.now() + 15 * minute });
        const choices = item.choices.map(({ kind, quality, ext, codecs, estimate, selector, multipart }, index) =>
          ({ index, kind, quality, ext, codecs, estimate, multipart: !!multipart, streams: selector?.split('+') }));
        const partSize = partSizeFor(item);
        return send(res, 200, { ...item, choices, session, limitMB, partSize });
      }
      const record = sessions.get(data.session);
      if (!record || record.expires <= Date.now()) throw new AppError(410, 'These options expired. Fetch the video again.');
      const { item } = record;
      const choice = Number.isInteger(data.index) && item.choices[data.index];
      if (!choice) throw new AppError(400, 'Choose one of the available formats.');
      if (choice.multipart || data.parts === true) {
        const key = randomUUID();
        const size = partSizeFor(item);
        const job = new Transfer(signal => streamMedia(item, choice, signal), size,
          attachment(item, choice), types['.' + choice.ext]);
        const firstSize = await job.prime(signal);
        transfers.set(key, job);
        return send(res, 200, { parts: '/api/parts/' + key, size, firstSize, name: outputName(item, choice) });
      }
      if (files.size + working > 10) throw new AppError(503, 'File storage is busy. Try Download in parts.');
      dir = await mkdtemp(join(tmpdir(), 'tubedrop-'));
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' });
      const report = event => res.write(JSON.stringify(event) + '\n');
      const file = await prepare(item, choice, dir, limit, signal, report);
      signal.throwIfAborted();
      const token = randomUUID();
      files.set(token, { ...file, dir, active: 0, sent: 0, attachment: attachment(item, choice), expires: Date.now() + 2 * minute });
      dir = null; // The expiry task now owns this directory.
      report({ href: '/api/file/' + token, size: file.size });
      res.end();
    } finally {
      working--;
      if (dir) await remove(dir);
    }
  }

  const app = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https://i.ytimg.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    handle(req, res).catch(err => {
      if (res.destroyed || res.writableEnded) return;
      const { status, message, code, videoId } = publicError(err);
      const stage = req.url.startsWith('/api/parts/') ? 'part transfer' :
        req.url.startsWith('/api/prepare') ? 'download startup' : 'lookup';
      if (status >= 500 || status === 403 || status === 429) {
        console.warn('[TubeDrop] ' + stage + ' (' + status + (code ? ' ' + code : '') + ') ' + message);
      }
      const problem = { error: message, code, videoId, stage: code ? stage : undefined };
      if (res.headersSent) res.end(JSON.stringify({ ...problem, status }) + '\n');
      else send(res, status, problem);
    });
  });
  app.setTimeout(6 * minute);
  app.on('close', () => {
    clearInterval(sweep);
    shutdown.abort();
    for (const job of transfers.values()) job.close();
    transfers.clear();
    for (const file of files.values()) void remove(file.dir);
    files.clear();
  });
  return app;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { PORT = '3000', HOST = '127.0.0.1', MAX_MB = '250', WORKERS = '2', TRUST_PROXY } = process.env;
  const server = createApp({ limitMB: Number(MAX_MB), concurrency: Number(WORKERS), trustProxy: TRUST_PROXY === '1' });
  server.listen(Number(PORT), HOST, () => console.log('TubeDrop listening on http://' + HOST + ':' + server.address().port));
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => {
    server.close();
    server.closeAllConnections();
  });
}
