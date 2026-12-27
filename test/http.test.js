import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { request } from 'node:http';
import { duplexPair } from 'node:stream';
import { test } from 'node:test';
import { byteRange, createApp } from '../server.js';

// The real Node HTTP parser talks over two in-memory streams. No network,
// external media, or port is required, even for the end-to-end download test.
function client(t) {
  const app = createApp();
  t.after(() => app.close());
  return (path, json, headers = {}, method = json ? 'POST' : 'GET') => new Promise((resolve, reject) => {
    const [server, browser] = duplexPair();
    server.setTimeout = browser.setTimeout = () => {};
    app.emit('connection', server);
    const req = request({
      method, path, createConnection: () => browser,
      headers: { connection: 'close', 'content-type': 'application/json', ...headers },
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body, json: () => JSON.parse(body) });
      });
    });
    req.on('error', reject);
    req.end(json && JSON.stringify(json));
  });
}

test('serves only the app and validates requests', async t => {
  const call = client(t);
  const page = await call('/');
  assert.match(page.body.toString(), /TubeDrop/);
  const ids = [...page.body.toString().matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'SVG and control IDs must not overlap');
  for (const [, id] of page.body.toString().matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(id));
  assert.ok(page.headers['content-security-policy']);
  for (const file of ['/app.js', '/access.js', '/style.css', '/steps.svg', '/fonts/InterDisplay-Black.woff2', '/health']) {
    assert.equal((await call(file)).status, 200);
  }
  for (const file of ['/../server.js', '/lib/formats.js', '/.env']) assert.equal((await call(file)).status, 404);
  assert.equal((await call('/api/inspect', { url: 'bad link' })).status, 400);
  assert.equal((await call('/api/inspect', { url: 'a'.repeat(4096) })).status, 413);
  assert.equal((await call('/api/inspect', {}, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await call('/api/inspect', {}, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await call('/api/prepare', { session: 'unknown', index: 0 })).status, 410);
  assert.equal((await call('/api/file/invalid')).status, 410);
});

test('rate limits repeated lookups', async t => {
  const call = client(t);
  for (let i = 0; i < 30; i++) assert.equal((await call('/api/inspect', { sample: true })).status, 200);
  const limit = await call('/api/inspect', { sample: true });
  assert.equal(limit.status, 429);
  assert.equal(limit.json().code, 'tubedrop_rate_limit');
  assert.equal(limit.json().stage, 'lookup');
});

test('validates ranges, including suffixes and out-of-bounds requests', () => {
  assert.deepEqual(byteRange('bytes=1-5', 10), { start: 1, end: 5 });
  assert.deepEqual(byteRange('bytes=2-999', 10), { start: 2, end: 9 });
  assert.deepEqual(byteRange('bytes=5-', 10), { start: 5, end: 9 });
  assert.deepEqual(byteRange('bytes=-3', 10), { start: 7, end: 9 });
  for (const value of ['bytes=-', 'bytes=10-20', 'bytes=3-2', 'bytes=1-2,5-6', 'bytes=-0']) {
    assert.equal(byteRange(value, 10), null);
  }
});

test('inspects, converts, and serves playable files including resumed transfers', async t => {
  const call = client(t);
  const { session, choices } = (await call('/api/inspect', { sample: true })).json();
  const folder = await mkdtemp(join(tmpdir(), 'verify-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  assert.ok(choices.length > 8);
  assert.equal((await call('/api/prepare', { session, index: '1' })).status, 400);
  assert.equal((await call('/api/prepare', { session, index: 99 })).status, 400);
  for (const [kind, ext, codecs] of [
    ['video', 'mp4', ['h264', 'aac']], ['video', 'webm', ['vp9', 'opus']],
    ['silent', 'mp4', ['h264']], ['audio', 'mp3', ['mp3']], ['audio', 'm4a', ['aac']], ['audio', 'opus', ['opus']],
  ]) {
    const choice = choices.filter(c => c.kind === kind && c.ext === ext).at(-1);
    const result = await call('/api/prepare', { session, index: choice.index });
    assert.equal(result.status, 200);
    const events = result.body.toString().trim().split('\n').map(line => JSON.parse(line));
    const { href, size, error } = events.at(-1);
    assert.ok(href, error);
    assert.equal(events[0].stage, 'Preparing sample');
    const head = await call(href, null, {}, 'HEAD');
    assert.equal(head.body.length, 0);
    assert.equal(Number(head.headers['content-length']), size);
    const full = await call(href);
    assert.equal(full.status, 200);
    assert.ok(full.headers['content-disposition'].includes('attachment;'));
    assert.equal(full.body.length, size);
    const file = join(folder, 'download.' + ext);
    await writeFile(file, full.body);
    const { stdout } = await promisify(execFile)('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_name', '-of', 'json', file], { timeout: 5000 });
    assert.deepEqual(JSON.parse(stdout).streams.map(s => s.codec_name), codecs);
    const part = await call(href, null, { range: 'bytes=0-127' });
    assert.equal(part.status, 206);
    assert.equal(part.headers['content-range'], 'bytes 0-127/' + size);
    assert.deepEqual(full.body.subarray(0, 128), part.body);
    assert.equal((await call(href, null, { range: 'bytes=' + size + '-' })).status, 416);
  }
});

test('multipart API delivers a playable MP4 in order, permits a retry and cleans up', async t => {
  const call = client(t);
  const { session, choices, partSize } = (await call('/api/inspect', { sample: true })).json();
  const index = choices.find(o => o.ext === 'mp4' && o.kind === 'video').index;
  const ticket = (await call('/api/prepare', { session, index, parts: true })).json();
  assert.equal(ticket.size, partSize);
  assert.equal((await call(ticket.parts + '/1')).status, 409);
  const chunks = [];
  for (let i = 0; i < 32; i++) {
    const response = await call(ticket.parts + '/' + i);
    assert.equal(response.status, 200);
    assert.equal(response.headers['x-part-index'], String(i));
    assert.equal(response.headers['content-type'], 'application/octet-stream');
    assert.ok(response.body.length <= partSize);
    if (!i) assert.deepEqual((await call(ticket.parts + '/0')).body, response.body);
    chunks.push(response.body);
    if (response.headers['x-final-part'] === '1') break;
    assert.equal(response.body.length, partSize);
  }
  assert.ok(chunks.length > 1 && chunks.length < 32);
  assert.equal((await call(ticket.parts, null, {}, 'DELETE')).status, 204);
  assert.equal((await call(ticket.parts + '/0')).status, 410);
  const folder = await mkdtemp(join(tmpdir(), 'verify-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'joined.mp4');
  await writeFile(path, Buffer.concat(chunks));
  const { stdout } = await promisify(execFile)('ffprobe', ['-v', 'error', '-count_packets', '-show_entries',
    'stream=codec_name,nb_read_packets', '-of', 'json', path]);
  const tracks = JSON.parse(stdout).streams;
  assert.deepEqual(tracks.map(s => s.codec_name), ['h264', 'aac']);
  assert.equal(Number(tracks[0].nb_read_packets), 144);
});

test('native streaming attachment is single-use and releases its worker', async t => {
  const call = client(t);
  const { session } = (await call('/api/inspect', { sample: true })).json();
  const ticket = async () => (await call('/api/prepare', { session, index: 2, parts: true })).json();
  const one = await ticket(), two = await ticket();
  assert.equal((await call('/api/inspect', { sample: true })).status, 503);
  const response = await call(one.parts + '/download');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-type'], 'video/webm');
  assert.match(response.headers['content-disposition'], /attachment/);
  assert.equal(response.body.subarray(0, 4).toString('hex'), '1a45dfa3');
  assert.equal((await call(one.parts + '/download')).status, 410);
  assert.equal((await call('/api/inspect', { sample: true })).status, 200);
  assert.equal((await call(two.parts, null, {}, 'DELETE')).status, 204);
});
